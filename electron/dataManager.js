const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

/**
 * QuantumIDE Local Data Manager & Migration Engine
 * 
 * Manages the native Windows application data directory (%APPDATA%\QuantumIDE),
 * pre-migration backups, SHA-256 verification, and window state persistence.
 */

function getAppDataRoot() {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'QuantumIDE');
  }
  return path.join(os.homedir(), '.quantumide');
}

const DATA_ROOT = getAppDataRoot();

const DIRECTORIES = {
  root: DATA_ROOT,
  workspace: path.join(DATA_ROOT, 'workspace'),
  cache: path.join(DATA_ROOT, 'cache'),
  history: path.join(DATA_ROOT, 'history'),
  database: path.join(DATA_ROOT, 'database'),
  logs: path.join(DATA_ROOT, 'logs'),
  settings: path.join(DATA_ROOT, 'settings'),
  sync: path.join(DATA_ROOT, 'sync'),
  backups: path.join(DATA_ROOT, 'backups'),
};

function ensureDirectoriesExist() {
  for (const dir of Object.values(DIRECTORIES)) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

// Compute SHA-256 checksum of a file
function computeFileSha256(filePath) {
  try {
    const buffer = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(buffer).digest('hex');
  } catch (err) {
    return null;
  }
}

// Strip secrets/API keys from log strings
function sanitizeLogText(text) {
  if (typeof text !== 'string') text = String(text);
  return text
    .replace(/(?:AIzaSy|AQ\.)[A-Za-z0-9_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/"passwordHash"\s*:\s*"[^"]+"/g, '"passwordHash":"[REDACTED]"');
}

// Centralized Application Logger
function log(level, message, details = null) {
  ensureDirectoriesExist();
  const logFile = path.join(DIRECTORIES.logs, 'quantumide.log');
  const timestamp = new Date().toISOString();
  let line = `[${timestamp}] [${level.toUpperCase()}] ${sanitizeLogText(message)}`;
  if (details) {
    try {
      line += ' ' + sanitizeLogText(JSON.stringify(details));
    } catch (_) {
      line += ' ' + sanitizeLogText(String(details));
    }
  }
  line += '\n';

  try {
    fs.appendFileSync(logFile, line, 'utf8');
  } catch (err) {
    console.error('Failed to append to log file:', err);
  }
}

/**
 * Recursively copy directory with preservation of metadata
 */
function copyDirRecursive(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return [];
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const copiedFiles = [];
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);

    if (entry.isDirectory()) {
      copiedFiles.push(...copyDirRecursive(srcPath, destPath));
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      copiedFiles.push({
        src: srcPath,
        dest: destPath,
        name: entry.name,
        size: fs.statSync(destPath).size
      });
    }
  }

  return copiedFiles;
}

/**
 * Scan all files in directory recursively
 */
function scanFilesRecursive(dir, basePath = '') {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const relPath = basePath ? `${basePath}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...scanFilesRecursive(fullPath, relPath));
    } else if (entry.isFile()) {
      results.push({
        fullPath,
        relPath,
        size: fs.statSync(fullPath).size,
        hash: computeFileSha256(fullPath)
      });
    }
  }
  return results;
}

/**
 * Safe Idempotent Data Migration Protocol
 * 
 * 1. Checks if migration is already verified.
 * 2. Checks source directories (e.g. backend/workspace).
 * 3. Creates pre-migration backup.
 * 4. Copies workspace files into %APPDATA%\QuantumIDE\workspace.
 * 5. Copies database if present.
 * 6. Verifies file counts and SHA-256 hashes.
 * 7. NEVER deletes source files.
 */
function performSafeMigration(projectRoot) {
  ensureDirectoriesExist();

  const manifestPath = path.join(DIRECTORIES.settings, 'migration_manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (manifest.status === 'VERIFIED') {
        log('info', 'Migration already verified previously. Skipping migration.', {
          verifiedAt: manifest.completedAt,
          migratedFileCount: manifest.migratedFileCount
        });
        return { success: true, alreadyMigrated: true, manifest };
      }
    } catch (e) {
      log('warn', 'Corrupt migration manifest found. Will re-evaluate migration status.', { error: e.message });
    }
  }

  const backendWorkspaceDir = path.join(projectRoot, 'backend', 'workspace');
  const backendDbFile = path.join(projectRoot, 'backend', 'quantum_compiler.db');

  log('info', 'Evaluating local data migration from project source...', {
    backendWorkspaceDir,
    exists: fs.existsSync(backendWorkspaceDir)
  });

  if (!fs.existsSync(backendWorkspaceDir)) {
    log('info', 'No legacy backend workspace found. Initializing fresh desktop environment.');
    const emptyManifest = {
      status: 'VERIFIED',
      completedAt: new Date().toISOString(),
      migratedFileCount: 0,
      totalBytes: 0,
      note: 'Fresh installation, no legacy workspace to migrate.'
    };
    fs.writeFileSync(manifestPath, JSON.stringify(emptyManifest, null, 2), 'utf8');
    return { success: true, alreadyMigrated: false, manifest: emptyManifest };
  }

  const sourceFiles = scanFilesRecursive(backendWorkspaceDir);
  log('info', `Discovered ${sourceFiles.length} source files in existing backend workspace.`);

  // 1. Create Pre-Migration Backup
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(DIRECTORIES.backups, `pre_desktop_migration_${timestamp}`);
  fs.mkdirSync(backupDir, { recursive: true });

  const backupWorkspaceDir = path.join(backupDir, 'workspace');
  copyDirRecursive(backendWorkspaceDir, backupWorkspaceDir);
  log('info', 'Created atomic pre-migration backup snapshot.', { backupDir });

  // 2. Copy workspace to canonical desktop directory
  copyDirRecursive(backendWorkspaceDir, DIRECTORIES.workspace);

  // 3. Copy database if present
  if (fs.existsSync(backendDbFile)) {
    const targetDbFile = path.join(DIRECTORIES.database, 'quantum_compiler.db');
    fs.copyFileSync(backendDbFile, targetDbFile);
    fs.copyFileSync(backendDbFile, path.join(backupDir, 'quantum_compiler.db'));
    log('info', 'Copied existing quantum_compiler.db to database and backup folders.');
  }

  // 4. SHA-256 Integrity Verification
  const verificationErrors = [];
  let totalBytes = 0;

  for (const src of sourceFiles) {
    const targetPath = path.join(DIRECTORIES.workspace, src.relPath.replace(/\//g, path.sep));
    if (!fs.existsSync(targetPath)) {
      verificationErrors.push(`Missing migrated file: ${src.relPath}`);
      continue;
    }

    const targetHash = computeFileSha256(targetPath);
    if (targetHash !== src.hash) {
      verificationErrors.push(`Hash mismatch on ${src.relPath}: src=${src.hash} target=${targetHash}`);
    } else {
      totalBytes += src.size;
    }
  }

  if (verificationErrors.length > 0) {
    const failureManifest = {
      status: 'FAILED',
      failedAt: new Date().toISOString(),
      errors: verificationErrors,
      sourceFilesCount: sourceFiles.length
    };
    fs.writeFileSync(manifestPath, JSON.stringify(failureManifest, null, 2), 'utf8');
    log('error', 'Migration verification FAILED! Source data preserved untouched.', { errors: verificationErrors });
    return { success: false, errors: verificationErrors };
  }

  // 5. Success Manifest
  const successManifest = {
    status: 'VERIFIED',
    completedAt: new Date().toISOString(),
    sourcePath: backendWorkspaceDir,
    targetPath: DIRECTORIES.workspace,
    migratedFileCount: sourceFiles.length,
    totalBytes,
    backupDir,
    files: sourceFiles.map(f => ({ path: f.relPath, hash: f.hash, size: f.size }))
  };

  fs.writeFileSync(manifestPath, JSON.stringify(successManifest, null, 2), 'utf8');
  log('info', `Migration verified successfully. ${sourceFiles.length} files (${totalBytes} bytes) confirmed byte-identical.`, {
    backupDir,
    manifestPath
  });

  return { success: true, manifest: successManifest };
}

/**
 * Window State Management
 */
function loadWindowState(screen) {
  try {
    const stateFile = path.join(DIRECTORIES.settings, 'window-state.json');
    if (!fs.existsSync(stateFile)) {
      return { width: 1280, height: 850, isMaximized: false };
    }
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));

    // Validate coordinates are on an active display
    if (screen && typeof state.x === 'number' && typeof state.y === 'number') {
      const displays = screen.getAllDisplays();
      const onScreen = displays.some(display => {
        const b = display.bounds;
        return (
          state.x >= b.x - 20 &&
          state.y >= b.y - 20 &&
          state.x + (state.width || 400) <= b.x + b.width + 20 &&
          state.y + (state.height || 300) <= b.y + b.height + 20
        );
      });
      if (!onScreen) {
        delete state.x;
        delete state.y;
      }
    }

    return state;
  } catch (_) {
    return { width: 1280, height: 850, isMaximized: false };
  }
}

function saveWindowState(win) {
  if (!win) return;
  try {
    ensureDirectoriesExist();
    const isMaximized = win.isMaximized();
    let bounds;
    if (isMaximized) {
      bounds = { isMaximized: true };
    } else {
      bounds = { ...win.getBounds(), isMaximized: false };
    }
    const stateFile = path.join(DIRECTORIES.settings, 'window-state.json');
    fs.writeFileSync(stateFile, JSON.stringify(bounds, null, 2), 'utf8');
  } catch (err) {
    log('warn', 'Failed to save window state:', err);
  }
}

module.exports = {
  DIRECTORIES,
  DATA_ROOT,
  ensureDirectoriesExist,
  computeFileSha256,
  performSafeMigration,
  loadWindowState,
  saveWindowState,
  log,
  scanFilesRecursive
};

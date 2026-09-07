const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const http = require('http');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(bodyParser.json());

// Initialize SQLite database
const dbPath = path.join(__dirname, 'quantum_compiler.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = normal');
db.pragma('temp_store = memory');

// Create tables if they don't exist
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    name TEXT DEFAULT 'Developer',
    bio TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_email TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS user_code (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    language TEXT NOT NULL,
    code TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(email, language)
  );

  CREATE TABLE IF NOT EXISTS code_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    filename TEXT,
    language TEXT NOT NULL,
    code TEXT NOT NULL,
    input TEXT,
    output TEXT,
    message TEXT DEFAULT 'Manual Snapshot',
    status TEXT DEFAULT 'success',
    execution_time_ms INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS project_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    filename TEXT NOT NULL,
    language TEXT NOT NULL,
    content TEXT NOT NULL,
    folder TEXT DEFAULT '',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(email, filename)
  );

  CREATE TABLE IF NOT EXISTS import_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    filename TEXT NOT NULL,
    import_source TEXT DEFAULT 'Upload',
    status TEXT DEFAULT 'completed',
    file_size INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS code_comparison_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    filename TEXT NOT NULL,
    v1_label TEXT,
    v2_label TEXT,
    diff_summary TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS run_cache (
    key TEXT PRIMARY KEY,
    success INTEGER NOT NULL,
    output TEXT NOT NULL,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS shared_projects (
    id TEXT PRIMARY KEY,
    title TEXT,
    language TEXT NOT NULL,
    code TEXT NOT NULL,
    input TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_email);
  CREATE INDEX IF NOT EXISTS idx_user_code ON user_code(email, language);
  CREATE INDEX IF NOT EXISTS idx_history_email ON code_history(email, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_project_files_email ON project_files(email, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_import_history_email ON import_history(email, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_run_cache_created ON run_cache(created_at);
`);

// Safe migrations for preexisting databases
try { db.exec("ALTER TABLE users ADD COLUMN name TEXT DEFAULT 'Developer'"); } catch (_) {}
try { db.exec("ALTER TABLE users ADD COLUMN bio TEXT DEFAULT ''"); } catch (_) {}
try { db.exec("ALTER TABLE users ADD COLUMN updated_at DATETIME DEFAULT CURRENT_TIMESTAMP"); } catch (_) {}
try { db.exec("ALTER TABLE code_history ADD COLUMN filename TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE code_history ADD COLUMN message TEXT DEFAULT 'Manual Snapshot'"); } catch (_) {}
try { db.exec("ALTER TABLE code_history ADD COLUMN status TEXT DEFAULT 'success'"); } catch (_) {}
try { db.exec("ALTER TABLE code_history ADD COLUMN execution_time_ms INTEGER DEFAULT 0"); } catch (_) {}
try { db.exec("ALTER TABLE project_files ADD COLUMN folder TEXT DEFAULT ''"); } catch (_) {}


// Create temp directory for code execution
const tempDir = path.join(__dirname, 'temp');
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}

const cacheDir = path.join(__dirname, 'cache');
const cppCacheDir = path.join(cacheDir, 'cpp');
const javaCacheDir = path.join(cacheDir, 'java');
for (const dir of [cacheDir, cppCacheDir, javaCacheDir]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

const isWindows = process.platform === 'win32';
const CPP_EXEC_EXT = isWindows ? '.exe' : '.out';
const PYTHON_CMD = isWindows ? 'python' : 'python3';

function commandExists(command, args = ['--version']) {
  try {
    const result = spawnSync(command, args, {
      shell: false,
      windowsHide: true,
      stdio: 'ignore'
    });

    // ENOENT is represented as `result.error` on Windows/Node.
    if (result.error && result.error.code === 'ENOENT') {
      return false;
    }

    return true;
  } catch (_) {
    return false;
  }
}

function resolveFirstAvailableCommand(candidates) {
  for (const candidate of candidates) {
    if (commandExists(candidate)) {
      return candidate;
    }
  }

  return null;
}

const cppCompilerCandidates = isWindows
  ? ['g++.exe', 'g++', 'clang++.exe', 'clang++', 'c++.exe', 'c++']
  : ['g++', 'clang++', 'c++'];

const CPP_COMPILER = process.env.CPP_COMPILER || resolveFirstAvailableCommand(cppCompilerCandidates);

function shortHash(value) {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function runProcess(command, args, options = {}) {
  const {
    cwd,
    input,
    timeoutMs = 5000
  } = options;

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const child = spawn(command, args, {
      cwd,
      shell: false,
      windowsHide: true
    });

    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      clearTimeout(timeout);
      resolve({
        code: -1,
        stdout,
        stderr: stderr || error.message,
        timedOut: false,
        spawnError: true
      });
    });

    child.on('close', (code) => {
      clearTimeout(timeout);
      resolve({
        code,
        stdout,
        stderr,
        timedOut,
        spawnError: false
      });
    });

    if (typeof input === 'string' && input.length > 0) {
      child.stdin.write(input);
    }
    child.stdin.end();
  });
}

// Precompile C++ headers to reduce compilation latency from 15s to <500ms
async function precompileHeaders() {
  if (!CPP_COMPILER) return;
  const bitsDir = path.join(cppCacheDir, 'bits');
  const headerFile = path.join(bitsDir, 'stdc++.h');
  const gchFile = path.join(bitsDir, 'stdc++.h.gch');

  if (!fs.existsSync(bitsDir)) {
    fs.mkdirSync(bitsDir, { recursive: true });
  }

  // Create minimal standard library header
  if (!fs.existsSync(headerFile)) {
    const stdcContent = `#ifndef STDCXX_H
#define STDCXX_H
#include <iostream>
#include <string>
#include <vector>
#include <algorithm>
#include <map>
#include <set>
#include <queue>
#include <stack>
#include <cmath>
#include <cstring>
#include <sstream>
#include <iomanip>
#include <numeric>
#include <functional>
#include <memory>
#include <utility>
#include <chrono>
#include <random>
#include <limits>
#include <iterator>
#include <fstream>
#include <deque>
#include <list>
#include <unordered_map>
#include <unordered_set>
#endif`;
    fs.writeFileSync(headerFile, stdcContent);
  }

  if (!fs.existsSync(gchFile)) {
    console.log('Precompiling C++ stdc++.h header...');
    const result = await runProcess(CPP_COMPILER, [
      '-std=c++17', '-pipe', '-w', '-O0',
      '-x', 'c++-header', headerFile,
      '-o', gchFile
    ], { timeoutMs: 60000 });

    if (result.code === 0) {
      console.log('C++ precompiled headers generated.');
    } else {
      console.error('Failed to precompile C++ headers:', result.stderr);
    }
  }
}

// Call precompilation in background on startup
setTimeout(precompileHeaders, 1000);

// Helper function to hash password
function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// Register endpoint
app.post('/api/auth/register', (req, res) => {
  const { email, password, name = 'Developer' } = req.body;

  if (!email || !password) {
    return res.status(400).json({ success: false, message: 'Email and password are required' });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email.trim())) {
    return res.status(400).json({ success: false, message: 'Invalid email address format' });
  }

  if (password.length < 4) {
    return res.status(400).json({ success: false, message: 'Password must be at least 4 characters' });
  }

  try {
    const hashedPassword = hashPassword(password);
    const stmt = db.prepare('INSERT INTO users (email, password, name, bio) VALUES (?, ?, ?, ?)');
    const result = stmt.run(email.trim(), hashedPassword, name.trim(), 'Competitive programmer & full-stack developer');
    
    // Auto-create default project for user
    try {
      db.prepare('INSERT INTO projects (user_email, name) VALUES (?, ?)').run(email.trim(), 'My First Project');
    } catch (_) {}

    res.json({ 
      success: true, 
      message: 'Registration successful',
      user: {
        id: result.lastInsertRowid,
        email: email.trim(),
        name: name.trim(),
        bio: 'Competitive programmer & full-stack developer'
      }
    });
  } catch (error) {
    if (error.message.includes('UNIQUE constraint')) {
      res.status(409).json({ success: false, message: 'An account with this email already exists' });
    } else {
      res.status(500).json({ success: false, message: 'Registration failed: ' + error.message });
    }
  }
});

// Login endpoint
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ success: false, message: 'Email and password are required' });
  }

  try {
    const hashedPassword = hashPassword(password);
    const stmt = db.prepare('SELECT id, email, name, bio, password FROM users WHERE email = ?');
    const user = stmt.get(email.trim());

    if (user && user.password === hashedPassword) {
      res.json({ 
        success: true, 
        message: 'Login successful', 
        user: {
          id: user.id,
          email: user.email,
          name: user.name || 'Developer',
          bio: user.bio || ''
        }
      });
    } else {
      res.status(401).json({ success: false, message: 'Invalid email or password credentials' });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: 'Login failed: ' + error.message });
  }
});

// Update Profile endpoint
app.post('/api/auth/profile', (req, res) => {
  const { email, name, bio } = req.body;
  if (!email) {
    return res.status(400).json({ success: false, message: 'Email is required' });
  }

  try {
    db.prepare('UPDATE users SET name = ?, bio = ?, updated_at = CURRENT_TIMESTAMP WHERE email = ?')
      .run(name ? name.trim() : 'Developer', bio ? bio.trim() : '', email.trim());

    const user = db.prepare('SELECT id, email, name, bio FROM users WHERE email = ?').get(email.trim());
    res.json({ success: true, message: 'Profile updated', user });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Profile update failed: ' + error.message });
  }
});

// Change Password endpoint
app.post('/api/auth/change-password', (req, res) => {
  const { email, currentPassword, newPassword } = req.body;
  if (!email || !currentPassword || !newPassword) {
    return res.status(400).json({ success: false, message: 'All fields are required' });
  }

  if (newPassword.length < 4) {
    return res.status(400).json({ success: false, message: 'New password must be at least 4 characters' });
  }

  try {
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim());
    if (!user) {
      return res.status(404).json({ success: false, message: 'User account not found' });
    }

    if (user.password !== hashPassword(currentPassword)) {
      return res.status(401).json({ success: false, message: 'Current password does not match' });
    }

    db.prepare('UPDATE users SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE email = ?')
      .run(hashPassword(newPassword), email.trim());

    res.json({ success: true, message: 'Password updated successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to update password: ' + error.message });
  }
});

// Clean up old files periodically
setInterval(() => {
  const files = fs.readdirSync(tempDir);
  const now = Date.now();
  files.forEach(file => {
    const filePath = path.join(tempDir, file);
    const stats = fs.statSync(filePath);
    if (now - stats.mtimeMs > 300000) { // 5 minutes
      fs.unlinkSync(filePath);
    }
  });
}, 60000); // Run every minute

// Evict stale compile cache artifacts to control disk usage.
setInterval(() => {
  const now = Date.now();
  const maxAgeMs = 60 * 60 * 1000; // 1 hour

  for (const dir of [cppCacheDir, javaCacheDir]) {
    const entries = fs.readdirSync(dir);
    for (const entry of entries) {
      const entryPath = path.join(dir, entry);
      try {
        const stats = fs.statSync(entryPath);
        if (now - stats.mtimeMs > maxAgeMs) {
          fs.rmSync(entryPath, { recursive: true, force: true });
        }
      } catch (err) {
        // Ignore cache cleanup errors.
      }
    }
  }

  // Also evict run_cache database entries older than 1 hour
  try {
    db.prepare("DELETE FROM run_cache WHERE created_at < datetime('now', '-1 hour')").run();
  } catch (err) {
    // Ignore run_cache cleanup errors.
  }
}, 5 * 60 * 1000);

// Save user code to database
app.post('/api/code/save', (req, res) => {
  const { email, language, code } = req.body;

  if (!email || !language || !code) {
    return res.status(400).json({ error: 'Email, language, and code are required' });
  }

  try {
    const stmt = db.prepare(`
      INSERT INTO user_code (email, language, code, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(email, language) 
      DO UPDATE SET code = ?, updated_at = CURRENT_TIMESTAMP
    `);
    
    stmt.run(email, language, code, code);
    res.json({ success: true, message: 'Code saved successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to save code: ' + error.message });
  }
});

// Get saved code for user and language
app.get('/api/code/:email/:language', (req, res) => {
  const { email, language } = req.params;

  try {
    const stmt = db.prepare('SELECT code FROM user_code WHERE email = ? AND language = ?');
    const result = stmt.get(email, language);
    
    if (result) {
      res.json({ code: result.code });
    } else {
      res.json({ code: null });
    }
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve code: ' + error.message });
  }
});

// Get history for a user with optional filtering
app.get('/api/history/:email', (req, res) => {
  const { email } = req.params;
  const { filename, language, limit = 100 } = req.query;

  try {
    let query = `
      SELECT id, email, filename, language, code, input, output, message, status, execution_time_ms, created_at as timestamp
      FROM code_history 
      WHERE email = ? 
    `;
    const params = [email];

    if (filename) {
      query += ' AND filename = ?';
      params.push(filename);
    }
    if (language) {
      query += ' AND language = ?';
      params.push(language);
    }

    query += ' ORDER BY created_at DESC LIMIT ?';
    params.push(Number(limit) || 100);

    const stmt = db.prepare(query);
    const history = stmt.all(...params);
    res.json({ history });
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve history: ' + error.message });
  }
});

// Save code to history (Manual snapshot or Execution record)
app.post('/api/history/save', (req, res) => {
  const { 
    email, 
    filename = 'main.cpp', 
    language = 'cpp', 
    code, 
    input = '', 
    output = '', 
    message = 'Manual Snapshot',
    status = 'success',
    executionTimeMs = 0
  } = req.body;

  if (!email || !code) {
    return res.status(400).json({ error: 'Email and code are required' });
  }

  try {
    const stmt = db.prepare(`
      INSERT INTO code_history (email, filename, language, code, input, output, message, status, execution_time_ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `);
    
    const result = stmt.run(email, filename, language, code, input, output, message, status, executionTimeMs);
    res.json({ success: true, message: 'History saved successfully', id: result.lastInsertRowid });
  } catch (error) {
    res.status(500).json({ error: 'Failed to save history: ' + error.message });
  }
});

// Delete a history entry
app.delete('/api/history/:email/:id', (req, res) => {
  const { email, id } = req.params;

  try {
    const stmt = db.prepare('DELETE FROM code_history WHERE email = ? AND id = ?');
    const result = stmt.run(email, id);
    
    if (result.changes > 0) {
      res.json({ success: true, message: 'History entry deleted' });
    } else {
      res.status(404).json({ error: 'History entry not found' });
    }
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete history: ' + error.message });
  }
});

// Import History endpoints
app.get('/api/import-history/:email', (req, res) => {
  const { email } = req.params;
  try {
    const stmt = db.prepare('SELECT * FROM import_history WHERE email = ? ORDER BY created_at DESC LIMIT 50');
    const history = stmt.all(email);
    res.json({ history });
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve import history: ' + error.message });
  }
});

app.post('/api/import-history', (req, res) => {
  const { email, filename, importSource = 'Local Upload', status = 'completed', fileSize = 0 } = req.body;
  if (!email || !filename) {
    return res.status(400).json({ error: 'Email and filename are required' });
  }
  try {
    const stmt = db.prepare(`
      INSERT INTO import_history (email, filename, import_source, status, file_size, created_at)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `);
    stmt.run(email, filename, importSource, status, fileSize);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to log import: ' + error.message });
  }
});

// Intelligent Line-by-line Diff Algorithm
function computeLineDiff(text1 = '', text2 = '') {
  const lines1 = text1.split('\n');
  const lines2 = text2.split('\n');
  const diff = [];
  let i = 0, j = 0;
  let added = 0, removed = 0, unchanged = 0;

  while (i < lines1.length || j < lines2.length) {
    if (i < lines1.length && j < lines2.length && lines1[i] === lines2[j]) {
      diff.push({ type: 'unchanged', text: lines1[i], line1: i + 1, line2: j + 1 });
      unchanged++;
      i++;
      j++;
    } else if (j < lines2.length && (!lines1.slice(i, i + 8).includes(lines2[j]) || i >= lines1.length)) {
      diff.push({ type: 'added', text: lines2[j], line1: null, line2: j + 1 });
      added++;
      j++;
    } else if (i < lines1.length) {
      diff.push({ type: 'removed', text: lines1[i], line1: i + 1, line2: null });
      removed++;
      i++;
    }
  }

  return { diff, summary: { added, removed, unchanged } };
}

// Code Comparison & Diff Endpoint
app.post('/api/code-compare', (req, res) => {
  const { email = 'guest@quantum.ide', filename = 'unknown', v1 = '', v2 = '', v1Label = 'Original Version', v2Label = 'Compared Version' } = req.body;
  
  const result = computeLineDiff(v1, v2);
  const summaryStr = `+${result.summary.added} -${result.summary.removed} =${result.summary.unchanged}`;

  try {
    db.prepare(`
      INSERT INTO code_comparison_history (email, filename, v1_label, v2_label, diff_summary, created_at)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(email, filename, v1Label, v2Label, summaryStr);
  } catch (_) {}

  res.json({
    success: true,
    diff: result.diff,
    summary: result.summary,
    v1Label,
    v2Label,
    filename
  });
});

app.get('/api/code-compare/history/:email', (req, res) => {
  const { email } = req.params;
  try {
    const stmt = db.prepare('SELECT * FROM code_comparison_history WHERE email = ? ORDER BY created_at DESC LIMIT 50');
    const history = stmt.all(email);
    res.json({ history });
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve comparisons: ' + error.message });
  }
});

// List project files for a user from physical workspace
const workspaceDir = path.join(__dirname, 'workspace');
if (!fs.existsSync(workspaceDir)) {
  fs.mkdirSync(workspaceDir, { recursive: true });
}

function sanitizeFolderName(name) {
  return name.replace(/[<>:"\/\\|?*\x00-\x1F]/g, '_');
}

const defaultFiles = [
  { name: 'main.cpp', content: `#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    cout << "Hello, Quantum C++!" << endl;\n    return 0;\n}` },
  { name: 'main.py', content: `print("Hello, Quantum Python!")` },
  { name: 'Main.java', content: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, Quantum Java!");\n    }\n}` }
];

function detectLanguageFromFileName(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.c') || lower.endsWith('.h') || lower.endsWith('.hpp')) return 'cpp';
  return 'cpp';
}

app.get('/api/project-files/:email', (req, res) => {
  const { email } = req.params;

  try {
    const sanitizedEmail = sanitizeFolderName(email);
    const userWorkspaceDir = path.join(workspaceDir, sanitizedEmail);

    if (!fs.existsSync(userWorkspaceDir)) {
      fs.mkdirSync(userWorkspaceDir, { recursive: true });
      // Populate default files
      defaultFiles.forEach(file => {
        fs.writeFileSync(path.join(userWorkspaceDir, file.name), file.content);
        try {
          db.prepare(`
            INSERT OR IGNORE INTO project_files (email, filename, language, content, updated_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
          `).run(email, file.name, detectLanguageFromFileName(file.name), file.content);
        } catch (_) {}
      });
    }

    // Read all files in workspace
    const filenames = fs.readdirSync(userWorkspaceDir);
    const files = [];

    filenames.forEach(filename => {
      if (filename === '.quantum_state.json' || filename.startsWith('.')) return;
      const filePath = path.join(userWorkspaceDir, filename);
      try {
        const stat = fs.statSync(filePath);
        if (stat.isFile()) {
          const content = fs.readFileSync(filePath, 'utf8');
          const language = detectLanguageFromFileName(filename);
          files.push({
            name: filename,
            language,
            content,
            updated_at: stat.mtime.toISOString()
          });
        }
      } catch (e) {
        // Skip files that fail to read
      }
    });

    // Sort files by modified time desc
    files.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));

    res.json({ files, workspacePath: path.resolve(userWorkspaceDir) });
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve project files: ' + error.message });
  }
});

// Save or update one project file for a user (disk + DB + code history snapshot)
app.post('/api/project-files/save', (req, res) => {
  const { email, name, content, folder = '' } = req.body;

  if (!email || !name || typeof content !== 'string') {
    return res.status(400).json({ error: 'Email, name, and content are required' });
  }

  try {
    const sanitizedEmail = sanitizeFolderName(email);
    const userWorkspaceDir = path.join(workspaceDir, sanitizedEmail);
    if (!fs.existsSync(userWorkspaceDir)) {
      fs.mkdirSync(userWorkspaceDir, { recursive: true });
    }

    const safeName = path.basename(name);
    const filePath = path.join(userWorkspaceDir, safeName);
    
    fs.writeFileSync(filePath, content);

    const lang = detectLanguageFromFileName(safeName);

    // Update in database project_files table
    try {
      db.prepare(`
        INSERT INTO project_files (email, filename, language, content, folder, updated_at)
        VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(email, filename)
        DO UPDATE SET content = ?, language = ?, folder = ?, updated_at = CURRENT_TIMESTAMP
      `).run(email, safeName, lang, content, folder, content, lang, folder);
    } catch (_) {}

    // Auto-record snapshot in code_history
    try {
      db.prepare(`
        INSERT INTO code_history (email, filename, language, code, input, output, message, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      `).run(email, safeName, lang, content, '', '', 'Saved Version', 'saved');
    } catch (_) {}

    res.json({ success: true, message: 'Project file saved successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to save project file: ' + error.message });
  }
});

// Rename a project file
app.post('/api/project-files/rename', (req, res) => {
  const { email, oldName, newName } = req.body;

  if (!email || !oldName || !newName) {
    return res.status(400).json({ error: 'Email, oldName, and newName are required' });
  }

  try {
    const sanitizedEmail = sanitizeFolderName(email);
    const userWorkspaceDir = path.join(workspaceDir, sanitizedEmail);
    const safeOldName = path.basename(oldName);
    const safeNewName = path.basename(newName);

    const oldPath = path.join(userWorkspaceDir, safeOldName);
    const newPath = path.join(userWorkspaceDir, safeNewName);

    if (!fs.existsSync(oldPath)) {
      return res.status(404).json({ error: 'File not found' });
    }
    if (fs.existsSync(newPath)) {
      return res.status(400).json({ error: 'A file with this name already exists' });
    }

    fs.renameSync(oldPath, newPath);
    res.json({ success: true, message: 'File renamed successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to rename file: ' + error.message });
  }
});

// Delete one project file for a user
app.delete('/api/project-files/:email/:filename', (req, res) => {
  const { email, filename } = req.params;

  try {
    const sanitizedEmail = sanitizeFolderName(email);
    const userWorkspaceDir = path.join(workspaceDir, sanitizedEmail);
    const safeName = path.basename(filename);
    const filePath = path.join(userWorkspaceDir, safeName);

    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      res.json({ success: true, message: 'Project file deleted' });
    } else {
      res.status(404).json({ error: 'Project file not found' });
    }
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete project file: ' + error.message });
  }
});

// Delete all project files for a user (Clear Workspace)
app.delete('/api/project-files/:email', (req, res) => {
  const { email } = req.params;

  try {
    const sanitizedEmail = sanitizeFolderName(email);
    const userWorkspaceDir = path.join(workspaceDir, sanitizedEmail);

    if (fs.existsSync(userWorkspaceDir)) {
      const files = fs.readdirSync(userWorkspaceDir);
      files.forEach(file => {
        const filePath = path.join(userWorkspaceDir, file);
        if (fs.statSync(filePath).isFile()) {
          fs.unlinkSync(filePath);
        }
      });
      res.json({ success: true, message: 'Workspace cleared successfully' });
    } else {
      res.json({ success: true, message: 'Workspace already empty' });
    }
  } catch (error) {
    res.status(500).json({ error: 'Failed to clear workspace: ' + error.message });
  }
});

// Open workspace folder in native explorer
app.post('/api/workspace/open', (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'Email is required' });
  }

  try {
    const sanitizedEmail = sanitizeFolderName(email);
    const userWorkspaceDir = path.join(workspaceDir, sanitizedEmail);

    if (!fs.existsSync(userWorkspaceDir)) {
      fs.mkdirSync(userWorkspaceDir, { recursive: true });
    }

    const command = process.platform === 'win32' ? 'explorer.exe' :
                    process.platform === 'darwin' ? 'open' : 'xdg-open';
                    
    spawn(command, [userWorkspaceDir], { shell: true, detached: true, stdio: 'ignore' }).unref();

    res.json({ success: true, message: 'Opening workspace folder...' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to open workspace folder: ' + error.message });
  }
});

// Get workspace state
app.get('/api/workspace/state/:email', (req, res) => {
  const { email } = req.params;
  try {
    const sanitizedEmail = sanitizeFolderName(email);
    const statePath = path.join(workspaceDir, sanitizedEmail, '.quantum_state.json');
    if (fs.existsSync(statePath)) {
      const stateContent = fs.readFileSync(statePath, 'utf8');
      res.json(JSON.parse(stateContent));
    } else {
      res.json({
        lastOpenedFile: '',
        recentOpenedFiles: [],
        recentCompiledFiles: [],
        openTabs: []
      });
    }
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve workspace state: ' + error.message });
  }
});

// Save workspace state
app.post('/api/workspace/state/save', (req, res) => {
  const { email, state } = req.body;
  if (!email || !state) {
    return res.status(400).json({ error: 'Email and state are required' });
  }
  try {
    const sanitizedEmail = sanitizeFolderName(email);
    const userWorkspaceDir = path.join(workspaceDir, sanitizedEmail);
    if (!fs.existsSync(userWorkspaceDir)) {
      fs.mkdirSync(userWorkspaceDir, { recursive: true });
    }
    const statePath = path.join(userWorkspaceDir, '.quantum_state.json');
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to save workspace state: ' + error.message });
  }
});

// Compile and execute code
app.post('/api/compile', async (req, res) => {
  const { code, language, input, email, filename } = req.body;

  if (!code || !language) {
    return res.status(400).json({ error: 'Code and language are required' });
  }

  try {
    let workspaceFilePath = null;
    if (email && filename) {
      const sanitized = sanitizeFolderName(email);
      const userWorkspaceDir = path.join(workspaceDir, sanitized);
      if (!fs.existsSync(userWorkspaceDir)) {
        fs.mkdirSync(userWorkspaceDir, { recursive: true });
      }
      workspaceFilePath = path.join(userWorkspaceDir, path.basename(filename));
      // Save before compilation
      fs.writeFileSync(workspaceFilePath, code);
    }

    // Query cache to minimize latency
    const cacheKey = shortHash(`${language.toLowerCase()}:${code}:${input || ''}`);
    try {
      const cached = db.prepare('SELECT * FROM run_cache WHERE key = ?').get(cacheKey);
      if (cached) {
        return res.json({
          success: !!cached.success,
          output: cached.output,
          error: cached.error || undefined,
          cached: true
        });
      }
    } catch (cacheErr) {
      console.error('Cache query error:', cacheErr);
    }

    const startTime = Date.now();
    let result;
    const langLower = language.toLowerCase();
    switch (langLower) {
      case 'cpp':
        result = await compileCpp(code, input, workspaceFilePath);
        break;
      case 'python':
        result = await runPython(code, input, workspaceFilePath);
        break;
      case 'java':
        result = await compileJava(code, input, workspaceFilePath);
        break;
      case 'javascript':
      case 'js':
      case 'node':
        result = await runJavascript(code, input, workspaceFilePath);
        break;
      default:
        return res.status(400).json({ error: `Unsupported language "${language}". Supported: C++, Python, Java, JavaScript` });
    }

    const durationMs = Date.now() - startTime;
    result.executionTimeMs = durationMs;

    // Save outputs to run_cache
    try {
      db.prepare('INSERT OR REPLACE INTO run_cache (key, success, output, error) VALUES (?, ?, ?, ?)')
        .run(cacheKey, result.success ? 1 : 0, result.output || '', result.error || null);
    } catch (cacheErr) {
      console.error('Cache save error:', cacheErr);
    }

    // Automatically record persistent execution snapshot in code_history
    if (email) {
      try {
        db.prepare(`
          INSERT INTO code_history (email, filename, language, code, input, output, message, status, execution_time_ms, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `).run(
          email,
          filename || 'active_code',
          langLower,
          code,
          input || '',
          result.success ? (result.output || '') : (result.error || ''),
          result.success ? 'Execution Completed' : 'Execution Failed',
          result.success ? 'success' : 'error',
          durationMs
        );
      } catch (histErr) {
        console.error('History save error:', histErr);
      }
    }

    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// C++ compilation and execution
async function compileCpp(code, input, workspaceFilePath = null) {
  if (!CPP_COMPILER) {
    return {
      success: false,
      error: 'C++ compiler not found',
      output: 'No C++ compiler executable was found in PATH. Install g++ (recommended) or clang++, or set CPP_COMPILER env var.'
    };
  }

  const codeHash = shortHash(code);
  const sourceFile = workspaceFilePath || path.join(cppCacheDir, `${codeHash}.cpp`);
  const outputFile = path.join(cppCacheDir, `${codeHash}${CPP_EXEC_EXT}`);

  if (!workspaceFilePath && !fs.existsSync(sourceFile)) {
    fs.writeFileSync(sourceFile, code);
  }

  if (!fs.existsSync(outputFile)) {
    const compileResult = await runProcess(CPP_COMPILER, [sourceFile, '-std=c++17', '-pipe', '-w', '-O0', `-I${cppCacheDir}`, '-o', outputFile], {
      timeoutMs: 30000
    });

    if (compileResult.timedOut) {
      if (!workspaceFilePath) cleanup([sourceFile, outputFile]);
      return {
        success: false,
        output: compileResult.stdout,
        error: 'Compilation timeout (30 seconds exceeded)'
      };
    }

    if (compileResult.spawnError || compileResult.code !== 0) {
      if (!workspaceFilePath) cleanup([sourceFile, outputFile]);
      return {
        success: false,
        output: compileResult.stdout || '',
        error: `Compilation Error:\n${compileResult.stderr || compileResult.stdout || `Compiler returned exit code ${compileResult.code}`}`
      };
    }
  }

  const execResult = await runProcess(outputFile, [], {
    input,
    timeoutMs: 5000
  });

  if (execResult.timedOut) {
    return {
      success: false,
      output: execResult.stdout,
      error: 'Execution timeout (5 seconds exceeded)'
    };
  }

  if (execResult.spawnError || execResult.code !== 0) {
    return {
      success: false,
      output: execResult.stdout || '',
      error: `Runtime Error:\n${execResult.stderr || 'Program exited with non-zero status code.'}`
    };
  }

  return {
    success: true,
    output: execResult.stdout || 'Program executed successfully with no output'
  };
}

// Python execution
async function runPython(code, input, workspaceFilePath = null) {
  const args = workspaceFilePath ? [workspaceFilePath] : ['-c', code];
  const execResult = await runProcess(PYTHON_CMD, args, {
    input,
    timeoutMs: 5000
  });

  if (execResult.timedOut) {
    return {
      success: false,
      output: execResult.stdout,
      error: 'Execution timeout (5 seconds exceeded)'
    };
  }

  if (execResult.spawnError || execResult.code !== 0) {
    return {
      success: false,
      output: execResult.stdout || '',
      error: `Runtime Error:\n${execResult.stderr || 'Program exited with non-zero status code.'}`
    };
  }

  return {
    success: true,
    output: execResult.stdout || 'Program executed successfully with no output'
  };
}

// Java compilation and execution
async function compileJava(code, input, workspaceFilePath = null) {
  const classNameMatch = code.match(/public\s+class\s+(\w+)/);
  if (!classNameMatch) {
    return {
      success: false,
      error: 'Could not find public class declaration',
      output: 'Make sure your code contains: public class ClassName'
    };
  }

  const className = classNameMatch[1];
  const codeHash = shortHash(code);
  const classDir = path.join(javaCacheDir, `${codeHash}_${className}`);
  const classFile = path.join(classDir, `${className}.class`);

  if (!fs.existsSync(classDir)) {
    fs.mkdirSync(classDir, { recursive: true });
  }

  if (!fs.existsSync(classFile)) {
    let sourceFile;
    if (workspaceFilePath) {
      sourceFile = workspaceFilePath;
    } else {
      sourceFile = path.join(classDir, `${className}.java`);
      fs.writeFileSync(sourceFile, code);
    }

    const compileResult = await runProcess('javac', ['-d', classDir, sourceFile], {
      timeoutMs: 30000
    });

    if (compileResult.timedOut) {
      if (!workspaceFilePath) cleanup([classDir]);
      return {
        success: false,
        output: compileResult.stdout,
        error: 'Compilation timeout (30 seconds exceeded)'
      };
    }

    if (compileResult.spawnError || compileResult.code !== 0) {
      if (!workspaceFilePath) cleanup([classDir]);
      return {
        success: false,
        output: compileResult.stdout || '',
        error: `Compilation Error:\n${compileResult.stderr || compileResult.stdout || 'Compilation failed'}`
      };
    }
  }

  const execResult = await runProcess('java', ['-cp', classDir, className], {
    input,
    timeoutMs: 5000
  });

  if (execResult.timedOut) {
    return {
      success: false,
      output: execResult.stdout,
      error: 'Execution timeout (5 seconds exceeded)'
    };
  }

  if (execResult.spawnError || execResult.code !== 0) {
    return {
      success: false,
      output: execResult.stdout || '',
      error: `Runtime Error:\n${execResult.stderr || 'Program exited with non-zero status code.'}`
    };
  }

  return {
    success: true,
    output: execResult.stdout || 'Program executed successfully with no output'
  };
}

// JavaScript (Node.js) execution
async function runJavascript(code, input, workspaceFilePath = null) {
  const args = workspaceFilePath ? [workspaceFilePath] : ['-e', code];
  const execResult = await runProcess(process.execPath || 'node', args, {
    input,
    timeoutMs: 5000
  });

  if (execResult.timedOut) {
    return {
      success: false,
      output: execResult.stdout,
      error: 'Execution timeout (5 seconds exceeded)'
    };
  }

  if (execResult.spawnError || execResult.code !== 0) {
    return {
      success: false,
      output: execResult.stdout || '',
      error: `Runtime Error:\n${execResult.stderr || 'Program exited with non-zero status code.'}`
    };
  }

  return {
    success: true,
    output: execResult.stdout || 'Program executed successfully with no output'
  };
}

// Cleanup helper
function cleanup(files) {
  files.forEach(file => {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    } catch (err) {
      // Ignore cleanup errors
    }
  });
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'OK',
    message: 'Code compiler server is running',
    compilers: {
      cpp: CPP_COMPILER,
      python: PYTHON_CMD,
      java: 'javac/java'
    }
  });
});

// Helper for Ollama requests using native http module (prevents undici HeadersTimeoutError on slow local model loads)
function postOllama(url, body) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port,
      path: parsedUrl.pathname,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      timeout: 300000 // 5 minutes timeout to allow Ollama to load model
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            json: async () => parsed
          });
        } catch (e) {
          reject(new Error('Invalid JSON response from Ollama'));
        }
      });
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Ollama request timed out (model loading took too long)'));
    });

    req.write(JSON.stringify(body));
    req.end();
  });
}

// Detect available Ollama model dynamically, falling back to installed Qwen models
async function getAvailableOllamaModel() {
  const defaultModel = 'qwen2.5:latest';
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:11434/api/tags', (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          const models = parsed.models || [];
          const modelNames = models.map(m => m.name);

          if (modelNames.includes('qwen3.5:latest')) {
            resolve('qwen3.5:latest');
          } else if (modelNames.includes('qwen2.5-coder:latest')) {
            resolve('qwen2.5-coder:latest');
          } else if (modelNames.includes('qwen2.5:latest')) {
            resolve('qwen2.5:latest');
          } else {
            const qwenModel = modelNames.find(name => name.toLowerCase().includes('qwen'));
            if (qwenModel) {
              resolve(qwenModel);
            } else if (modelNames.length > 0) {
              resolve(modelNames[0]);
            } else {
              resolve(defaultModel);
            }
          }
        } catch (e) {
          resolve(defaultModel);
        }
      });
    });
    req.on('error', () => {
      resolve(defaultModel);
    });
    req.setTimeout(2000, () => {
      req.destroy();
      resolve(defaultModel);
    });
  });
}

// Robust query wrapper that automatically retries with lighter models if the primary model hits OOM (500)
async function queryOllamaWithFallback(url, payload) {
  let modelNames = [];
  try {
    const tagsResponse = await new Promise((resolve, reject) => {
      const tagReq = http.get('http://127.0.0.1:11434/api/tags', (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
        });
      });
      tagReq.on('error', reject);
      tagReq.setTimeout(2000, () => { tagReq.destroy(); reject(new Error('Tags timeout')); });
    });
    modelNames = (tagsResponse.models || []).map(m => m.name);
  } catch (err) {
    console.warn('Could not fetch Ollama models list for fallback:', err.message);
  }

  const candidates = [payload.model];
  const fallbacks = ['deepseek-coder-lite:latest', 'gemma2:2b', 'qwen2.5-coder:latest', 'qwen2.5:latest'];
  for (const f of fallbacks) {
    if (modelNames.includes(f) && !candidates.includes(f)) {
      candidates.push(f);
    }
  }
  for (const m of modelNames) {
    if (!candidates.includes(m)) {
      candidates.push(m);
    }
  }

  let lastError = null;
  for (const model of candidates) {
    try {
      const response = await postOllama(url, { ...payload, model });
      if (response.ok) {
        return response;
      }
      lastError = new Error(`Ollama returned status ${response.status} for model ${model}`);
      console.warn(lastError.message);
    } catch (err) {
      lastError = err;
      console.warn(`Failed Ollama request for model ${model}:`, err.message);
    }
  }
  throw lastError || new Error('All Ollama models failed to run');
}

// AI chat endpoint
app.post('/api/ai/chat', async (req, res) => {
  const { messages, code, language } = req.body;
  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'Messages array is required' });
  }

  const systemMessage = {
    role: 'system',
    content: `You are Quantum Bot, an advanced AI programming assistant embedded in the Quantum IDE.
The user is working in "${language || 'unknown'}".
Here is their current code:
\`\`\`${language || ''}
${code || ''}
\`\`\`
Provide helpful, extremely concise, and technically accurate responses. Limit your answer to 1-2 sentences maximum. Be as brief and direct as possible. If demonstrating solutions, show ONLY the modified lines or a short snippet. Do not explain standard concepts.
IMPORTANT: Do not output reasoning, thinking, or planning steps. Start your reply directly with the help or solution.`
  };

  try {
    const activeModel = await getAvailableOllamaModel();
    const response = await queryOllamaWithFallback('http://127.0.0.1:11434/api/chat', {
      model: activeModel,
      messages: [systemMessage, ...messages],
      stream: false,
      think: false,
      options: {
        num_predict: 250,
        temperature: 0.3
      }
    });

    if (!response.ok) {
      throw new Error(`Ollama returned status ${response.status}`);
    }

    const data = await response.json();
    res.json({
      success: true,
      message: data.message?.content || 'No response from AI model.'
    });
  } catch (error) {
    console.error('Ollama Chat error:', error);
    res.status(500).json({
      success: false,
      error: 'Ollama is offline or model is not running. Start Ollama and pull your model.'
    });
  }
});

// AI explain compile error endpoint
app.post('/api/ai/explain-error', async (req, res) => {
  const { code, language, error } = req.body;
  if (!error) {
    return res.status(400).json({ error: 'Error message is required' });
  }

  const promptContent = `You are Quantum Bot, an expert compiler troubleshooter.
The user is coding in "${language || 'unknown'}".
The compilation or runtime process failed with the following error:
\`\`\`
${error}
\`\`\`

Here is their current code:
\`\`\`${language || ''}
${code || ''}
\`\`\`

Analyze the error and the code. Explain in 1-2 sentences what the issue is, specify the line number, and then provide a short code snippet showing the fix. Do not write introductory or concluding filler text. Do not output reasoning or thinking steps.`;

  try {
    const activeModel = await getAvailableOllamaModel();
    const response = await queryOllamaWithFallback('http://127.0.0.1:11434/api/chat', {
      model: activeModel,
      messages: [{ role: 'user', content: promptContent }],
      stream: false,
      think: false,
      options: {
        num_predict: 300,
        temperature: 0.3
      }
    });

    if (!response.ok) {
      throw new Error(`Ollama returned status ${response.status}`);
    }

    const data = await response.json();
    res.json({
      success: true,
      explanation: data.message?.content || 'No explanation available.'
    });
  } catch (error) {
    console.error('Ollama Explain error:', error);
    res.status(500).json({
      success: false,
      error: 'Ollama is offline. Ensure Ollama is running.'
    });
  }
});

// Share project endpoint
app.post('/api/share', (req, res) => {
  const { title = 'Untitled Project', language, code, input } = req.body;
  if (!code || !language) {
    return res.status(400).json({ error: 'Code and language are required' });
  }

  const shareId = crypto.randomBytes(6).toString('hex');
  try {
    const stmt = db.prepare('INSERT INTO shared_projects (id, title, language, code, input) VALUES (?, ?, ?, ?, ?)');
    stmt.run(shareId, title, language, code, input || '');
    res.json({ success: true, shareId, shareUrl: `${req.protocol}://${req.get('host')}/?share=${shareId}` });
  } catch (error) {
    res.status(500).json({ error: 'Failed to share project: ' + error.message });
  }
});

app.get('/api/share/:id', (req, res) => {
  const { id } = req.params;
  try {
    const stmt = db.prepare('SELECT * FROM shared_projects WHERE id = ?');
    const project = stmt.get(id);
    if (project) {
      res.json({ success: true, project });
    } else {
      res.status(404).json({ error: 'Shared project not found' });
    }
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve shared project: ' + error.message });
  }
});

// Diagnostic & Debug Inspection endpoint
app.post('/api/debug', async (req, res) => {
  const { code, language, input, filename } = req.body;
  if (!code || !language) {
    return res.status(400).json({ error: 'Code and language are required' });
  }

  try {
    const diagnostics = [];
    const lang = language.toLowerCase();

    if (lang === 'cpp') {
      const tempCpp = path.join(tempDir, `debug_${Date.now()}.cpp`);
      fs.writeFileSync(tempCpp, code);
      const result = await runProcess(CPP_COMPILER || 'g++', [
        '-std=c++17', '-fsyntax-only', '-Wall', '-Wextra', tempCpp
      ], { timeoutMs: 8000 });
      cleanup([tempCpp]);

      const rawOutput = (result.stderr || '') + (result.stdout || '');
      const lines = rawOutput.split('\n');
      lines.forEach(line => {
        if (line.includes(': error:') || line.includes(': warning:')) {
          const parts = line.split(':');
          const lineNum = parts[1] ? parseInt(parts[1]) : 1;
          const colNum = parts[2] ? parseInt(parts[2]) : 1;
          const isErr = line.includes(': error:');
          diagnostics.push({
            line: lineNum,
            col: colNum,
            type: isErr ? 'error' : 'warning',
            message: line.substring(line.indexOf(isErr ? 'error:' : 'warning:')).trim()
          });
        }
      });

      return res.json({
        success: true,
        diagnostics,
        exitCode: result.code,
        summary: diagnostics.length === 0 ? 'All syntax checks passed. No warnings or errors.' : `Found ${diagnostics.length} diagnostic notices.`,
        raw: rawOutput
      });
    } else if (lang === 'python') {
      const tempPy = path.join(tempDir, `debug_${Date.now()}.py`);
      fs.writeFileSync(tempPy, code);
      const result = await runProcess(PYTHON_CMD, ['-m', 'py_compile', tempPy], { timeoutMs: 5000 });
      cleanup([tempPy]);

      const rawOutput = result.stderr || '';
      if (result.code !== 0) {
        const lineMatch = rawOutput.match(/line\s+(\d+)/i);
        diagnostics.push({
          line: lineMatch ? parseInt(lineMatch[1]) : 1,
          col: 1,
          type: 'error',
          message: rawOutput.trim()
        });
      }

      return res.json({
        success: true,
        diagnostics,
        exitCode: result.code,
        summary: diagnostics.length === 0 ? 'Python syntax validated successfully.' : 'Syntax error found.',
        raw: rawOutput
      });
    } else if (lang === 'java') {
      const classNameMatch = code.match(/public\s+class\s+(\w+)/);
      const className = classNameMatch ? classNameMatch[1] : 'Main';
      const tempJava = path.join(tempDir, `${className}.java`);
      fs.writeFileSync(tempJava, code);
      const result = await runProcess('javac', ['-Xlint:all', tempJava], { timeoutMs: 10000 });
      cleanup([tempJava, path.join(tempDir, `${className}.class`)]);

      const rawOutput = (result.stderr || '') + (result.stdout || '');
      const lines = rawOutput.split('\n');
      lines.forEach(line => {
        if (line.includes(': error:') || line.includes(': warning:')) {
          const parts = line.split(':');
          const lineNum = parts[1] ? parseInt(parts[1]) : 1;
          const isErr = line.includes(': error:');
          diagnostics.push({
            line: lineNum,
            col: 1,
            type: isErr ? 'error' : 'warning',
            message: line.substring(line.indexOf(isErr ? 'error:' : 'warning:')).trim()
          });
        }
      });

      return res.json({
        success: true,
        diagnostics,
        exitCode: result.code,
        summary: diagnostics.length === 0 ? 'Java compilation and lint check passed with zero issues.' : `Found ${diagnostics.length} notices.`,
        raw: rawOutput
      });
    }

    res.json({ success: true, diagnostics: [], summary: 'Diagnostics completed.' });
  } catch (error) {
    res.status(500).json({ error: 'Debugger diagnostic error: ' + error.message });
  }
});

app.get('/api/test-version', (req, res) => {
  res.json({ version: 2 });
});

app.listen(PORT, () => {
  console.log(`Backend server running on http://localhost:${PORT}`);
});

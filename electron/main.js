const { app, BrowserWindow, ipcMain, dialog, shell, screen, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const net = require('net');
const { spawn, execSync } = require('child_process');
const dataManager = require('./dataManager');

// Prevent multiple instances
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let splashWindow = null;
let backendProcess = null;
let backendPort = 5000;
let isShuttingDown = false;

const isPackaged = app.isPackaged;
const PROJECT_ROOT = path.resolve(__dirname, '..');

// Resolve executable/resource paths
function getBackendPath() {
  if (isPackaged) {
    const candidate1 = path.join(process.resourcesPath, 'backend', 'server.js');
    if (fs.existsSync(candidate1)) return candidate1;
    const candidate2 = path.join(__dirname, '..', 'backend', 'server.js');
    if (fs.existsSync(candidate2)) return candidate2;
  }
  return path.join(PROJECT_ROOT, 'backend', 'server.js');
}

function getBackendCwd() {
  if (isPackaged) {
    const candidate1 = path.join(process.resourcesPath, 'backend');
    if (fs.existsSync(candidate1)) return candidate1;
  }
  return path.join(PROJECT_ROOT, 'backend');
}

function getFrontendHtmlPath() {
  if (isPackaged) {
    const candidate1 = path.join(process.resourcesPath, 'frontend', 'dist', 'index.html');
    if (fs.existsSync(candidate1)) return candidate1;
    const candidate2 = path.join(__dirname, '..', 'frontend', 'dist', 'index.html');
    if (fs.existsSync(candidate2)) return candidate2;
  }
  return path.join(PROJECT_ROOT, 'frontend', 'dist', 'index.html');
}

// Check if port is in use on 127.0.0.1
function isPortInUse(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => {
      resolve(true);
    });
    tester.once('listening', () => {
      tester.close(() => resolve(false));
    });
    tester.listen(port, '127.0.0.1');
  });
}

// Find a guaranteed available local port starting from startPort
async function findAvailablePort(startPort = 5000) {
  let port = startPort;
  while (await isPortInUse(port)) {
    port++;
  }
  return port;
}

// Verify backend health via HTTP GET /api/health
function checkBackendHealth(port, timeoutMs = 25000) {
  const startTime = Date.now();
  dataManager.log('info', `Waiting for backend readiness on port ${port}...`);

  return new Promise((resolve) => {
    const attempt = () => {
      if (Date.now() - startTime >= timeoutMs) {
        dataManager.log('error', `Backend health check timed out after ${timeoutMs}ms.`);
        return resolve(false);
      }

      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          if (res.statusCode === 200) {
            try {
              const parsed = JSON.parse(body);
              if (parsed.status === 'ok') {
                dataManager.log('info', 'Backend health check passed successfully.', parsed);
                return resolve(true);
              }
            } catch (_) {}
          }
          setTimeout(attempt, 300);
        });
      });

      req.on('error', () => {
        setTimeout(attempt, 300);
      });

      req.setTimeout(800, () => {
        req.destroy();
        setTimeout(attempt, 300);
      });
    };

    attempt();
  });
}

// Kill process tree cleanly on Windows
function killProcessTree(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${proc.pid} /T /F 2>nul`, { stdio: 'ignore' });
    } else {
      process.kill(-proc.pid, 'SIGTERM');
    }
  } catch (_) {}
}

// Resolve Node.js runtime (bundled self-contained node or system node)
function getNodeExecutable() {
  const candidates = [
    isPackaged ? path.join(process.resourcesPath, 'bin', 'node.exe') : null,
    path.join(PROJECT_ROOT, 'bin', 'node.exe'),
    'node'
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate === 'node' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'node';
}

// Spawn the backend child process
function startBackendService(port) {
  const scriptPath = getBackendPath();
  const cwd = getBackendCwd();
  const nodeExecutable = getNodeExecutable();

  dataManager.log('info', 'Spawning local QuantumIDE backend service...', {
    scriptPath,
    cwd,
    nodeExecutable,
    port,
    isPackaged
  });

  const backendLogFile = path.join(dataManager.DIRECTORIES.logs, 'quantumide-backend.log');
  const outStream = fs.createWriteStream(backendLogFile, { flags: 'a' });

  const nodeEnv = {
    ...process.env,
    PORT: String(port),
    QUANTUM_DATA_DIR: dataManager.DIRECTORIES.root
  };

  backendProcess = spawn(nodeExecutable, [scriptPath], {
    cwd,
    env: nodeEnv,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  dataManager.log('info', `Backend spawned with PID: ${backendProcess.pid}`);


  backendProcess.stdout.pipe(outStream);
  backendProcess.stderr.pipe(outStream);

  backendProcess.on('exit', (code, signal) => {
    dataManager.log('warn', `Backend child process exited with code ${code}, signal: ${signal}`);
    if (!isShuttingDown && mainWindow && !mainWindow.isDestroyed()) {
      showBackendCrashRecovery(port);
    }
  });

  backendProcess.on('error', (err) => {
    dataManager.log('error', 'Backend process failed to spawn:', { error: err.message });
  });

  return backendProcess;
}

// Backend failure recovery prompt
function showBackendCrashRecovery(port) {
  dialog.showMessageBox(mainWindow || null, {
    type: 'error',
    title: 'QuantumIDE Backend Alert',
    message: 'QuantumIDE backend stopped unexpectedly.',
    detail: 'Would you like to restart the backend or view application logs?',
    buttons: ['Restart Backend', 'View Logs', 'Close'],
    defaultId: 0,
    cancelId: 2
  }).then(({ response }) => {
    if (response === 0) {
      // Restart
      startBackendService(port);
      checkBackendHealth(port, 15000);
    } else if (response === 1) {
      // View Logs
      shell.openPath(dataManager.DIRECTORIES.logs);
    } else {
      app.quit();
    }
  });
}

// Create Splash Screen while backend initializes
function createSplashScreen() {
  splashWindow = new BrowserWindow({
    width: 480,
    height: 320,
    frame: false,
    transparent: true,
    resizable: false,
    center: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  const splashHtml = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          background: #0f172a;
          color: #f8fafc;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          height: 100vh;
          border-radius: 16px;
          border: 1px solid rgba(255, 255, 255, 0.1);
          box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
          user-select: none;
          overflow: hidden;
        }
        .logo {
          font-size: 38px;
          font-weight: 800;
          letter-spacing: -1px;
          background: linear-gradient(135deg, #38bdf8 0%, #818cf8 50%, #c084fc 100%);
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
          margin-bottom: 8px;
        }
        .subtitle {
          font-size: 13px;
          color: #94a3b8;
          letter-spacing: 2px;
          text-transform: uppercase;
          margin-bottom: 24px;
        }
        .status {
          font-size: 13px;
          color: #38bdf8;
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .spinner {
          width: 14px;
          height: 14px;
          border: 2px solid rgba(56, 189, 248, 0.2);
          border-top-color: #38bdf8;
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }
        @keyframes spin { to { transform: rotate(360deg); } }
      </style>
    </head>
    <body>
      <div class="logo">⚡ QuantumIDE</div>
      <div class="subtitle">Windows Native Compiler & IDE</div>
      <div class="status">
        <div class="spinner"></div>
        <span>Initializing local environment & services...</span>
      </div>
    </body>
    </html>
  `;

  splashWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml)}`);
  splashWindow.once('ready-to-show', () => splashWindow.show());
}

// Create Main IDE Window
function createMainWindow() {
  const windowState = dataManager.loadWindowState(screen);

  mainWindow = new BrowserWindow({
    width: windowState.width || 1280,
    height: windowState.height || 850,
    x: windowState.x,
    y: windowState.y,
    minWidth: 900,
    minHeight: 600,
    title: 'QuantumIDE',
    backgroundColor: '#1e1e1e',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  if (windowState.isMaximized) {
    mainWindow.maximize();
  }

  // Ensure native Win32 window menu bar is completely removed
  mainWindow.removeMenu();
  mainWindow.setMenuBarVisibility(false);

  // Track window bounds for auto-save
  const handleBoundsChange = () => dataManager.saveWindowState(mainWindow);
  mainWindow.on('resize', handleBoundsChange);
  mainWindow.on('move', handleBoundsChange);
  mainWindow.on('close', handleBoundsChange);

  // Load frontend
  const htmlPath = getFrontendHtmlPath();
  const targetUrl = `file://${htmlPath}?backendUrl=http://127.0.0.1:${backendPort}`;

  dataManager.log('info', `Loading frontend from: ${targetUrl}`);
  mainWindow.loadURL(targetUrl);

  mainWindow.once('ready-to-show', () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
    mainWindow.show();
    mainWindow.focus();
    dataManager.log('info', 'QuantumIDE Main Window successfully displayed.');
  });
}

// Single Instance Focus Handler
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

// App Startup Sequence
app.whenReady().then(async () => {
  // Disable native OS window menu bar across the application
  Menu.setApplicationMenu(null);

  dataManager.log('info', 'QuantumIDE Desktop Application starting...');

  // 1. Initialize data directory & perform non-destructive safe migration
  const migrationResult = dataManager.performSafeMigration(PROJECT_ROOT);
  if (!migrationResult.success) {
    dataManager.log('error', 'Critical migration issue encountered.', migrationResult);
  }

  // 2. Show splash screen
  createSplashScreen();

  // 3. Find available port
  backendPort = await findAvailablePort(5000);
  dataManager.log('info', `Selected local backend port: ${backendPort}`);

  // 4. Start backend child process
  startBackendService(backendPort);

  // 5. Verify backend health
  const isHealthy = await checkBackendHealth(backendPort, 25000);

  if (isHealthy) {
    createMainWindow();
  } else {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
    }

    dialog.showMessageBox({
      type: 'error',
      title: 'Startup Error',
      message: 'QuantumIDE backend failed to start.',
      detail: 'The local compiler service did not respond in time.\n\nLogs are available in: ' + dataManager.DIRECTORIES.logs,
      buttons: ['Retry', 'View Logs', 'Close'],
      defaultId: 0,
      cancelId: 2
    }).then(async ({ response }) => {
      if (response === 0) {
        // Retry
        if (backendProcess) killProcessTree(backendProcess);
        startBackendService(backendPort);
        const retryOk = await checkBackendHealth(backendPort, 20000);
        if (retryOk) createMainWindow();
        else app.quit();
      } else if (response === 1) {
        shell.openPath(dataManager.DIRECTORIES.logs);
        app.quit();
      } else {
        app.quit();
      }
    });
  }
});

// Clean shutdown sequence
function performCleanExit() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  dataManager.log('info', 'QuantumIDE shutting down. Terminating backend services...');

  if (backendProcess) {
    killProcessTree(backendProcess);
    backendProcess = null;
  }
}

app.on('before-quit', performCleanExit);
app.on('will-quit', performCleanExit);

app.on('window-all-closed', () => {
  performCleanExit();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// IPC Dialog Handlers
ipcMain.handle('dialog:openFile', async (event, options = {}) => {
  if (!mainWindow) return null;
  return dialog.showOpenDialog(mainWindow, {
    title: 'Open File',
    properties: ['openFile'],
    ...options
  });
});

ipcMain.handle('dialog:saveFile', async (event, options = {}) => {
  if (!mainWindow) return null;
  return dialog.showSaveDialog(mainWindow, {
    title: 'Save File',
    ...options
  });
});

ipcMain.handle('shell:openExternal', async (event, url) => {
  if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
    shell.openExternal(url);
  }
});

ipcMain.handle('app:openLogsFolder', () => {
  shell.openPath(dataManager.DIRECTORIES.logs);
});

ipcMain.handle('app:openDataFolder', () => {
  shell.openPath(dataManager.DIRECTORIES.workspace);
});

ipcMain.handle('app:getVersion', () => {
  return app.getVersion();
});

ipcMain.handle('backend:restart', async () => {
  dataManager.log('info', 'Manual backend restart requested from renderer.');
  if (backendProcess) killProcessTree(backendProcess);
  startBackendService(backendPort);
  return checkBackendHealth(backendPort, 15000);
});

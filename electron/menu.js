const { Menu, app, shell } = require('electron');

/**
 * Builds the native application menu for QuantumIDE
 */
function createApplicationMenu(mainWindow, callbacks = {}) {
  const isMac = process.platform === 'darwin';

  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),
    {
      label: '&File',
      submenu: [
        {
          label: '&New File',
          accelerator: 'CmdOrCtrl+N',
          click: () => mainWindow?.webContents.send('menu:action', 'new-file')
        },
        {
          label: '&Open File...',
          accelerator: 'CmdOrCtrl+O',
          click: () => mainWindow?.webContents.send('menu:action', 'open-file')
        },
        {
          label: '&Save',
          accelerator: 'CmdOrCtrl+S',
          click: () => mainWindow?.webContents.send('menu:action', 'save-file')
        },
        { type: 'separator' },
        {
          label: 'Open Workspace Folder',
          click: () => callbacks.onOpenDataFolder?.()
        },
        {
          label: 'View Application Logs',
          click: () => callbacks.onOpenLogsFolder?.()
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    {
      label: '&Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: '&View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: '&Run',
      submenu: [
        {
          label: '&Run Code',
          accelerator: 'F5',
          click: () => mainWindow?.webContents.send('menu:action', 'run-code')
        },
        {
          label: 'Run with Terminal Focus',
          accelerator: 'CmdOrCtrl+Enter',
          click: () => mainWindow?.webContents.send('menu:action', 'run-code')
        },
        { type: 'separator' },
        {
          label: 'Toggle Test Cases',
          accelerator: 'F10',
          click: () => mainWindow?.webContents.send('menu:action', 'toggle-test-cases')
        },
        {
          label: 'Run All Test Cases',
          click: () => mainWindow?.webContents.send('menu:action', 'run-test-cases')
        },
        {
          label: 'Import Test Cases from Markdown…',
          accelerator: 'Alt+I',
          click: () => mainWindow?.webContents.send('menu:action', 'import-test-cases')
        },
        { type: 'separator' },
        {
          label: 'Restart Backend Service',
          click: () => callbacks.onRestartBackend?.()
        }
      ]
    },
    {
      label: '&Help',
      submenu: [
        {
          label: 'Keyboard Shortcuts',
          accelerator: 'CmdOrCtrl+/',
          click: () => mainWindow?.webContents.send('menu:action', 'show-shortcuts')
        },
        {
          label: 'Documentation & Quickstart',
          click: () => shell.openExternal('https://github.com/ravindran-dev/quantum#readme')
        },
        { type: 'separator' },
        {
          label: 'About QuantumIDE',
          click: () => mainWindow?.webContents.send('menu:action', 'show-about')
        }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
  return menu;
}

module.exports = { createApplicationMenu };

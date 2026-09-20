const { contextBridge, ipcRenderer } = require('electron');

/**
 * QuantumIDE Preload Script
 * 
 * Secure bridge exposing only explicitly whitelisted desktop functionality
 * to the renderer process with context isolation enabled.
 */

// Retrieve backend URL injected via command-line switch or query params or IPC
let initialBackendUrl = 'http://127.0.0.1:5000';
try {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.has('backendUrl')) {
    initialBackendUrl = urlParams.get('backendUrl');
  }
} catch (_) {}

contextBridge.exposeInMainWorld('quantumNative', {
  isDesktop: true,
  platform: process.platform,
  backendUrl: initialBackendUrl,

  // Native File Dialogs
  showOpenDialog: (options) => ipcRenderer.invoke('dialog:openFile', options),
  showSaveDialog: (options) => ipcRenderer.invoke('dialog:saveFile', options),

  // External Links & System Utilities
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  openLogsFolder: () => ipcRenderer.invoke('app:openLogsFolder'),
  openDataFolder: () => ipcRenderer.invoke('app:openDataFolder'),
  getAppVersion: () => ipcRenderer.invoke('app:getVersion'),

  // Backend Process Lifecycle Control
  restartBackend: () => ipcRenderer.invoke('backend:restart'),

  // Menu / Shortcut Action Listener
  onMenuAction: (callback) => {
    const handler = (event, action, payload) => callback(action, payload);
    ipcRenderer.on('menu:action', handler);
    return () => ipcRenderer.removeListener('menu:action', handler);
  }
});

/**
 * QuantumIDE Centralized Backend API Configuration
 * 
 * Dynamically resolves the active backend API URL across:
 * 1. Electron Desktop Native Bridge (window.quantumNative.backendUrl)
 * 2. Window Globals (window.QUANTUM_BACKEND_URL)
 * 3. Vite Environment (VITE_BACKEND_URL)
 * 4. Localhost Fallback (http://localhost:5000)
 */

export function getBackendUrl() {
  if (typeof window !== 'undefined') {
    if (window.quantumNative && window.quantumNative.backendUrl) {
      return window.quantumNative.backendUrl;
    }
    if (window.QUANTUM_BACKEND_URL) {
      return window.QUANTUM_BACKEND_URL;
    }
  }

  return (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_BACKEND_URL) 
    ? import.meta.env.VITE_BACKEND_URL 
    : 'http://localhost:5000';
}

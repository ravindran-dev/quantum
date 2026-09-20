import React from 'react';

export default function StatusBar({
  isRunning = false,
  activeFileName = '',
  syncStatus = 'SYNCED',
  cursorPos = { line: 1, col: 1 },
  tabSpaces = 4,
  language = 'cpp',
  onLanguageClick,
  aiStatus = 'idle',
  isAiLoading = false,
  errorCount = 0,
  warningCount = 0,
  onOpenShortcuts,
  onOpenSettings
}) {
  const displayLanguage = {
    cpp: 'C++ 17',
    python: 'Python 3',
    java: 'Java 17',
    javascript: 'JavaScript (Node)'
  }[language] || language.toUpperCase();

  return (
    <footer className="ide-status-bar" role="status" aria-label="Status Bar">
      {/* Left items: System state, current file, sync & problem status */}
      <div className="status-bar-left">
        <div className={`status-item status-ready-badge ${isRunning ? 'running' : 'ready'}`}>
          {isRunning ? (
            <>
              <span className="status-spinner" />
              <span>Compiling...</span>
            </>
          ) : (
            <>
              <span className="status-indicator-dot" />
              <span>Quantum Ready</span>
            </>
          )}
        </div>

        {activeFileName && (
          <div className="status-item status-file-item" title={`Current file: ${activeFileName}`}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            <span className="status-file-name">{activeFileName}</span>
          </div>
        )}

        {/* Sync state badge */}
        <div className={`status-item status-sync-item sync-${(syncStatus || 'synced').toLowerCase()}`} title={`Cloud Sync: ${syncStatus}`}>
          {syncStatus === 'SYNCING' ? (
            <span className="sync-spin-sm">↻</span>
          ) : syncStatus === 'CONFLICT' ? (
            <span style={{ color: '#f59e0b' }}>⚠</span>
          ) : syncStatus === 'OFFLINE' ? (
            <span className="sync-dot-sm offline" />
          ) : (
            <span className="sync-dot-sm online" />
          )}
          <span>{syncStatus === 'SYNCING' ? 'Syncing...' : syncStatus === 'CONFLICT' ? 'Conflict' : syncStatus === 'OFFLINE' ? 'Offline' : 'Cloud Synced'}</span>
        </div>

        {/* Diagnostics / Problem Indicators */}
        <div className="status-item status-problems" title="Compiler & Diagnostics Errors / Warnings">
          <span className="problem-pill errors">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <circle cx="12" cy="12" r="10"/>
              <line x1="15" y1="9" x2="9" y2="15"/>
              <line x1="9" y1="9" x2="15" y2="15"/>
            </svg>
            <span>{errorCount}</span>
          </span>
          <span className="problem-pill warnings">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>
              <line x1="12" y1="9" x2="12" y2="13"/>
              <line x1="12" y1="17" x2="12.01" y2="17"/>
            </svg>
            <span>{warningCount}</span>
          </span>
        </div>
      </div>

      {/* Right items: Cursor position, encoding, language, AI status */}
      <div className="status-bar-right">
        {/* Cursor Position */}
        <div className="status-item" title="Current Cursor Line and Column">
          Ln {cursorPos.line}, Col {cursorPos.col}
        </div>

        {/* Tab Indentation */}
        <div className="status-item" title="Indentation Setting">
          Spaces: {tabSpaces}
        </div>

        {/* File Encoding */}
        <div className="status-item" title="Encoding">
          UTF-8
        </div>

        {/* Language selector button */}
        <button 
          type="button"
          className="status-item status-btn status-language-btn" 
          onClick={onLanguageClick}
          title="Select Language Mode"
        >
          {displayLanguage}
        </button>

        {/* AI Assistant Status */}
        <div className="status-item status-ai-item" title="Quantum AI Debugger Status">
          {isAiLoading ? (
            <>
              <span className="status-spinner ai-spinner" />
              <span>AI Analyzing...</span>
            </>
          ) : (
            <>
              <span className="ai-gemini-sparkle">✦</span>
              <span>Gemini AI</span>
            </>
          )}
        </div>

        {/* Shortcuts / Info button */}
        <button 
          type="button"
          className="status-item status-btn" 
          onClick={onOpenShortcuts}
          title="Keyboard Shortcuts (Ctrl+/)"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10"/>
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/>
            <line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
        </button>
      </div>
    </footer>
  );
}

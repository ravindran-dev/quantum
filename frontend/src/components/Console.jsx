import React, { useState } from 'react';
import Editor from '@monaco-editor/react';

export default function Console({ 
  activeTab, 
  setActiveTab, 
  input, 
  setInput, 
  output, 
  error, 
  isRunning,
  clearConsole,
  clearInput,
  clearOutput,
  clearErrors,
  executionStats,
  consoleSize,
  setConsoleSize
}) {
  const [copiedStates, setCopiedStates] = useState({ input: false, output: false, errors: false });

  const handleCopy = (text, type) => {
    if (text === undefined || text === null) return;
    navigator.clipboard.writeText(text.toString()).catch(() => {});
    setCopiedStates(prev => ({ ...prev, [type]: true }));
    setTimeout(() => setCopiedStates(prev => ({ ...prev, [type]: false })), 2000);
  };

  const toggleConsoleExpand = () => {
    if (consoleSize === 'collapsed') {
      setConsoleSize('normal');
    } else if (consoleSize === 'normal') {
      setConsoleSize('expanded');
    } else {
      setConsoleSize('normal');
    }
  };

  const commonEditorOptions = {
    fontFamily: "'JetBrains Mono', 'Consolas', monospace",
    fontSize: 13,
    lineHeight: 20,
    scrollBeyondLastLine: false,
    minimap: { enabled: false },
    lineNumbers: 'on',
    lineNumbersMinChars: 3,
    glyphMargin: false,
    folding: false,
    renderLineHighlight: 'none',
    scrollbar: {
      verticalScrollbarSize: 8,
      horizontalScrollbarSize: 8,
    },
    padding: { top: 10 },
    wordWrap: 'on',
    contextmenu: false,
  };

  return (
    <div className={`console-card size-${consoleSize}`}>
      {/* Console Tab Header */}
      <div className="console-header">
        <div className="console-tabs-group">
          {/* Input Tab */}
          <button 
            className={`console-tab-item ${activeTab === 'input' ? 'active' : ''}`}
            onClick={() => setActiveTab('input')}
            title="Standard Input"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            <span>Input</span>
          </button>

          {/* Output Tab */}
          <button 
            className={`console-tab-item ${activeTab === 'output' ? 'active' : ''}`}
            onClick={() => setActiveTab('output')}
            title="Standard Output"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
            <span>Output</span>
          </button>

          {/* Errors Tab */}
          <button 
            className={`console-tab-item ${activeTab === 'errors' ? 'active' : ''}`}
            onClick={() => setActiveTab('errors')}
            title="Compilation & Runtime Errors"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect width="18" height="18" x="3" y="3" rx="2"/>
              <path d="m9 9 6 6"/>
              <path d="m15 9-6 6"/>
            </svg>
            <span>Errors</span>
            {error && <span className="error-dot" title="Errors present" />}
          </button>
        </div>

        {/* Console Action Controls */}
        <div className="console-header-actions">
          {/* Clear All Button */}
          <button 
            className="console-clear-btn" 
            onClick={clearConsole}
            title="Clear STDIN, STDOUT and Errors"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6"/>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
            </svg>
            <span>Clear All</span>
          </button>

          {/* Expand / Collapse Console Button */}
          <button 
            className="console-icon-btn"
            onClick={toggleConsoleExpand}
            title={consoleSize === 'collapsed' ? 'Restore Console' : consoleSize === 'expanded' ? 'Normalize Console' : 'Expand Console'}
          >
            {consoleSize === 'collapsed' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="18 15 12 9 6 15"/></svg>
            ) : consoleSize === 'expanded' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"/></svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/></svg>
            )}
          </button>
        </div>
      </div>

      {/* Split Console Panes (Hidden when collapsed) */}
      {consoleSize !== 'collapsed' && (
        <div className="console-panes-split">
          {/* Left Pane: STDIN (Input) */}
          <div className="console-pane-column">
            <div className="console-pane-title-row">
              <span className="console-pane-title">STDIN (Input)</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button 
                  className="console-text-action-btn copy-btn" 
                  onClick={() => handleCopy(input, 'input')} 
                  title="Copy input"
                >
                  {copiedStates.input ? (
                    <span className="copied-text" style={{display: 'flex', alignItems: 'center', gap: '4px'}}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="20 6 9 17 4 12"/></svg> Copied</span>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                  )}
                </button>
                {input && (
                  <button className="console-text-action-btn" onClick={clearInput} title="Clear stdin">
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="console-box-container">
              <Editor
                height="100%"
                language="plaintext"
                value={input}
                onChange={(val) => setInput(val || '')}
                theme="quantum-light"
                options={{
                  ...commonEditorOptions,
                  readOnly: false,
                }}
              />
            </div>
          </div>

          {/* Right Pane: STDOUT (Output) or STDERR (Errors) */}
          <div className="console-pane-column">
            <div className="console-pane-title-row">
              <span className="console-pane-title">
                {activeTab === 'errors' ? 'STDERR (Errors)' : 'STDOUT (Output)'}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {executionStats && (
                  <span className="execution-stat-badge">
                    {executionStats}
                  </span>
                )}
                <button 
                  className="console-text-action-btn copy-btn" 
                  onClick={() => handleCopy(activeTab === 'errors' ? error : output, activeTab === 'errors' ? 'errors' : 'output')} 
                  title={activeTab === 'errors' ? "Copy errors" : "Copy output"}
                >
                  {(activeTab === 'errors' ? copiedStates.errors : copiedStates.output) ? (
                    <span className="copied-text" style={{display: 'flex', alignItems: 'center', gap: '4px'}}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="20 6 9 17 4 12"/></svg> Copied</span>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                  )}
                </button>
                {activeTab === 'errors' && error && (
                  <button className="console-text-action-btn" onClick={clearErrors} title="Clear errors">
                    Clear
                  </button>
                )}
                {activeTab !== 'errors' && output && (
                  <button className="console-text-action-btn" onClick={clearOutput} title="Clear stdout">
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className={`console-box-container ${activeTab === 'errors' && error ? 'error-mode' : ''}`}>
              {isRunning ? (
                <div className="console-output-content" style={{padding: '10px 14px'}}>
                  <span className="output-status-running">Running program...</span>
                </div>
              ) : (
                <Editor
                  height="100%"
                  language="plaintext"
                  value={activeTab === 'errors' ? (error || 'No errors encountered.') : (output || 'Ready for execution.')}
                  theme="quantum-light"
                  options={{
                    ...commonEditorOptions,
                    readOnly: true,
                    domReadOnly: true,
                  }}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

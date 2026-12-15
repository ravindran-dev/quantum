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
  setConsoleSize,
  consoleHeight,
  theme = 'light',
  onOpenAiDebug,
  testCasesPanel = null,
  testCaseState = null
}) {
  const [copiedStates, setCopiedStates] = useState({ input: false, output: false, errors: false });

  const handleCopy = (text, type) => {
    if (text === undefined || text === null) return;
    navigator.clipboard.writeText(text.toString()).catch(() => {});
    setCopiedStates(prev => ({ ...prev, [type]: true }));
    setTimeout(() => setCopiedStates(prev => ({ ...prev, [type]: false })), 1500);
  };

  const handleMinimize = (e) => {
    e.stopPropagation();
    setConsoleSize(prev => prev === 'collapsed' ? 'normal' : 'collapsed');
  };

  const handleMaximize = (e) => {
    e.stopPropagation();
    setConsoleSize(prev => prev === 'expanded' ? 'normal' : 'expanded');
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
    automaticLayout: true,
  };

  return (
    <div 
      className={`console-card size-${consoleSize}`}
      style={consoleSize === 'normal' ? { height: `${consoleHeight}px` } : {}}
    >
      {/* Console Tab Header */}
      <div className="console-header">
        <div className="console-tabs-group">
          {/* Console Tab */}
          <button 
            className={`console-tab-item ${activeTab === 'input' || activeTab === 'console' ? 'active' : ''}`}
            onClick={() => setActiveTab('console')}
            title="Console (Input & Output)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            <span>Console</span>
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

          {/* Test Cases Tab (ported from the TUI F10 panel) */}
          {testCasesPanel && (
            <button
              className={`console-tab-item ${activeTab === 'tests' ? 'active' : ''}`}
              onClick={() => setActiveTab('tests')}
              title="Test Cases (F10)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 11l3 3L22 4"/>
                <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
              </svg>
              <span>Test Cases</span>
              {testCaseState?.count > 0 && <span className="tc-tab-count">{testCaseState.count}</span>}
              {testCaseState?.running && <span className="tc-tab-running" title="Running test cases" />}
            </button>
          )}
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

          {/* Minimize Console Button */}
          <button 
            className="console-icon-btn"
            onClick={handleMinimize}
            title={consoleSize === 'collapsed' ? 'Restore Console' : 'Minimize Console (Full Code View)'}
          >
            {consoleSize === 'collapsed' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="18 15 12 9 6 15"/></svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>
            )}
          </button>

          {/* Maximize / Restore Console Button */}
          <button 
            className="console-icon-btn"
            onClick={handleMaximize}
            title={consoleSize === 'expanded' ? 'Restore Console Height' : 'Maximize Console'}
          >
            {consoleSize === 'expanded' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
            )}
          </button>
        </div>
      </div>

      {/* Kept mounted so a running suite survives tab switches */}
      {testCasesPanel && (
        <div className="tc-host" style={consoleSize !== 'collapsed' && activeTab === 'tests' ? undefined : { display: 'none' }}>
          {testCasesPanel}
        </div>
      )}

      {/* Split Console Panes (Hidden when collapsed) */}
      {consoleSize !== 'collapsed' && activeTab !== 'tests' && (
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
                theme={theme === 'dark' ? 'quantum-dark' : 'quantum-light'}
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

            {activeTab === 'errors' && error && onOpenAiDebug && (
              <div className="console-ai-hint-bar">
                <div className="console-ai-hint-text">
                  <span className="ai-hint-sparkle">✦</span>
                  <span>Execution error detected. Let AI diagnose the root cause and provide a fix.</span>
                </div>
                <button 
                  className="console-ai-hint-btn" 
                  onClick={() => onOpenAiDebug('debug')}
                  title="Open Quantum AI to diagnose this error"
                >
                  Explain Error
                </button>
              </div>
            )}

            {activeTab === 'errors' && error && output && (
              <div className="console-diagnostic-note">
                The program also wrote to STDOUT before it failed.{' '}
                <button className="console-text-action-btn" onClick={() => setActiveTab('console')}>Show output</button>
              </div>
            )}

            <div className={`console-box-container ${activeTab === 'errors' && error ? 'error-mode' : ''}`}>
              {isRunning ? (
                <div className="console-output-content" style={{padding: '10px 14px'}}>
                  <span className="output-status-running">Running program...</span>
                </div>
              ) : (
                <Editor
                  height="100%"
                  language="plaintext"
                  value={activeTab === 'errors' ? (error || 'No errors encountered.') : (output !== undefined && output !== null && output !== '' ? output : 'Ready for execution.')}
                  theme={theme === 'dark' ? 'quantum-dark' : 'quantum-light'}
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

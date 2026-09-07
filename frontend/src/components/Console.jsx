import React, { useMemo } from 'react';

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
  // Compute line numbers for input
  const inputLineCount = useMemo(() => {
    if (!input) return 1;
    return Math.max(1, input.split('\n').length);
  }, [input]);

  // Compute line numbers for output / error
  const displayedRightContent = activeTab === 'errors' ? error : (output || 'Ready for execution.');
  const outputLineCount = useMemo(() => {
    if (!displayedRightContent) return 1;
    return Math.max(1, displayedRightContent.split('\n').length);
  }, [displayedRightContent]);

  const toggleConsoleExpand = () => {
    if (consoleSize === 'collapsed') {
      setConsoleSize('normal');
    } else if (consoleSize === 'normal') {
      setConsoleSize('expanded');
    } else {
      setConsoleSize('normal');
    }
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
              {input && (
                <button className="console-text-action-btn" onClick={clearInput} title="Clear stdin">
                  Clear
                </button>
              )}
            </div>

            <div className="console-box-container">
              {/* Gutter with line numbers */}
              <div className="console-gutter">
                {Array.from({ length: inputLineCount }, (_, i) => (
                  <div key={i} className="gutter-line">{i + 1}</div>
                ))}
              </div>
              
              {/* Input Textarea */}
              <textarea 
                className="console-textarea"
                placeholder="Enter input here (optional)..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                spellCheck="false"
              />

              {/* Resize grip decorative lines */}
              <div className="textarea-resize-grip" />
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
              {/* Gutter with line numbers */}
              <div className="console-gutter">
                {Array.from({ length: outputLineCount }, (_, i) => (
                  <div key={i} className="gutter-line">{i + 1}</div>
                ))}
              </div>

              {/* Output Display */}
              <div className="console-output-content">
                {isRunning ? (
                  <span className="output-status-running">Running program...</span>
                ) : activeTab === 'errors' ? (
                  error ? (
                    <div className="error-container">
                      <div className="error-badge-header">
                        {error.includes('Compilation Error') ? 'COMPILATION ERROR' : 'RUNTIME ERROR'}
                      </div>
                      <pre className="output-error-text">{error}</pre>
                    </div>
                  ) : (
                    <span className="output-placeholder-text">No errors encountered.</span>
                  )
                ) : output ? (
                  <pre className="output-success-text">{output}</pre>
                ) : (
                  <span className="output-placeholder-text">Ready for execution.</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

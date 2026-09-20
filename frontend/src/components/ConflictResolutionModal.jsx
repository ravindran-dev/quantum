import React, { useState, useMemo } from 'react';
import './ConflictResolutionModal.css';

/**
 * Compute line-by-line diff between two strings
 */
function computeDiff(textA = '', textB = '') {
  const linesA = textA.split(/\r?\n/);
  const linesB = textB.split(/\r?\n/);
  
  const diffA = [];
  const diffB = [];
  
  const maxLines = Math.max(linesA.length, linesB.length);
  for (let i = 0; i < maxLines; i++) {
    const lineA = linesA[i];
    const lineB = linesB[i];

    if (lineA === undefined) {
      diffB.push({ type: 'added', text: lineB, lineNum: i + 1 });
    } else if (lineB === undefined) {
      diffA.push({ type: 'removed', text: lineA, lineNum: i + 1 });
    } else if (lineA === lineB) {
      diffA.push({ type: 'same', text: lineA, lineNum: i + 1 });
      diffB.push({ type: 'same', text: lineB, lineNum: i + 1 });
    } else {
      diffA.push({ type: 'modified-local', text: lineA, lineNum: i + 1 });
      diffB.push({ type: 'modified-cloud', text: lineB, lineNum: i + 1 });
    }
  }

  return { diffA, diffB };
}

export default function ConflictResolutionModal({
  isOpen,
  fileName,
  baseContent = '',
  baseRevision = 1,
  localContent = '',
  cloudContent = '',
  localRevision = 1,
  cloudRevision = 1,
  onResolve,
  onCancel
}) {
  if (!isOpen) return null;

  const nextCanonicalRev = Math.max(Number(localRevision) || 1, Number(cloudRevision) || 1) + 1;
  const [activeMode, setActiveMode] = useState('diff'); // 'diff' | 'merge'
  const [selectedChoice, setSelectedChoice] = useState('local'); // 'local' | 'cloud' | 'custom'
  const [customMergedCode, setCustomMergedCode] = useState(localContent);

  const { diffA, diffB } = useMemo(() => {
    return computeDiff(localContent, cloudContent);
  }, [localContent, cloudContent]);

  const baseLines = useMemo(() => {
    return (baseContent || '').split(/\r?\n/);
  }, [baseContent]);

  const handleApply = () => {
    let finalCode = localContent;
    if (selectedChoice === 'cloud') {
      finalCode = cloudContent;
    } else if (selectedChoice === 'custom' || activeMode === 'merge') {
      finalCode = customMergedCode;
    }
    onResolve(finalCode, selectedChoice);
  };

  return (
    <div className="conflict-modal-overlay" onClick={onCancel}>
      <div className="conflict-modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        
        {/* Header */}
        <header className="conflict-modal-header">
          <div className="conflict-header-title-wrap">
            <div className="conflict-warning-badge">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                <line x1="12" y1="9" x2="12" y2="13"/>
                <line x1="12" y1="17" x2="12.01" y2="17"/>
              </svg>
            </div>
            <div>
              <h2 className="conflict-modal-title">File Conflict Detected</h2>
              <div className="conflict-file-subtitle">
                <span>Target File:</span>
                <span className="conflict-file-pill">{fileName}</span>
                <span className="conflict-canonical-pill">Next Canonical: R{nextCanonicalRev}</span>
              </div>
            </div>
          </div>

          <button className="conflict-close-btn" onClick={onCancel} title="Close without saving">
            ✕
          </button>
        </header>

        {/* Mode Toggle Switch */}
        <div className="conflict-tabs-bar">
          <button 
            className={`conflict-tab-btn ${activeMode === 'diff' ? 'active' : ''}`}
            onClick={() => setActiveMode('diff')}
          >
            3-Way Diff View (Base / Local / Cloud)
          </button>
          <button 
            className={`conflict-tab-btn ${activeMode === 'merge' ? 'active' : ''}`}
            onClick={() => {
              setActiveMode('merge');
              if (selectedChoice === 'cloud') setCustomMergedCode(cloudContent);
              else if (selectedChoice === 'local') setCustomMergedCode(localContent);
            }}
          >
            Interactive Merge / Edit Pane
          </button>
        </div>

        {/* Content Body */}
        <div className="conflict-modal-body">
          {activeMode === 'diff' ? (
            <div className="conflict-diff-split-grid three-way">
              
              {/* BASE PANEL */}
              <div className="conflict-version-pane base-pane">
                <div className="version-pane-header base">
                  <div className="version-title-tag">
                    <span className="version-tag-badge base-badge">COMMON BASE</span>
                    <span className="version-rev-label">Revision {baseRevision || 1}</span>
                  </div>
                  <span className="base-info-label">Last Synchronized</span>
                </div>

                <div className="diff-code-scroll">
                  {baseLines.map((line, idx) => (
                    <div key={`base-${idx}`} className="diff-line same">
                      <span className="diff-line-num">{idx + 1}</span>
                      <span className="diff-line-sign">&nbsp;</span>
                      <pre className="diff-line-content">{line}</pre>
                    </div>
                  ))}
                </div>
              </div>

              {/* LOCAL PANEL */}
              <div className={`conflict-version-pane ${selectedChoice === 'local' ? 'selected' : ''}`}>
                <div className="version-pane-header local">
                  <div className="version-title-tag">
                    <span className="version-tag-badge">LOCAL</span>
                    <span className="version-rev-label">Revision {localRevision}</span>
                  </div>
                  <button 
                    type="button"
                    className={`btn-pane-select ${selectedChoice === 'local' ? 'active' : ''}`}
                    onClick={() => setSelectedChoice('local')}
                  >
                    {selectedChoice === 'local' ? '✓ Selected to Keep' : 'Keep Local'}
                  </button>
                </div>

                <div className="diff-code-scroll">
                  {diffA.map((line, idx) => (
                    <div key={`loc-${idx}`} className={`diff-line ${line.type}`}>
                      <span className="diff-line-num">{line.lineNum}</span>
                      <span className="diff-line-sign">
                        {line.type === 'modified-local' ? '•' : line.type === 'removed' ? '-' : ' '}
                      </span>
                      <pre className="diff-line-content">{line.text}</pre>
                    </div>
                  ))}
                </div>
              </div>

              {/* CLOUD PANEL */}
              <div className={`conflict-version-pane ${selectedChoice === 'cloud' ? 'selected' : ''}`}>
                <div className="version-pane-header cloud">
                  <div className="version-title-tag">
                    <span className="version-tag-badge">CLOUD</span>
                    <span className="version-rev-label">Revision {cloudRevision}</span>
                  </div>
                  <button 
                    type="button"
                    className={`btn-pane-select ${selectedChoice === 'cloud' ? 'active' : ''}`}
                    onClick={() => setSelectedChoice('cloud')}
                  >
                    {selectedChoice === 'cloud' ? '✓ Selected to Keep' : 'Keep Cloud'}
                  </button>
                </div>

                <div className="diff-code-scroll">
                  {diffB.map((line, idx) => (
                    <div key={`cld-${idx}`} className={`diff-line ${line.type}`}>
                      <span className="diff-line-num">{line.lineNum}</span>
                      <span className="diff-line-sign">
                        {line.type === 'modified-cloud' ? '•' : line.type === 'added' ? '+' : ' '}
                      </span>
                      <pre className="diff-line-content">{line.text}</pre>
                    </div>
                  ))}
                </div>
              </div>

            </div>
          ) : (
            /* Interactive Merge / Edit Mode */
            <div className="conflict-merge-editor-pane">
              <div className="merge-editor-banner">
                <span>Manually edit or merge below. This content will become <strong>Canonical Revision {nextCanonicalRev}</strong> for both Local & Cloud.</span>
                <div className="merge-quick-presets">
                  <button 
                    type="button" 
                    className="btn-merge-preset"
                    onClick={() => setCustomMergedCode(localContent)}
                  >
                    Load Local R{localRevision}
                  </button>
                  <button 
                    type="button" 
                    className="btn-merge-preset"
                    onClick={() => setCustomMergedCode(cloudContent)}
                  >
                    Load Cloud R{cloudRevision}
                  </button>
                  {baseContent && (
                    <button 
                      type="button" 
                      className="btn-merge-preset"
                      onClick={() => setCustomMergedCode(baseContent)}
                    >
                      Load Base R{baseRevision || 1}
                    </button>
                  )}
                </div>
              </div>
              <textarea 
                className="conflict-merge-textarea"
                value={customMergedCode}
                onChange={(e) => {
                  setCustomMergedCode(e.target.value);
                  setSelectedChoice('custom');
                }}
                spellCheck="false"
              />
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <footer className="conflict-modal-footer">
          <div className="conflict-resolution-prompt">
            <span className="prompt-label">Resolution choice:</span>
            <div className="choice-btn-group">
              <button 
                type="button" 
                className={`choice-pill-btn ${selectedChoice === 'local' && activeMode === 'diff' ? 'active' : ''}`}
                onClick={() => {
                  setSelectedChoice('local');
                  setActiveMode('diff');
                }}
              >
                Keep Local (R{localRevision})
              </button>
              <button 
                type="button" 
                className={`choice-pill-btn ${selectedChoice === 'cloud' && activeMode === 'diff' ? 'active' : ''}`}
                onClick={() => {
                  setSelectedChoice('cloud');
                  setActiveMode('diff');
                }}
              >
                Keep Cloud (R{cloudRevision})
              </button>
              <button 
                type="button" 
                className={`choice-pill-btn ${activeMode === 'merge' ? 'active' : ''}`}
                onClick={() => {
                  setActiveMode('merge');
                  setSelectedChoice('custom');
                }}
              >
                Merge / Edit
              </button>
            </div>
          </div>

          <div className="conflict-footer-commit-wrap">
            <button type="button" className="btn-conflict-cancel" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="btn-conflict-commit" onClick={handleApply}>
              Save as Canonical R{nextCanonicalRev} →
            </button>
          </div>
        </footer>

      </div>
    </div>
  );
}

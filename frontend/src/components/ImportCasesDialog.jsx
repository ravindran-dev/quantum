import React, { useMemo, useRef, useState } from 'react';
import { parseCases, isMarkdownFile, byteLength, DOCUMENT_LIMIT } from '../utils/caseImport';
import { appendCases } from '../utils/testCases';

// Import test cases from Markdown, ported from the TUI's case import (tui/src/case_import.rs, Alt+I).
// The source can be a Markdown file in the workspace, an uploaded .md file, or pasted text.
// Parsed cases are previewed (1 shows inputs, 2 shows expected outputs) and appended to the
// active program's test cases.

export default function ImportCasesDialog({ uid, targetFile, targetRunnable, projectFiles = [], onClose, onImported }) {
  const markdownFiles = useMemo(
    () => projectFiles.filter((file) => isMarkdownFile(file.name)).sort((a, b) => a.name.localeCompare(b.name)),
    [projectFiles]
  );
  const [source, setSource] = useState(markdownFiles.length ? 'workspace' : 'paste');
  const [workspaceFile, setWorkspaceFile] = useState(markdownFiles[0]?.name || '');
  const [uploaded, setUploaded] = useState(null);
  const [pasted, setPasted] = useState('');
  const [view, setView] = useState('input');
  const [importError, setImportError] = useState('');
  const fileInputRef = useRef(null);

  const documentText =
    source === 'workspace'
      ? markdownFiles.find((file) => file.name === workspaceFile)?.content || ''
      : source === 'upload'
        ? uploaded?.text || ''
        : pasted;

  const parsed = useMemo(() => {
    if (!documentText.trim()) return null;
    return parseCases(documentText);
  }, [documentText]);

  const handleUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!isMarkdownFile(file.name)) {
      setImportError('Choose a .md or .markdown file');
      return;
    }
    if (file.size > DOCUMENT_LIMIT) {
      setImportError('That Markdown file is too large to import');
      return;
    }
    const text = await file.text();
    setUploaded({ name: file.name, text });
    setImportError('');
  };

  const handleImport = () => {
    if (!targetRunnable) {
      setImportError('Open a C++, Python, Java or JavaScript file to import cases into');
      return;
    }
    if (!parsed?.cases?.length) return;
    try {
      const count = appendCases(uid, targetFile, parsed.cases);
      onImported?.(typeof count === 'number' ? count : parsed.cases.length);
      onClose();
    } catch (error) {
      setImportError(error.message);
    }
  };

  const handleKeyDown = (event) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (event.key === '1') setView('input');
    else if (event.key === '2') setView('expected');
    else if (event.key === 'Enter' && parsed?.cases?.length) handleImport();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card modal-lg import-cases-modal" onClick={(event) => event.stopPropagation()} onKeyDown={handleKeyDown} tabIndex={-1}>
        <div className="modal-header">
          <h3>Import Test Cases from Markdown</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        {importError && <div className="modal-error-banner">{importError}</div>}

        <div className="modal-body">
          <div className="import-target">
            Into <strong>{targetFile || 'no file open'}</strong>
            {!targetRunnable && <span className="tc-muted"> · open a C++, Python, Java or JavaScript file first</span>}
          </div>

          <div className="import-source-tabs">
            {[
              ['workspace', 'Workspace file'],
              ['upload', 'Upload'],
              ['paste', 'Paste']
            ].map(([id, label]) => (
              <button key={id} className={`tc-tab ${source === id ? 'active' : ''}`} onClick={() => { setSource(id); setImportError(''); }}>
                {label}
              </button>
            ))}
          </div>

          {source === 'workspace' && (
            markdownFiles.length ? (
              <select className="tc-input" value={workspaceFile} onChange={(event) => setWorkspaceFile(event.target.value)}>
                {markdownFiles.map((file) => <option key={file.name} value={file.name}>{file.name}</option>)}
              </select>
            ) : (
              <p className="tc-muted">There are no Markdown files in this workspace. Upload one or paste the text.</p>
            )
          )}

          {source === 'upload' && (
            <div className="import-upload">
              <input ref={fileInputRef} type="file" accept=".md,.markdown,text/markdown" onChange={handleUpload} hidden />
              <button className="btn-secondary" onClick={() => fileInputRef.current?.click()}>Choose Markdown file</button>
              <span className="tc-muted">{uploaded ? uploaded.name : 'No file chosen'}</span>
            </div>
          )}

          {source === 'paste' && (
            <textarea
              className="tc-textarea import-paste"
              placeholder={'## Test Case 1\nInput:\n```\n3\n1 2 3\n```\nExpected Output:\n```\n6\n```'}
              value={pasted}
              spellCheck={false}
              autoFocus
              onChange={(event) => setPasted(event.target.value)}
            />
          )}

          {parsed?.error && <div className="modal-error-banner">{parsed.error}</div>}

          {parsed?.cases?.length > 0 && (
            <div className="import-preview">
              <div className="import-preview-header">
                <span>
                  Found {parsed.cases.length} test case{parsed.cases.length === 1 ? '' : 's'}
                  {source !== 'paste' ? ` · ${byteLength(documentText).toLocaleString()} bytes` : ''}
                </span>
                <div className="tc-tabs">
                  <button className={`tc-tab ${view === 'input' ? 'active' : ''}`} onClick={() => setView('input')} title="Press 1">Input</button>
                  <button className={`tc-tab ${view === 'expected' ? 'active' : ''}`} onClick={() => setView('expected')} title="Press 2">Expected</button>
                </div>
              </div>
              <div className="import-preview-list">
                {parsed.cases.map((testCase, index) => (
                  <div className="import-preview-case" key={index}>
                    <div className="tc-pane-title">{testCase.name || `Case ${index + 1}`}</div>
                    <pre className="tc-pre">{(view === 'input' ? testCase.input : testCase.expected) || '(empty)'}</pre>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="run-btn" onClick={handleImport} disabled={!parsed?.cases?.length || !targetRunnable}>
            Import {parsed?.cases?.length ? parsed.cases.length : ''} case{parsed?.cases?.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}

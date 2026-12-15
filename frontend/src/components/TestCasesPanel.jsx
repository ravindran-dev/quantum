import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MAX_CASES,
  RUNNABLE_LANGUAGES,
  VERDICT_LABELS,
  loadCases,
  saveCases,
  moveCases,
  nextCaseId,
  validateCase,
  verdictFor,
  runSuite
} from '../utils/testCases';

// Test Cases panel, ported from the QuantumIDE TUI (F10 panel in tui/src/app_cases.rs and ui.rs).
// Keys while the panel has focus: n new, e edit, d duplicate, x remove, m move,
// a run all, r run selected, f rerun failures, 1-5 switch the detail pane, Esc back to the editor.

const DETAIL_TABS = [
  ['result', '1', 'Result'],
  ['input', '2', 'Input'],
  ['expected', '3', 'Expected'],
  ['actual', '4', 'Actual'],
  ['errors', '5', 'Errors']
];

function languageOf(fileName) {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.java')) return 'java';
  if (/\.(js|mjs|cjs)$/.test(lower)) return 'javascript';
  if (/\.(cpp|cc|cxx|c\+\+)$/.test(lower) || !lower.includes('.')) return 'cpp';
  return null;
}

export function isRunnableFile(fileName) {
  return RUNNABLE_LANGUAGES.includes(languageOf(fileName));
}

function verdictTone(verdict) {
  if (verdict === 'passed') return 'pass';
  if (verdict === 'stopped') return 'muted';
  return 'fail';
}

export default function TestCasesPanel({
  uid,
  sourceFile,
  getCode,
  backendUrl,
  projectFiles = [],
  onOpenFile,
  onRequestImport,
  onSuiteFinished,
  onFocusEditor,
  onStateChange,
  showToast,
  reloadToken = 0,
  runRequest = 0
}) {
  const [path, setPath] = useState(sourceFile || '');
  const [cases, setCases] = useState(() => (sourceFile ? loadCases(uid, sourceFile) : []));
  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [draftError, setDraftError] = useState('');
  const [results, setResults] = useState({});
  const [pending, setPending] = useState(() => new Set());
  const [failed, setFailed] = useState(() => new Set());
  const [status, setStatus] = useState('');
  const [summary, setSummary] = useState('');
  const [buildLog, setBuildLog] = useState('');
  const [buildError, setBuildError] = useState(false);
  const [detail, setDetail] = useState('result');
  const [move, setMove] = useState(null);
  const [running, setRunning] = useState(false);
  const abortRef = useRef(null);
  const rootRef = useRef(null);
  const nameRef = useRef(null);
  const sourceRef = useRef(sourceFile);
  sourceRef.current = sourceFile;

  const switchTo = useCallback((fileName) => {
    setPath(fileName || '');
    setCases(fileName ? loadCases(uid, fileName) : []);
    setSelectedId(null);
    setDraft(null);
    setResults({});
    setPending(new Set());
    setFailed(new Set());
    setStatus('');
    setSummary('');
    setBuildLog('');
    setBuildError(false);
    setDetail('result');
    setMove(null);
  }, [uid]);

  // The Source bar follows tab changes after any current run finishes.
  useEffect(() => {
    if (!running && sourceFile !== path) switchTo(sourceFile);
  }, [sourceFile, running]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reload after an import appends cases to the active program.
  useEffect(() => {
    if (reloadToken && path) setCases(loadCases(uid, path));
  }, [reloadToken, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => abortRef.current?.abort(), []);

  const selected = useMemo(
    () => cases.find((testCase) => testCase.id === selectedId) || cases[0] || null,
    [cases, selectedId]
  );
  const runnable = isRunnableFile(path);

  useEffect(() => {
    onStateChange?.({ count: cases.length, running, summary, failed: failed.size });
  }, [cases.length, running, summary, failed.size, onStateChange]);

  const persist = (next) => {
    try {
      saveCases(uid, path, next);
      setCases(next);
      return true;
    } catch (error) {
      showToast?.(error.message);
      return false;
    }
  };

  const startDraft = (testCase, isNew) => {
    if (running) return;
    setDraftError('');
    setMove(null);
    setDraft({ ...testCase, isNew });
    setTimeout(() => nameRef.current?.focus(), 0);
  };

  const newCase = () => {
    if (!path) return showToast?.('Open a source file first');
    if (cases.length >= MAX_CASES) return showToast?.(`A source file can have at most ${MAX_CASES} test cases`);
    const id = nextCaseId(cases);
    startDraft({ id, name: '', input: '', expected: '', exact: false }, true);
  };

  const editCase = () => selected && startDraft(selected, false);

  const duplicateCase = () => {
    if (!selected || running) return;
    if (cases.length >= MAX_CASES) return showToast?.(`A source file can have at most ${MAX_CASES} test cases`);
    const id = nextCaseId(cases);
    const copy = { ...selected, id, name: `${selected.name} copy` };
    const index = cases.findIndex((testCase) => testCase.id === selected.id);
    const next = [...cases.slice(0, index + 1), copy, ...cases.slice(index + 1)];
    if (persist(next)) setSelectedId(id);
  };

  const removeCase = () => {
    if (!selected || running) return;
    const next = cases.filter((testCase) => testCase.id !== selected.id);
    if (persist(next)) {
      setResults((prev) => {
        const copy = { ...prev };
        delete copy[selected.id];
        return copy;
      });
      setFailed((prev) => {
        const copy = new Set(prev);
        copy.delete(selected.id);
        return copy;
      });
      setSelectedId(next[0]?.id ?? null);
      showToast?.(`Removed ${selected.name}`);
    }
  };

  const saveDraft = () => {
    if (!draft) return;
    const testCase = {
      id: draft.id,
      name: draft.name.trim() || `Case ${draft.id}`,
      input: draft.input,
      expected: draft.expected,
      exact: !!draft.exact
    };
    const problem = validateCase(testCase);
    if (problem) return setDraftError(problem);
    const next = draft.isNew
      ? [...cases, testCase]
      : cases.map((existing) => (existing.id === testCase.id ? testCase : existing));
    if (persist(next)) {
      setResults((prev) => {
        const copy = { ...prev };
        delete copy[testCase.id];
        return copy;
      });
      setSelectedId(testCase.id);
      setDraft(null);
      rootRef.current?.focus();
    }
  };

  const destinations = useMemo(
    () => projectFiles.map((file) => file.name).filter((name) => name !== path && isRunnableFile(name)).sort(),
    [projectFiles, path]
  );

  const startMove = () => {
    if (running || cases.length === 0) return showToast?.(cases.length === 0 ? 'There are no test cases to move' : 'Stop the run first');
    setDraft(null);
    setMove({ query: '', choice: destinations[0] || '', confirm: false });
  };

  const confirmMove = () => {
    if (!move?.choice) return;
    if (!move.confirm) return setMove({ ...move, confirm: true });
    try {
      const count = cases.length;
      moveCases(uid, path, move.choice);
      showToast?.(`Moved ${count} test case${count === 1 ? '' : 's'} to ${move.choice}`);
      setMove(null);
      const destination = projectFiles.find((file) => file.name === move.choice);
      if (destination) onOpenFile?.(destination);
      switchTo(move.choice);
    } catch (error) {
      showToast?.(error.message);
    }
  };

  const run = async (mode) => {
    if (running) return;
    if (draft) return showToast?.('Save or cancel the case you are editing first');
    if (!runnable) return showToast?.('Test cases run C++, Python, Java and JavaScript files');
    const subset =
      mode === 'all' ? cases : mode === 'selected' ? (selected ? [selected] : []) : cases.filter((testCase) => failed.has(testCase.id));
    if (subset.length === 0) return showToast?.(mode === 'failed' ? 'No failed cases to rerun' : 'Add a test case first');

    const byId = new Map(subset.map((testCase) => [testCase.id, testCase]));
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setMove(null);
    setPending(new Set(byId.keys()));
    setResults((prev) => {
      const copy = { ...prev };
      for (const id of byId.keys()) delete copy[id];
      return copy;
    });
    setBuildLog('');
    setBuildError(false);
    setDetail('result');
    setStatus('Preparing');
    setSummary('');

    const code = getCode();
    const language = languageOf(path);
    const runPath = path;
    let passed = 0;
    let finalStatus = 'Finished';
    const failedNow = new Set(failed);

    await runSuite({
      backendUrl,
      code,
      language,
      cases: subset,
      signal: controller.signal,
      onEvent: (event) => {
        if (event.type === 'compiling') setStatus('Compiling');
        else if (event.type === 'buildLog') setBuildLog(event.log || '');
        else if (event.type === 'running') setStatus('Running');
        else if (event.type === 'case') {
          const testCase = byId.get(event.id);
          if (!testCase) return;
          const outcome = { ...verdictFor(testCase, event.result), stdout: event.result.stdout, stderr: event.result.stderr, elapsedMs: event.result.elapsedMs };
          if (outcome.verdict === 'passed') {
            passed += 1;
            failedNow.delete(event.id);
          } else if (outcome.verdict !== 'stopped') {
            failedNow.add(event.id);
          }
          setResults((prev) => ({ ...prev, [event.id]: outcome }));
          setPending((prev) => {
            const copy = new Set(prev);
            copy.delete(event.id);
            return copy;
          });
        } else if (event.type === 'finished') {
          if (event.finish === 'stopped') finalStatus = 'Stopped';
          else if (event.finish === 'build_failed') {
            finalStatus = 'Build failed';
            setBuildLog((log) => (log && !log.endsWith('\n') ? `${log}\n` : log) + (event.error || ''));
            setBuildError(true);
            setDetail('errors');
          }
        }
      }
    });

    abortRef.current = null;
    setPending(new Set());
    setFailed(failedNow);
    setStatus(finalStatus);
    const text = finalStatus === 'Finished' ? `${passed}/${subset.length} passed` : finalStatus;
    setSummary(text);
    setRunning(false);
    onSuiteFinished?.({ fileName: runPath, code, summary: text, passed, total: subset.length, status: finalStatus });
    if (sourceRef.current !== runPath) switchTo(sourceRef.current);
  };

  const stop = () => abortRef.current?.abort();

  // Lets the app start a full run from a menu item or shortcut.
  useEffect(() => {
    if (runRequest) run('all');
  }, [runRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  const moveSelection = (delta) => {
    if (cases.length === 0) return;
    const index = Math.max(0, cases.findIndex((testCase) => testCase.id === selected?.id));
    const next = cases[Math.min(cases.length - 1, Math.max(0, index + delta))];
    setSelectedId(next.id);
  };

  const handleKeyDown = (event) => {
    const editing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName);
    if (draft) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        event.stopPropagation();
        saveDraft();
      } else if (event.altKey && event.key.toLowerCase() === 'm') {
        event.preventDefault();
        setDraft((prev) => ({ ...prev, exact: !prev.exact }));
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        setDraft(null);
        rootRef.current?.focus();
      }
      return;
    }
    if (editing || event.ctrlKey || event.metaKey || event.altKey) return;
    const actions = {
      n: newCase,
      e: editCase,
      d: duplicateCase,
      x: removeCase,
      m: startMove,
      a: () => run('all'),
      r: () => run('selected'),
      f: () => run('failed'),
      ArrowDown: () => moveSelection(1),
      ArrowUp: () => moveSelection(-1),
      j: () => moveSelection(1),
      k: () => moveSelection(-1),
      Escape: () => (move ? setMove(null) : onFocusEditor?.())
    };
    const tab = DETAIL_TABS.find(([, key]) => key === event.key);
    if (tab) {
      event.preventDefault();
      setDetail(tab[0]);
    } else if (actions[event.key]) {
      event.preventDefault();
      event.stopPropagation();
      actions[event.key]();
    }
  };

  const result = selected ? results[selected.id] : null;
  const isPending = selected && pending.has(selected.id);

  const detailText = () => {
    if (!selected) return '';
    switch (detail) {
      case 'input':
        return selected.input;
      case 'expected':
        return selected.expected;
      case 'actual':
        return result ? result.stdout : '';
      case 'errors':
        return [buildLog, result?.stderr].filter(Boolean).join(buildLog.endsWith('\n') ? '' : '\n') || 'No diagnostics.';
      default:
        return null;
    }
  };

  const renderResult = () => {
    if (buildError) {
      return (
        <div className="tc-result">
          <div className="tc-verdict fail">Build failed</div>
          <p className="tc-muted">Press 5 to view the compiler output.</p>
        </div>
      );
    }
    if (isPending) return <div className="tc-result"><div className="tc-verdict muted">{status || 'Running'}…</div></div>;
    if (!result) return <div className="tc-result"><p className="tc-muted">Not run yet. Press a to run all cases or r to run this one.</p></div>;
    return (
      <div className="tc-result">
        <div className={`tc-verdict ${verdictTone(result.verdict)}`}>
          {VERDICT_LABELS[result.verdict]}
          <span className="tc-elapsed">{result.elapsedMs} ms</span>
        </div>
        {result.detail && <p className="tc-detail">{result.detail}</p>}
        {result.mismatch && (
          <div className="tc-mismatch">
            <div>First difference on line {result.mismatch.line}</div>
            <div><span className="tc-label">Expected</span> <code>{result.mismatch.expected}</code></div>
            <div><span className="tc-label">Actual</span> <code>{result.mismatch.actual}</code></div>
          </div>
        )}
        {result.stderr && result.verdict !== 'passed' && <p className="tc-muted">Press 5 to view STDERR.</p>}
      </div>
    );
  };

  return (
    <div className="tc-panel" ref={rootRef} tabIndex={0} onKeyDown={handleKeyDown}>
      <div className="tc-toolbar">
        <div className="tc-source" title={path || 'No source file'}>
          <span className="tc-label">Source</span>
          <span className="tc-source-name">{path || 'Open a source file'}</span>
          {status && <span className={`tc-status ${status === 'Build failed' ? 'fail' : ''}`}>{running ? `${status}…` : summary || status}</span>}
        </div>
        <div className="tc-actions">
          {running ? (
            <button className="tc-btn danger" onClick={stop} title="Stop the suite">Stop</button>
          ) : (
            <>
              <button className="tc-btn primary" onClick={() => run('all')} disabled={!cases.length || !runnable} title="Run all cases (a)">Run all</button>
              <button className="tc-btn" onClick={() => run('selected')} disabled={!selected || !runnable} title="Run the selected case (r)">Run case</button>
              <button className="tc-btn" onClick={() => run('failed')} disabled={!failed.size} title="Rerun failures (f)">Rerun failed</button>
            </>
          )}
          <span className="tc-sep" />
          <button className="tc-btn" onClick={newCase} disabled={running || !path} title="New case (n)">New</button>
          <button className="tc-btn" onClick={editCase} disabled={running || !selected} title="Edit (e)">Edit</button>
          <button className="tc-btn" onClick={duplicateCase} disabled={running || !selected} title="Duplicate (d)">Duplicate</button>
          <button className="tc-btn" onClick={removeCase} disabled={running || !selected} title="Remove (x)">Remove</button>
          <button className="tc-btn" onClick={startMove} disabled={running || !cases.length} title="Move all cases to another file (m)">Move</button>
          <button className="tc-btn" onClick={onRequestImport} disabled={running} title="Import test cases from Markdown (Alt+I)">Import</button>
        </div>
      </div>

      {move && (
        <div className="tc-move">
          {destinations.length === 0 ? (
            <span className="tc-muted">Create another C++, Python, Java or JavaScript file to move these cases to.</span>
          ) : (
            <>
              <input
                className="tc-input"
                placeholder="Search for the destination file"
                value={move.query}
                autoFocus
                onChange={(event) => {
                  const query = event.target.value;
                  const match = destinations.find((name) => name.toLowerCase().includes(query.toLowerCase()));
                  setMove({ query, choice: match || '', confirm: false });
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') confirmMove();
                  if (event.key === 'Escape') setMove(null);
                }}
              />
              <select className="tc-input" value={move.choice} onChange={(event) => setMove({ ...move, choice: event.target.value, confirm: false })}>
                {destinations
                  .filter((name) => name.toLowerCase().includes(move.query.toLowerCase()))
                  .map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              <span className="tc-muted">
                {move.confirm
                  ? `Move ${cases.length} case${cases.length === 1 ? '' : 's'} to ${move.choice}? They are added to any cases already there.`
                  : 'Press Enter to select, then Enter again to confirm.'}
              </span>
              <button className="tc-btn primary" onClick={confirmMove} disabled={!move.choice}>{move.confirm ? 'Confirm move' : 'Move'}</button>
              <button className="tc-btn" onClick={() => setMove(null)}>Cancel</button>
            </>
          )}
        </div>
      )}

      <div className="tc-body">
        <div className="tc-list" role="listbox" aria-label="Test cases">
          {cases.length === 0 ? (
            <div className="tc-empty">
              {path ? (
                <>
                  <p>No test cases for {path}.</p>
                  <p className="tc-muted">Press n to add one, or import them from Markdown.</p>
                </>
              ) : (
                <p className="tc-muted">Open a source file to add test cases.</p>
              )}
            </div>
          ) : (
            cases.map((testCase) => {
              const caseResult = results[testCase.id];
              const active = selected?.id === testCase.id;
              return (
                <button
                  key={testCase.id}
                  className={`tc-row ${active ? 'active' : ''}`}
                  onClick={() => setSelectedId(testCase.id)}
                  onDoubleClick={() => startDraft(testCase, false)}
                  role="option"
                  aria-selected={active}
                >
                  <span className="tc-row-name">{testCase.name}</span>
                  {testCase.exact && <span className="tc-chip">exact</span>}
                  {pending.has(testCase.id) ? (
                    <span className="tc-chip muted">…</span>
                  ) : caseResult ? (
                    <span className={`tc-chip ${verdictTone(caseResult.verdict)}`}>{VERDICT_LABELS[caseResult.verdict]}</span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>

        {draft ? (
          <div className="tc-editor">
            {draftError && <div className="modal-error-banner">{draftError}</div>}
            <label className="tc-label">Name</label>
            <input
              ref={nameRef}
              className="tc-input"
              value={draft.name}
              placeholder={`Case ${draft.id}`}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
            <div className="tc-editor-fields">
              <div className="tc-field">
                <label className="tc-label">STDIN</label>
                <textarea className="tc-textarea" value={draft.input} spellCheck={false} onChange={(event) => setDraft({ ...draft, input: event.target.value })} />
              </div>
              <div className="tc-field">
                <label className="tc-label">Expected output</label>
                <textarea className="tc-textarea" value={draft.expected} spellCheck={false} onChange={(event) => setDraft({ ...draft, expected: event.target.value })} />
              </div>
            </div>
            <div className="tc-editor-footer">
              <label className="tc-check" title="Alt+M">
                <input type="checkbox" checked={!!draft.exact} onChange={(event) => setDraft({ ...draft, exact: event.target.checked })} />
                Exact comparison
              </label>
              <span className="tc-muted">
                {draft.exact ? 'Every character must match.' : 'Line-end spaces, CRLF and one final newline are ignored.'}
              </span>
              <span className="tc-grow" />
              <button className="tc-btn" onClick={() => { setDraft(null); rootRef.current?.focus(); }}>Cancel</button>
              <button className="tc-btn primary" onClick={saveDraft} title="Ctrl+S">Save case</button>
            </div>
          </div>
        ) : (
          <div className="tc-detail-split">
            <div className="tc-pane">
              <div className="tc-pane-title">Input{selected ? ` · ${selected.name}` : ''}</div>
              <pre className="tc-pre">{selected ? selected.input || '(empty)' : ''}</pre>
            </div>
            <div className="tc-pane">
              <div className="tc-tabs">
                {DETAIL_TABS.filter(([id]) => id !== 'input').map(([id, key, label]) => (
                  <button key={id} className={`tc-tab ${detail === id ? 'active' : ''}`} onClick={() => setDetail(id)} title={`Press ${key}`}>
                    {label}
                  </button>
                ))}
              </div>
              {detail === 'result' || detail === 'input' ? renderResult() : <pre className="tc-pre">{detailText()}</pre>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

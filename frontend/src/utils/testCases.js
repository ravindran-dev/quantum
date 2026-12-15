// Test case model and storage, ported from the QuantumIDE TUI (tui/src/test_cases.rs).
// Suites are saved per source file in localStorage, which the web app and the
// Windows desktop app (Electron) both use.

import { MAX_CASES, FIELD_LIMIT, byteLength } from './caseImport.js';

export { MAX_CASES, FIELD_LIMIT };

export const VERDICT_LABELS = {
  passed: 'Passed',
  wrong_answer: 'Wrong Answer',
  runtime_error: 'Runtime Error',
  timed_out: 'Timed Out',
  output_limit: 'Output Limit',
  stopped: 'Stopped'
};

export const RUNNABLE_LANGUAGES = ['cpp', 'python', 'java', 'javascript'];

/**
 * The default comparison normalizes CRLF, ignores spaces and tabs at line ends,
 * and allows one final newline. Internal spaces and blank lines still count.
 */
export function normalizeOutput(text) {
  const parts = String(text).split('\n');
  const result = parts.map((part, index) => {
    const last = index === parts.length - 1;
    const line = !last && part.endsWith('\r') ? part.slice(0, -1) : part;
    return line.replace(/[ \t]+$/, '');
  });
  let joined = result.join('\n');
  if (joined.endsWith('\n')) joined = joined.slice(0, -1);
  return joined;
}

function showLine(line) {
  return line === undefined ? '<end of output>' : JSON.stringify(line);
}

/** Returns null when the output matches, otherwise the first mismatching line. */
export function compareOutput(testCase, output) {
  const actualRaw = String(output ?? '');
  if (testCase.exact && testCase.expected === actualRaw) return null;
  const expected = testCase.exact ? testCase.expected : normalizeOutput(testCase.expected);
  const actual = testCase.exact ? actualRaw : normalizeOutput(actualRaw);
  const expectedLines = expected.split('\n');
  const actualLines = actual.split('\n');
  for (let index = 0; ; index += 1) {
    const e = expectedLines[index];
    const a = actualLines[index];
    if (e !== a) return { line: index + 1, expected: showLine(e), actual: showLine(a) };
    if (e === undefined) return null;
  }
}

export function validateCase(testCase) {
  for (const [label, value] of [['Name', testCase.name], ['STDIN', testCase.input], ['Expected output', testCase.expected]]) {
    if (byteLength(value || '') > FIELD_LIMIT) return `${label} exceeds 256 KiB`;
  }
  return null;
}

export function nextCaseId(cases) {
  let id = 1;
  const used = new Set(cases.map((testCase) => testCase.id));
  while (used.has(id)) id += 1;
  return id;
}

function storageKey(uid) {
  return `quantum_test_cases_${uid || 'guest'}`;
}

function readSuites(uid) {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(uid)) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeSuites(uid, suites) {
  try {
    localStorage.setItem(storageKey(uid), JSON.stringify(suites));
  } catch (error) {
    throw new Error('Test cases could not be saved because browser storage is full.');
  }
}

export function loadCases(uid, fileName) {
  const cases = readSuites(uid)[fileName];
  return Array.isArray(cases) ? cases : [];
}

export function saveCases(uid, fileName, cases) {
  if (cases.length > MAX_CASES) throw new Error(`A source file can have at most ${MAX_CASES} test cases`);
  const suites = readSuites(uid);
  if (cases.length === 0) delete suites[fileName];
  else suites[fileName] = cases;
  writeSuites(uid, suites);
  return cases;
}

export function appendCases(uid, fileName, added) {
  const suites = readSuites(uid);
  const current = Array.isArray(suites[fileName]) ? suites[fileName] : [];
  if (current.length + added.length > MAX_CASES) {
    throw new Error(`${current.length} saved + ${added.length} imported would exceed the limit of ${MAX_CASES} cases`);
  }
  const merged = [...current];
  for (const testCase of added) merged.push({ ...testCase, id: nextCaseId(merged) });
  suites[fileName] = merged;
  writeSuites(uid, suites);
  return merged;
}

/** Moves every case from one source file to another, appending to existing cases. */
export function moveCases(uid, from, to) {
  if (!to || from === to) throw new Error('Choose another file to move these cases to');
  const suites = readSuites(uid);
  const moving = Array.isArray(suites[from]) ? suites[from] : [];
  if (moving.length === 0) throw new Error('There are no test cases to move');
  const destination = Array.isArray(suites[to]) ? [...suites[to]] : [];
  if (destination.length + moving.length > MAX_CASES) {
    throw new Error(`The destination would exceed ${MAX_CASES} test cases`);
  }
  const usedIds = new Set([...destination, ...moving].map((testCase) => testCase.id));
  for (const testCase of moving) {
    let id = testCase.id;
    if (destination.some((existing) => existing.id === id)) {
      id = 1;
      while (usedIds.has(id)) id += 1;
      usedIds.add(id);
    }
    destination.push({ ...testCase, id });
  }
  suites[to] = destination;
  delete suites[from];
  writeSuites(uid, suites);
  return destination;
}

/** Keeps saved suites attached when a file or folder is renamed. */
export function renameCases(uid, from, to) {
  const suites = readSuites(uid);
  const moves = Object.keys(suites)
    .filter((name) => name === from || name.startsWith(`${from}/`))
    .map((name) => [name, to + name.slice(from.length)]);
  if (moves.length === 0) return false;
  if (moves.some(([, target]) => suites[target])) return false;
  for (const [oldName, newName] of moves) {
    suites[newName] = suites[oldName];
    delete suites[oldName];
  }
  writeSuites(uid, suites);
  return true;
}

function describeStatus(result) {
  if (result.signal) return `Process was terminated by signal ${result.signal}.`;
  return `Process exited with status ${result.exitCode}.`;
}

/** Turns a raw case outcome from the backend into a TUI-style verdict. */
export function verdictFor(testCase, result) {
  if (result.stopped) return { verdict: 'stopped', detail: '', mismatch: null };
  if (result.timedOut) return { verdict: 'timed_out', detail: 'The program ran longer than 5 seconds.', mismatch: null };
  if (result.spawnError) return { verdict: 'runtime_error', detail: result.stderr || 'The program could not be started.', mismatch: null };
  if (result.exitCode !== 0) return { verdict: 'runtime_error', detail: describeStatus(result), mismatch: null };
  if (result.truncated) return { verdict: 'output_limit', detail: 'Standard output exceeded 256 KiB', mismatch: null };
  const mismatch = compareOutput(testCase, result.stdout);
  return mismatch ? { verdict: 'wrong_answer', detail: '', mismatch } : { verdict: 'passed', detail: '', mismatch: null };
}

/**
 * Runs a suite on the backend and reports each streamed event.
 * Events: compiling, buildLog {log}, running, case {id, result}, finished {finish, error}.
 */
export async function runSuite({ backendUrl, code, language, cases, signal, onEvent }) {
  let response;
  try {
    response = await fetch(`${backendUrl}/api/test-cases/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, language, cases: cases.map(({ id, input }) => ({ id, input })) }),
      signal
    });
  } catch (error) {
    if (error.name === 'AbortError') return onEvent({ type: 'finished', finish: 'stopped' });
    return onEvent({ type: 'finished', finish: 'build_failed', error: 'Failed to connect to the execution engine. Ensure the backend is running.' });
  }
  if (!response.ok || !response.body) {
    let message = `The test runner returned HTTP ${response.status}.`;
    try {
      message = (await response.json()).error || message;
    } catch (_) {}
    return onEvent({ type: 'finished', finish: 'build_failed', error: message });
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === 'finished') finished = true;
        onEvent(event);
      }
    }
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  }
  if (!finished) onEvent({ type: 'finished', finish: signal?.aborted ? 'stopped' : 'build_failed', error: 'The test run ended unexpectedly.' });
}

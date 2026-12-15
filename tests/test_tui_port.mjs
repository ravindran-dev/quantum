// Unit tests for the TUI features ported to the web and Windows apps.
// Run with: node --test tests/test_tui_port.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCases } from '../frontend/src/utils/caseImport.js';
import { starterFor } from '../frontend/src/utils/boilerplate.js';
import { suggestCompletions } from '../frontend/src/utils/inlineCompletion.js';

const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key)
};
const { compareOutput, loadCases, saveCases, appendCases, moveCases, renameCases } = await import(
  '../frontend/src/utils/testCases.js'
);

const imported = (id, input, expected) => ({ id, name: `Case ${id}`, input, expected, exact: false });

test('Markdown import preserves every payload line in both formats', () => {
  const plain = '4\n1 2 0 -1\n\n3\n\n5\r\n1 2 3 4 -1  \r\n\r\n-1';
  assert.deepEqual(parseCases(plain).cases, [
    imported(1, '4\n1 2 0 -1\n', '3\n'),
    imported(2, '5\r\n1 2 3 4 -1  \r\n', '-1')
  ]);

  const labeled = [
    '# Problem samples\r\n',
    '## Test Case 1: Indented\r\n',
    '**Input:**\r\n',
    '```text\r\n',
    '  α\t \r\n\r\nOutput:\r\n',
    '```\r\n',
    '**Expected Output**:\r\n',
    '~~~\r\n',
    'yes\r\n\r\n',
    '~~~\r\n',
    '2nd testcase\r\n',
    'block two\r\n',
    'Output:  answer  '
  ].join('');
  const cases = parseCases(labeled).cases;
  assert.equal(cases.length, 2);
  assert.equal(cases[0].name, 'Case 1 · Indented');
  assert.equal(cases[0].input, '  α\t \r\n\r\nOutput:\r\n');
  assert.equal(cases[0].expected, 'yes\r\n\r\n');
  assert.deepEqual(cases[1], imported(2, 'block two\r\n', ' answer  '));

  const unlabelledFences = '```\nInput:\n\nrow\n```\n\n~~~\nOutput:\n~~~';
  assert.deepEqual(parseCases(unlabelledFences).cases, [imported(1, 'Input:\n\nrow\n', 'Output:\n')]);
});

test('Markdown import reports incomplete pairs and unclosed fences', () => {
  for (const [document, error] of [
    ['some input\n\nsome output\n\nnext input', 'Line 5'],
    ['Input:\n12\nOutput:\nresult\nInput:\n23\n', 'missing its Output'],
    ['Sample Input 1\n123\nSample Output 2\nxyz', 'different case numbers'],
    ['Input:\n```\n123\nOutput:\nabc', 'Unclosed Markdown fence'],
    ['Input:\n```\nabc\n```\nadditional text\nOutput: 1', 'Line 5']
  ]) {
    const result = parseCases(document);
    assert.ok(result.error && result.error.includes(error), `${JSON.stringify(document)} -> ${result.error}`);
  }
});

test('case comparison preserves significant whitespace and supports exact mode', () => {
  const testCase = { id: 1, name: 'Sample', input: '', expected: '1 2 \r\n  3\t\n', exact: false };
  assert.equal(compareOutput(testCase, '1 2\n  3'), null);
  assert.deepEqual(compareOutput(testCase, '1 2\n 3'), { line: 2, expected: '"  3"', actual: '" 3"' });
  assert.equal(compareOutput(testCase, '1 2\n  3\n\n').line, 3);
  const exact = { ...testCase, exact: true };
  assert.equal(compareOutput(exact, '1 2\n  3').line, 1);
  assert.equal(compareOutput(exact, exact.expected), null);
  assert.equal(compareOutput({ ...testCase, expected: '' }, ''), null);
});

test('suites persist per source file, append, move and follow renames', () => {
  saveCases('u', 'main.cpp', [imported(1, 'a', 'b')]);
  assert.equal(loadCases('u', 'main.cpp').length, 1);
  const merged = appendCases('u', 'main.cpp', [imported(1, 'c', 'd')]);
  assert.deepEqual(merged.map((c) => c.id), [1, 2]);
  saveCases('u', 'other.cpp', [imported(1, 'x', 'y')]);
  const moved = moveCases('u', 'main.cpp', 'other.cpp');
  assert.deepEqual(moved.map((c) => c.id), [1, 3, 2]);
  assert.equal(loadCases('u', 'main.cpp').length, 0);
  assert.throws(() => moveCases('u', 'other.cpp', 'other.cpp'));
  renameCases('u', 'other.cpp', 'renamed.cpp');
  assert.equal(loadCases('u', 'renamed.cpp').length, 3);
  assert.throws(() => appendCases('u', 'renamed.cpp', Array.from({ length: 62 }, (_, i) => imported(i, '', ''))));
});

test('completions suggest built-ins and ignore literals and comments', () => {
  const cursorAtEnd = (text) => {
    const lines = text.split('\n');
    return { row: lines.length - 1, column: lines[lines.length - 1].length };
  };
  for (const [language, source, expected] of [
    ['cpp', 'std::so', 'sort'],
    ['python', 'pri', 'print'],
    ['java', 'System.out.pri', 'print'],
    ['javascript', 'console.lo', 'log'],
    ['rust', 'std::collect', 'collections'],
    ['cpp', '/*\nstd::so', null],
    ['cpp', '// std::so', null],
    ['cpp', '"hello";\nstd::so', 'sort'],
    ['python', '"""\npri', null],
    ['python', "value = 'pri", null],
    ['python', '# privateNote\npriva', null],
    ['plaintext', 'privateNote\npriva', null]
  ]) {
    const result = suggestCompletions({ text: source, language, ...cursorAtEnd(source) });
    assert.equal(result ? result.names[0] : null, expected, source);
  }
  assert.equal(suggestCompletions({ text: 'printing', language: 'python', row: 0, column: 3 }), null);
  const local = suggestCompletions({
    text: 'int counterValue = 0;\ncou',
    language: 'cpp',
    row: 1,
    column: 3,
    otherBuffers: ['int countFromOtherTab;']
  });
  assert.deepEqual(local.names.slice(0, 3), ['counterValue', 'countFromOtherTab', 'cout']);
});

test('new source files start with the TUI starter programs', () => {
  assert.ok(starterFor('main.cpp').startsWith('#include <bits/stdc++.h>\nusing namespace std;\n'));
  assert.ok(starterFor('Greeter.java').startsWith('import java.util.*;\n\npublic class Greeter'));
  assert.ok(starterFor('main.py').startsWith('import sys\n\n\ndef main():'));
  assert.equal(starterFor('my-class.java'), '');
  assert.equal(starterFor('class.java'), '');
  assert.equal(starterFor('util.h'), '');
  assert.equal(starterFor('notes.md'), '');
});

test('verdicts follow the TUI order: stop, timeout, runtime error, output limit, comparison', async () => {
  const { verdictFor } = await import('../frontend/src/utils/testCases.js');
  const testCase = { id: 1, name: 'A', input: '', expected: '7\n', exact: false };
  const ok = { exitCode: 0, signal: null, timedOut: false, truncated: false, stopped: false, stdout: '7', stderr: '' };
  assert.equal(verdictFor(testCase, ok).verdict, 'passed');
  assert.equal(verdictFor(testCase, { ...ok, stdout: '8' }).verdict, 'wrong_answer');
  assert.equal(verdictFor(testCase, { ...ok, truncated: true }).verdict, 'output_limit');
  assert.equal(verdictFor(testCase, { ...ok, exitCode: null, signal: 'SIGSEGV' }).detail, 'Process was terminated by signal SIGSEGV.');
  assert.equal(verdictFor(testCase, { ...ok, timedOut: true, exitCode: null }).verdict, 'timed_out');
  assert.equal(verdictFor(testCase, { ...ok, stopped: true }).verdict, 'stopped');
});

test('runSuite streams events from the backend test runner', { skip: !process.env.QUANTUM_BACKEND_URL }, async () => {
  const { runSuite, verdictFor } = await import('../frontend/src/utils/testCases.js');
  const cases = [
    { id: 1, name: 'add', input: '3 4\n', expected: '7\n', exact: false },
    { id: 2, name: 'wrong', input: '1 1\n', expected: '3\n', exact: false }
  ];
  const events = [];
  await runSuite({
    backendUrl: process.env.QUANTUM_BACKEND_URL,
    code: '#include <bits/stdc++.h>\nusing namespace std;\nint main(){int a,b;cin>>a>>b;cout<<a+b<<"\\n";}',
    language: 'cpp',
    cases,
    onEvent: (event) => events.push(event)
  });
  const verdicts = Object.fromEntries(
    events.filter((e) => e.type === 'case').map((e) => [e.id, verdictFor(cases.find((c) => c.id === e.id), e.result).verdict])
  );
  assert.deepEqual(verdicts, { 1: 'passed', 2: 'wrong_answer' });
  assert.equal(events.at(-1).finish, 'completed');
});

test('runSuite reports Output Limit when a program writes past 256 KiB and exits', { skip: !process.env.QUANTUM_BACKEND_URL }, async () => {
  const { runSuite, verdictFor } = await import('../frontend/src/utils/testCases.js');
  const cases = [{ id: 1, name: 'big', input: '', expected: 'x', exact: false }];
  const events = [];
  await runSuite({
    backendUrl: process.env.QUANTUM_BACKEND_URL,
    code: 'import sys\nsys.stdout.write("x" * 400000)\n',
    language: 'python',
    cases,
    onEvent: (event) => events.push(event)
  });
  const caseEvent = events.find((e) => e.type === 'case');
  assert.equal(verdictFor(cases[0], caseEvent.result).verdict, 'output_limit');
  assert.equal(caseEvent.result.stdout.length, 256 * 1024);
});

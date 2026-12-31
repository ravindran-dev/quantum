const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

const worker = path.resolve(__dirname, '../src/ai.js');

const question = { messages: [{ role: 'user', text: 'Hello' }], edit: false };
const edit = {
  messages: [{ role: 'user', text: 'Can you change the value to 2?' }],
  filename: 'main.cpp', language: 'cpp', code: 'int value = 1;\n', edit: true, auto: true,
};
const editReply = { message: 'Changed the value.', edits: [{ search: 'value = 1', replace: 'value = 2' }] };

function runAI(mockFetch, endpoint = '', request = question) {
  return spawnSync(process.execPath, ['-e', `${mockFetch}\nrequire(${JSON.stringify(worker)});`], {
    input: JSON.stringify(request),
    encoding: 'utf8',
    timeout: 6000,
    env: { ...process.env, QUANTUM_REPO_ENV: '', QUANTUM_BACKEND_URL: endpoint, GEMINI_API_KEY: 'test-value' },
  });
}

test('Gemini retries an unavailable response and parses multiline SSE across chunks', () => {
  const result = runAI(`
    let requests = 0;
    globalThis.fetch = async () => {
      if (++requests === 1) return new Response('unavailable', { status: 503 });
      if (requests > 2) throw Error('too many retries');
      const chunks = [
        ': keepalive\\r\\ndata: {"candidates":\\r\\n',
        'data: [{"content":{"parts":[{"text":"hel"},{"text":"hidden","thought":true}]}}]}\\r\\n\\r',
        '\\ndata: {"candidates":[{"content":{"parts":[{"text":"lo"}]},"finishReason":"STOP"}]}',
      ];
      return new Response(new ReadableStream({
        start(stream) {
          for (const chunk of chunks) stream.enqueue(new TextEncoder().encode(chunk));
          stream.close();
        }
      }));
    };
  `);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'hello');
});

test('Gemini reports a truncated reply as failure', () => {
  const result = runAI(`
    globalThis.fetch = async () => new Response(
      'data: {"candidates":[{"content":{"parts":[{"text":"partial"}]}}]}\\n\\n'
    );
  `);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, 'partial');
  assert.match(result.stderr, /stream ended before the reply completed/);
});

test('an HTML backend error reports the HTTP status', () => {
  const result = runAI(`
    globalThis.fetch = async () => new Response('<h1>Bad Gateway</h1>', { status: 502 });
  `, 'http://127.0.0.1');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /HTTP 502/);
});

test('Auto requests a structured edit for the current buffer', () => {
  const payload = JSON.stringify({ candidates: [{
    content: { parts: [{ text: JSON.stringify(editReply) }] }, finishReason: 'STOP',
  }] });
  const result = runAI(`
    const assert = require('node:assert/strict');
    globalThis.fetch = async (_url, request) => {
      const body = JSON.parse(request.body);
      assert.equal(body.generationConfig.responseMimeType, 'application/json');
      assert.deepEqual(body.generationConfig.responseJsonSchema.required, ['message', 'edits']);
      assert.match(body.systemInstruction.parts[0].text, /apply edits when the user asks/i);
      assert.match(body.contents.at(-1).parts[0].text, /int value = 1;/);
      return new Response('data: ' + ${JSON.stringify(payload)} + '\\n\\n');
    };
  `, '', edit);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), editReply);
});

test('a configured backend receives the same structured edit request', () => {
  const result = runAI(`
    const assert = require('node:assert/strict');
    globalThis.fetch = async (_url, request) => {
      const body = JSON.parse(request.body);
      assert.equal(body.structuredEdit, true);
      assert.equal(body.code, 'int value = 1;\\n');
      assert.match(body.messages.at(-1).text, /single JSON object/);
      return Response.json({ success: true, message: ${JSON.stringify(JSON.stringify(editReply))} });
    };
  `, 'http://127.0.0.1', edit);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), editReply);
});

test('complexity mode uses compact JSON schema and zero thinking budget', () => {
  const reply = {
    check: 'Single sort call over nums; in-place.',
    time_output_sensitive: 'O(|nums| log |nums|)',
    time_worst_case: 'O(|nums| log |nums|)',
    time_worst_case_simplified: '',
    space: 'O(1)',
    space_worst_case: 'O(1)',
    vars: '|nums|=length of nums',
    why: 'Sorts nums in place.',
  };
  const payload = JSON.stringify({ candidates: [{
    content: { parts: [{ text: JSON.stringify(reply) }] }, finishReason: 'STOP',
  }] });
  const result = runAI(`
    const assert = require('node:assert/strict');
    globalThis.fetch = async (_url, request) => {
      const body = JSON.parse(request.body);
      assert.equal(body.generationConfig.responseMimeType, 'application/json');
      assert.equal(body.generationConfig.maxOutputTokens, 700);
      assert.equal(body.generationConfig.temperature, 0);
      assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
      assert.deepEqual(
        body.generationConfig.responseJsonSchema.required,
        [
          'check',
          'time_output_sensitive',
          'time_worst_case',
          'time_worst_case_simplified',
          'space',
          'space_worst_case',
          'vars',
          'why',
        ],
      );
      return new Response('data: ' + ${JSON.stringify(payload)} + '\\n\\n');
    };
  `, '', {
    messages: [{ role: 'user', text: 'Analyze time and space complexity.' }],
    filename: 'main.cpp', language: 'cpp', code: 'sort(nums.begin(), nums.end());', complexity: true, edit: false, auto: false,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), reply);
});

test('complexity mode retries without thinkingConfig on HTTP 400', () => {
  const reply = {
    time_output_sensitive: 'O(n)',
    time_worst_case: 'O(n)',
    space: 'O(1)',
    vars: 'n=limit',
    why: 'Single loop up to n.',
  };
  const payload = JSON.stringify({ candidates: [{
    content: { parts: [{ text: JSON.stringify(reply) }] }, finishReason: 'STOP',
  }] });
  const result = runAI(`
    const assert = require('node:assert/strict');
    let calls = 0;
    globalThis.fetch = async (_url, request) => {
      const body = JSON.parse(request.body);
      if (++calls === 1) {
        assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
        return new Response('unsupported thinkingConfig', { status: 400 });
      }
      assert.equal(body.generationConfig.thinkingConfig, undefined);
      return new Response('data: ' + ${JSON.stringify(payload)} + '\\n\\n');
    };
  `, '', {
    messages: [{ role: 'user', text: 'Analyze time and space complexity.' }],
    filename: 'main.py', language: 'python', code: 'for i in range(n): pass', complexity: true, edit: false, auto: false,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), reply);
});

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

const worker = path.resolve(__dirname, '../src/ai.js');

function runAI(mockFetch, endpoint = '') {
  return spawnSync(process.execPath, ['-e', `${mockFetch}\nrequire(${JSON.stringify(worker)});`], {
    input: JSON.stringify({ messages: [{ role: 'user', text: 'Hello' }], edit: false }),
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

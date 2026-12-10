// Preload the editor snapshot before Node runs the real workspace entry point.
const { readFileSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const filename = process.argv[1];
const snapshot = process.env.QUANTUM_RUN_SNAPSHOT;
if (filename && snapshot) {
  delete process.env.QUANTUM_RUN_SNAPSHOT;
  if (typeof registerHooks !== 'function') {
    console.error('The JavaScript runner requires Node.js 22.15 or later.');
    process.exit(1);
  }
  const url = pathToFileURL(filename).href;
  const source = readFileSync(snapshot, 'utf8');
  registerHooks({ load(specifier, context, next) {
    if (specifier !== url) return next(specifier, context);
    return { format: context.format, source, shortCircuit: true };
  }});
}

// Evaluate the current editor buffer under the original module's URL, so
// relative imports and package resolution use the real workspace.
const { readFileSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');
const [filename, snapshot] = process.argv.slice(1);
if (typeof registerHooks !== 'function') {
  console.error('The JavaScript runner requires Node.js 22.15 or later.');
  process.exitCode = 1;
} else {
  const url = pathToFileURL(filename).href;
  const source = readFileSync(snapshot, 'utf8');
  registerHooks({ load(specifier, context, next) {
    if (specifier !== url) return next(specifier, context);
    return { format: context.format, source, shortCircuit: true };
  }});
  process.argv = [process.execPath, filename];
  import(url).catch(error => { console.error(error); process.exitCode = 1; });
}

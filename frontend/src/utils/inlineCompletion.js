// Inline identifier completion, ported from the QuantumIDE TUI (tui/src/completion.rs).
// After two identifier characters it suggests names from the current buffer, other open
// buffers in the same language, and common built-ins for C++, Python, Java, JavaScript and Rust.

const MAX_SUGGESTIONS = 8;
const OTHER_FILE_CHARS = 64 * 1024;
const OTHER_BUFFERS_CHARS = 256 * 1024;

export const COMPLETION_LANGUAGES = ['cpp', 'python', 'java', 'javascript', 'rust'];

const IDENT = /[\p{L}\p{N}_$]/u;
const IDENT_START = /[\p{L}_$]/u;

export const identifierChar = (ch) => !!ch && IDENT.test(ch);
const identifierStart = (ch) => !!ch && IDENT_START.test(ch);

function charAt(text, index) {
  const code = text.codePointAt(index);
  return code === undefined ? '' : String.fromCodePoint(code);
}

function lastChar(text) {
  const chars = Array.from(text);
  return chars[chars.length - 1];
}

function trimEndIdentifier(text, extra = '') {
  const chars = Array.from(text);
  while (chars.length && (identifierChar(chars[chars.length - 1]) || extra.includes(chars[chars.length - 1]))) {
    chars.pop();
  }
  return chars.join('');
}

export function canOpenQuote(ch, before, language) {
  if (ch !== "'") return true;
  const prev = lastChar(before);
  if (prev === undefined) return true;
  if (language === 'python' && 'frbuFRBU'.includes(prev)) return true;
  return !(/[\p{L}\p{N}]/u.test(prev) || prev === '_' || (language === 'rust' && (prev === '&' || prev === '<')));
}

function qualifier(leading) {
  let receiver = null;
  for (const separator of ['::', '->', '.']) {
    if (leading.endsWith(separator)) {
      receiver = leading.slice(0, -separator.length);
      break;
    }
  }
  if (receiver === null) return '';
  const start = trimEndIdentifier(receiver, '.:').length;
  return leading.slice(start);
}

function prefixAtCursor(line, column) {
  const before = line.slice(0, column);
  const after = line.slice(column);
  if (identifierChar(charAt(after, 0))) return null;
  const leading = trimEndIdentifier(before);
  const prefix = before.slice(leading.length);
  const chars = Array.from(prefix);
  if (!identifierStart(chars[0]) || chars.length < 2) return null;
  return { prefix, receiver: qualifier(leading) };
}

function quoteMark(rest, leading, language) {
  const ch = rest[0];
  if (ch === "'" && canOpenQuote("'", leading, language)) {
    return language === 'python' && rest.startsWith("'''") ? "'''" : "'";
  }
  if (ch === '"') return language === 'python' && rest.startsWith('"""') ? '"""' : '"';
  if (ch === '`' && language === 'javascript') return '`';
  return null;
}

class Lexer {
  constructor(state = { kind: 'code' }) {
    this.state = state;
  }

  clone() {
    return new Lexer({ ...this.state });
  }

  /** Visits identifiers outside strings and comments. Returns true when the line ends in code. */
  scan(line, language, visit = () => {}) {
    let i = 0;
    while (i < line.length) {
      const rest = line.slice(i);
      const ch = charAt(line, i);
      const s = this.state;
      let advance;
      if (s.kind === 'block' && rest.startsWith('*/')) {
        this.state = s.depth === 1 ? { kind: 'code' } : { kind: 'block', depth: s.depth - 1 };
        advance = 2;
      } else if (s.kind === 'block' && language === 'rust' && rest.startsWith('/*')) {
        this.state = { kind: 'block', depth: s.depth + 1 };
        advance = 2;
      } else if (s.kind === 'quote' && rest.startsWith(s.mark)) {
        this.state = { kind: 'code' };
        advance = s.mark.length;
      } else if (s.kind === 'quote' && ch === '\\') {
        advance = 1 + charAt(line, i + 1).length;
      } else if (s.kind === 'block' || s.kind === 'quote') {
        advance = ch.length;
      } else if (language === 'python' && ch === '#') {
        return false;
      } else if (language === 'cpp' && ch === '#' && line.slice(0, i).trim() === '') {
        return false;
      } else if (language !== 'python' && rest.startsWith('//')) {
        return false;
      } else if (language !== 'python' && rest.startsWith('/*')) {
        this.state = { kind: 'block', depth: 1 };
        advance = 2;
      } else {
        const mark = quoteMark(rest, line.slice(0, i), language);
        if (mark) {
          this.state = { kind: 'quote', mark };
          advance = mark.length;
        } else if (identifierChar(ch)) {
          let end = i;
          while (end < line.length && identifierChar(charAt(line, end))) end += charAt(line, end).length;
          if (identifierStart(ch)) visit(i, line.slice(i, end));
          advance = end - i;
        } else {
          advance = ch.length;
        }
      }
      i += advance;
    }
    return this.state.kind === 'code';
  }

  endLine() {
    if (this.state.kind === 'quote' && (this.state.mark === "'" || this.state.mark === '"')) {
      this.state = { kind: 'code' };
    }
  }
}

function builtins(language, receiver) {
  switch (`${language}|${receiver}`) {
    case 'cpp|':
    case 'cpp|std::':
      return 'abs accumulate any_of array begin binary_search cerr cin clamp cout copy count deque distance end endl equal fill find fixed floor gcd getchar getline greater ios ios_base iota is_sorted less lower_bound make_pair make_shared make_tuple make_unique map max max_element min min_element move multiset next_permutation nth_element numeric_limits optional pair partition pow printf priority_queue puts queue reverse scanf set setprecision shared_ptr size_t sort sqrt stable_sort stack stoi stoll string string_view swap to_string transform tuple unique unique_ptr unordered_map unordered_set upper_bound vector';
    case 'python|':
      return 'abs all any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print property range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip Exception False None True ValueError';
    case 'java|':
      return 'ArrayList Arrays Boolean BufferedReader Character Collections Comparator Double File HashMap HashSet Integer List Long Map Math Objects Optional Scanner Set String StringBuilder System Thread';
    case 'java|System.out.':
    case 'java|System.err.':
      return 'print printf println';
    case 'java|System.':
      return 'arraycopy currentTimeMillis err exit getenv getProperty in nanoTime out';
    case 'javascript|':
      return 'Array BigInt Boolean Date Error Infinity Intl JSON Map Math NaN Number Object Promise Proxy Reflect RegExp Set String Symbol URL WeakMap WeakSet clearInterval clearTimeout console decodeURIComponent encodeURIComponent fetch globalThis isFinite isNaN parseFloat parseInt process queueMicrotask setInterval setTimeout undefined';
    case 'javascript|console.':
      return 'assert clear debug dir error info log table time timeEnd trace warn';
    case 'rust|':
      return 'Box Clone Copy Debug Default Err From Into Iterator None Ok Option Result Some String Vec assert assert_eq dbg drop eprint eprintln format matches panic print println todo unimplemented unreachable vec';
    case 'rust|std::':
      return 'any borrow cell cmp collections env error ffi fmt fs io iter mem net ops path process rc str sync thread time';
    default:
      return '';
  }
}

function compareRank(a, b) {
  return a[0] - b[0] || a[1] - b[1];
}

/**
 * Suggests completions for the identifier before the cursor.
 * @param {object} params
 * @param {string} params.text Current buffer text.
 * @param {string} params.language cpp | python | java | javascript | rust.
 * @param {number} params.row Zero-based cursor line.
 * @param {number} params.column Zero-based cursor column (string index).
 * @param {string[]} [params.otherBuffers] Text of other open buffers in the same language.
 * @returns {{prefix: string, names: string[]} | null}
 */
export function suggestCompletions({ text, language, row, column, otherBuffers = [] }) {
  if (!COMPLETION_LANGUAGES.includes(language)) return null;
  const lines = String(text).split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  const line = lines[row];
  if (line === undefined) return null;
  const found = prefixAtCursor(line, column);
  if (!found) return null;
  const { prefix, receiver } = found;
  const matches = new Map();
  const add = (name, rank) => {
    if (name.length > prefix.length && name.startsWith(prefix)) {
      const previous = matches.get(name);
      if (!previous || compareRank(rank, previous) < 0) matches.set(name, rank);
    }
  };

  let lexer = new Lexer();
  for (let index = 0; index < lines.length; index += 1) {
    const current = lines[index];
    if (index === row && !lexer.clone().scan(current.slice(0, column), language)) return null;
    lexer.scan(current, language, (start, name) => {
      if (!receiver || qualifier(current.slice(0, start)) === receiver) add(name, [0, Math.abs(index - row)]);
    });
    lexer.endLine();
  }

  let otherBudget = OTHER_BUFFERS_CHARS;
  for (const other of otherBuffers) {
    if (otherBudget <= 0) break;
    lexer = new Lexer();
    let budget = Math.min(OTHER_FILE_CHARS, otherBudget);
    for (const otherLine of String(other).split('\n')) {
      const size = otherLine.length + 1;
      if (size > budget) break;
      budget -= size;
      otherBudget -= size;
      lexer.scan(otherLine, language, (start, name) => {
        if (!receiver || qualifier(otherLine.slice(0, start)) === receiver) add(name, [1, 0]);
      });
      lexer.endLine();
    }
  }

  for (const name of builtins(language, receiver).split(/\s+/).filter(Boolean)) add(name, [2, 0]);

  const names = [...matches.entries()]
    .sort(([a, aRank], [b, bRank]) => compareRank(aRank, bRank) || a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, MAX_SUGGESTIONS)
    .map(([name]) => name);
  return names.length ? { prefix, names } : null;
}

/**
 * Registers a Monaco inline completions provider for the supported languages.
 * Tab accepts the suggestion and Alt+] / Alt+[ cycle through the others.
 * @param {*} monaco The Monaco namespace.
 * @param {() => string[]} getOtherBuffers Returns the text of other open buffers for a language.
 */
export function registerInlineCompletions(monaco, getOtherBuffers) {
  const disposables = COMPLETION_LANGUAGES.map((languageId) =>
    monaco.languages.registerInlineCompletionsProvider(languageId, {
      provideInlineCompletions(model, position) {
        const selection = monaco.editor.getEditors?.().find((editor) => editor.getModel() === model)?.getSelection();
        if (selection && !selection.isEmpty()) return { items: [] };
        const result = suggestCompletions({
          text: model.getValue(),
          language: model.getLanguageId(),
          row: position.lineNumber - 1,
          column: position.column - 1,
          otherBuffers: getOtherBuffers(model.getLanguageId()) || []
        });
        if (!result) return { items: [] };
        const range = new monaco.Range(
          position.lineNumber,
          position.column - result.prefix.length,
          position.lineNumber,
          position.column
        );
        return { items: result.names.map((name) => ({ insertText: name, range })) };
      },
      disposeInlineCompletions() {},
      freeInlineCompletions() {}
    })
  );
  return { dispose: () => disposables.forEach((disposable) => disposable.dispose()) };
}

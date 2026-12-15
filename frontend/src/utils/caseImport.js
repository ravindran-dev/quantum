// Markdown test case importer, ported from the QuantumIDE TUI (tui/src/case_import.rs).
// Parsing runs locally and needs no AI API key.

export const MAX_CASES = 64;
export const FIELD_LIMIT = 256 * 1024;
export const DOCUMENT_LIMIT = MAX_CASES * FIELD_LIMIT * 2 + 1024 * 1024;

const encoder = new TextEncoder();
export const byteLength = (text) => encoder.encode(text).length;

export function isMarkdownFile(name) {
  return /\.(md|markdown)$/i.test(String(name || ''));
}

function at(line, message) {
  return `Line ${line}. ${message}`;
}

class ImportError extends Error {}

function fail(message) {
  throw new ImportError(message);
}

function lines(document) {
  const result = [];
  let start = 0;
  let number = 1;
  while (start < document.length) {
    const end = document.indexOf('\n', start);
    const raw = end === -1 ? document.slice(start) : document.slice(start, end + 1);
    let text = raw;
    if (text.endsWith('\r\n')) text = text.slice(0, -2);
    else if (text.endsWith('\n')) text = text.slice(0, -1);
    result.push({ number, raw, text, ending: raw.slice(text.length) });
    number += 1;
    start += raw.length;
  }
  return result;
}

function fence(text) {
  const trimmed = text.replace(/^ +/, '');
  const mark = trimmed[0];
  if (mark !== '`' && mark !== '~') return null;
  let size = 0;
  while (trimmed[size] === mark) size += 1;
  return size >= 3 ? { delimiter: trimmed.slice(0, size), suffix: trimmed.slice(size) } : null;
}

function closesFence(text, marker) {
  const end = fence(text);
  return !!end && end.delimiter.startsWith(marker) && end.suffix.trim() === '';
}

class Block {
  constructor(line) {
    this.mode = 'start'; // start | plain | fenced | closed
    this.marker = '';
    this.opened = 0;
    this.text = '';
    this.line = line;
  }

  inline(text, line) {
    if (text !== '') {
      this.mode = 'plain';
      this.text += text + line.ending;
    }
  }

  isFenced() {
    return this.mode === 'fenced';
  }

  push(line) {
    if (this.mode === 'fenced') {
      if (closesFence(line.text, this.marker)) {
        this.mode = 'closed';
        return;
      }
      this.text += line.raw;
      return;
    }
    if (this.mode === 'closed') {
      const trimmed = line.text.trim();
      if (trimmed === '' || trimmed === '---' || trimmed === '***' || trimmed === '___') return;
      fail(at(line.number, 'Unexpected text after a fenced block. Add an Input or Output label before the next block.'));
    }
    if (this.mode === 'start') {
      const open = fence(line.text);
      if (open) {
        this.mode = 'fenced';
        this.marker = open.delimiter;
        this.opened = line.number;
        this.text = '';
        return;
      }
      if (line.text.trim() !== '') this.mode = 'plain';
    }
    this.text += line.raw;
  }

  finish() {
    if (this.mode === 'fenced') fail(at(this.opened, 'Unclosed Markdown fence'));
    if (byteLength(this.text) > FIELD_LIMIT) fail(at(this.line, 'Input or expected output exceeds 256 KiB'));
    return this.text;
  }
}

function addCase(cases, name, input, output) {
  if (cases.length >= MAX_CASES) fail(at(input.line, 'The document contains more than 64 cases'));
  const id = cases.length + 1;
  if (name != null && byteLength(name) > FIELD_LIMIT) fail(at(input.line, 'The test case name exceeds 256 KiB'));
  const inputText = input.finish();
  const expected = output.finish();
  cases.push({ id, name: name ?? `Case ${id}`, input: inputText, expected, exact: false });
}

function parseAlternating(document) {
  const cases = [];
  let input = null;
  let block = null;
  const complete = (finished) => {
    if (input) {
      addCase(cases, null, input, finished);
      input = null;
    } else {
      input = finished;
    }
  };
  for (const line of lines(document)) {
    if (line.text === '' && (!block || !block.isFenced())) {
      if (block) {
        const finished = block;
        block = null;
        complete(finished);
      }
    } else {
      if (!block) block = new Block(line.number);
      block.push(line);
    }
  }
  if (block) complete(block);
  if (input) {
    const line = input.line;
    input.finish();
    fail(at(line, 'Input block has no matching output block. Separate alternating input and output blocks with empty lines.'));
  }
  if (cases.length === 0) fail('No input and output pairs found');
  return cases;
}

function ordinal(text) {
  const trimmed = text.replace(/^#+|#+$/g, '');
  const match = /^(\d*)(.*)$/.exec(trimmed);
  if (!['', 'st', 'nd', 'rd', 'th'].includes(match[2]) || match[1] === '') return null;
  const value = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(value) ? value : null;
}

function header(text) {
  const trimmed = text.replace(/^ +/, '');
  if (text.length - trimmed.length > 3 || trimmed.startsWith('\t')) return null;
  let heading = trimmed.replace(/^#+/, '').trimStart();
  if (heading.startsWith('- ') || heading.startsWith('* ')) heading = heading.slice(2);
  const hasColon = heading.includes(':');
  const colon = heading.indexOf(':');
  let label = colon === -1 ? heading : heading.slice(0, colon);
  let value = colon === -1 ? '' : heading.slice(colon + 1);
  label = label.trim().replace(/#+$/, '').trimEnd();
  if (label.startsWith('**') || label.startsWith('__')) {
    const adornment = label.slice(0, 2);
    const bold = label.slice(2);
    if (bold.endsWith(adornment)) {
      label = bold.slice(0, -2);
    } else {
      if (value.startsWith(adornment)) value = value.slice(2);
      label = bold;
    }
  }
  if (value.startsWith(' ')) value = value.slice(1);
  const words = label.toLowerCase().split(/\s+/).filter((word) => word && !['-', '–', '—'].includes(word));

  let casePrefix = false;
  let rest = words;
  if (words[0] === 'test' && words[1] === 'case') {
    casePrefix = true;
    rest = words.slice(2);
  } else if (['testcase', 'case', 'example'].includes(words[0])) {
    casePrefix = true;
    rest = words.slice(1);
  } else if (
    ((words.length === 2 && ['testcase', 'case'].includes(words[1])) ||
      (words.length === 3 && words[1] === 'test' && words[2] === 'case')) &&
    ordinal(words[0]) !== null
  ) {
    return { label: 'case', number: ordinal(words[0]), value };
  } else if (words[0] === 'sample') {
    casePrefix = true;
    rest = words.slice(1);
  }

  let number = null;
  if (rest.length > 0 && ordinal(rest[0]) !== null) {
    number = ordinal(rest[0]);
    rest = rest.slice(1);
  }

  let kind;
  let tail;
  if (rest[0] === 'expected' && rest[1] === 'output') {
    kind = 'output';
    tail = rest.slice(2);
  } else if (rest[0] === 'output' || rest[0] === 'stdout') {
    kind = 'output';
    tail = rest.slice(1);
  } else if (rest[0] === 'input' || rest[0] === 'stdin') {
    kind = 'input';
    tail = rest.slice(1);
  } else if (rest.length === 0 && casePrefix) {
    kind = 'case';
    tail = rest;
  } else {
    return null;
  }

  if (tail.length === 1) {
    const end = ordinal(tail[0]);
    if (end === null) return null;
    if (number !== null && number !== end) return null;
    number = end;
  } else if (tail.length > 0) {
    return null;
  }
  if (kind === 'case' && number === null && !hasColon && heading === trimmed) return null;
  return { label: kind, number, value };
}

class LabeledCase {
  constructor(head, line) {
    const title = head.label === 'case' ? head.value.trim() : '';
    if (head.number !== null && title) this.name = `Case ${head.number} · ${title}`;
    else if (head.number !== null) this.name = `Case ${head.number}`;
    else this.name = title || null;
    this.number = head.number;
    this.input = new Block(line.number);
    if (head.label === 'input') this.input.inline(head.value, line);
    this.output = null;
    this.markedInput = head.label === 'input';
  }

  block() {
    return this.output || this.input;
  }

  checkNumber(head, line) {
    if (head.number !== null) {
      if (this.number !== null && this.number !== head.number) {
        fail(at(line, 'Input and output refer to different case numbers'));
      }
      this.number = head.number;
      if (this.name === null) this.name = `Case ${head.number}`;
    }
  }

  finish(cases) {
    if (!this.output) {
      const line = this.input.line;
      this.input.finish();
      fail(at(line, 'This test case is missing its Output section'));
    }
    addCase(cases, this.name, this.input, this.output);
  }
}

function parseLabeled(document) {
  const cases = [];
  let current = null;
  for (const line of lines(document)) {
    if (current && current.block().isFenced()) {
      current.block().push(line);
      continue;
    }
    const head = header(line.text);
    if (!head) {
      if (current) current.block().push(line);
      continue;
    }
    if (
      head.label === 'input' &&
      current &&
      !current.output &&
      !current.markedInput &&
      current.input.mode === 'start'
    ) {
      current.checkNumber(head, line.number);
      current.input = new Block(line.number);
      current.input.inline(head.value, line);
      current.markedInput = true;
    } else if (head.label === 'case' || head.label === 'input') {
      if (current) current.finish(cases);
      current = new LabeledCase(head, line);
    } else {
      if (!current) fail(at(line.number, 'Output is missing its preceding Input'));
      if (current.output) {
        fail(at(line.number, 'Start a new case with an Input or Test Case label before the next Output'));
      }
      current.checkNumber(head, line.number);
      const output = new Block(line.number);
      output.inline(head.value, line);
      current.output = output;
    }
  }
  if (current) current.finish(cases);
  if (cases.length === 0) fail('No input and output pairs found');
  return cases;
}

function hasLabels(document) {
  let open = null;
  for (const line of lines(document)) {
    const marker = fence(line.text);
    if (marker) {
      if (open !== null) {
        if (marker.delimiter.startsWith(open) && marker.suffix.trim() === '') open = null;
      } else {
        open = marker.delimiter;
      }
      continue;
    }
    if (open === null && header(line.text)) return true;
  }
  return false;
}

/**
 * Parses a Markdown document into test cases.
 * Returns { cases } on success or { error } with the line to fix.
 */
export function parseCases(document) {
  try {
    if (typeof document !== 'string') fail('Choose a Markdown file');
    if (byteLength(document) > DOCUMENT_LIMIT) fail('The Markdown document exceeds the import size limit');
    const text = document.startsWith('﻿') ? document.slice(1) : document;
    return { cases: hasLabels(text) ? parseLabeled(text) : parseAlternating(text) };
  } catch (error) {
    if (error instanceof ImportError) return { error: error.message };
    throw error;
  }
}

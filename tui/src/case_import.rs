use crate::test_cases::{TestCase, FIELD_LIMIT, MAX_CASES};
use std::{
    fs::OpenOptions,
    io::{self, Read},
    os::unix::fs::OpenOptionsExt,
    path::Path,
};

const DOCUMENT_LIMIT: usize = MAX_CASES * FIELD_LIMIT * 2 + 1024 * 1024;

pub fn read(path: &Path) -> io::Result<Vec<TestCase>> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NONBLOCK)
        .open(path)?;
    if !file.metadata()?.is_file() {
        return Err(io::Error::other("Choose a Markdown file"));
    }
    let mut bytes = Vec::new();
    file.take((DOCUMENT_LIMIT + 1) as u64)
        .read_to_end(&mut bytes)?;
    if bytes.len() > DOCUMENT_LIMIT {
        return Err(io::Error::other(
            "The Markdown document exceeds the import size limit",
        ));
    }
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| io::Error::other("The Markdown document must be UTF-8"))?;
    parse(text).map_err(io::Error::other)
}

pub fn markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
        })
}

struct SourceLine<'a> {
    number: usize,
    raw: &'a str,
    text: &'a str,
    ending: &'a str,
}

fn lines(document: &str) -> impl Iterator<Item = SourceLine<'_>> {
    document
        .split_inclusive('\n')
        .enumerate()
        .map(|(index, raw)| {
            let text = raw
                .strip_suffix("\r\n")
                .or_else(|| raw.strip_suffix('\n'))
                .unwrap_or(raw);
            SourceLine {
                number: index + 1,
                raw,
                text,
                ending: &raw[text.len()..],
            }
        })
}

pub fn parse(document: &str) -> Result<Vec<TestCase>, String> {
    let document = document.strip_prefix('\u{feff}').unwrap_or(document);
    let mut open: Option<&str> = None;
    let labeled = lines(document).any(|line| {
        if let Some(marker) = fence(line.text) {
            if let Some(start) = open {
                if marker.delimiter.starts_with(start) && marker.suffix.trim().is_empty() {
                    open = None;
                }
            } else {
                open = Some(marker.delimiter);
            }
            return false;
        }
        open.is_none() && header(line.text).is_some()
    });
    if labeled {
        parse_labeled(document)
    } else {
        parse_alternating(document)
    }
}

#[derive(Clone, Copy)]
struct Fence<'a> {
    delimiter: &'a str,
    suffix: &'a str,
}

fn fence(text: &str) -> Option<Fence<'_>> {
    let text = text.trim_start_matches(' ');
    let mark = *text.as_bytes().first()?;
    if !matches!(mark, b'`' | b'~') {
        return None;
    }
    let size = text.bytes().take_while(|&byte| byte == mark).count();
    (size >= 3).then(|| Fence {
        delimiter: &text[..size],
        suffix: &text[size..],
    })
}

#[derive(Default)]
enum BlockMode {
    #[default]
    Start,
    Plain,
    Fenced {
        marker: String,
        opened: usize,
    },
    Closed,
}

#[derive(Default)]
struct Block {
    mode: BlockMode,
    text: String,
    line: usize,
}

impl Block {
    fn new(line: usize) -> Self {
        Self {
            line,
            ..Self::default()
        }
    }

    fn inline(&mut self, text: &str, line: &SourceLine<'_>) {
        if !text.is_empty() {
            self.mode = BlockMode::Plain;
            self.text.push_str(text);
            self.text.push_str(line.ending);
        }
    }

    fn is_fenced(&self) -> bool {
        matches!(self.mode, BlockMode::Fenced { .. })
    }

    fn push(&mut self, line: &SourceLine<'_>) -> Result<(), String> {
        if let BlockMode::Fenced { marker, .. } = &self.mode {
            if fence(line.text).is_some_and(|end| {
                end.delimiter.starts_with(marker.as_str()) && end.suffix.trim().is_empty()
            }) {
                self.mode = BlockMode::Closed;
                return Ok(());
            }
            self.text.push_str(line.raw);
            return Ok(());
        }
        if matches!(self.mode, BlockMode::Closed) {
            if line.text.trim().is_empty() || matches!(line.text.trim(), "---" | "***" | "___") {
                return Ok(());
            }
            return Err(at(line.number, "Unexpected text after a fenced block. Add an Input or Output label before the next block."));
        }
        if matches!(self.mode, BlockMode::Start) {
            if let Some(open) = fence(line.text) {
                self.mode = BlockMode::Fenced {
                    marker: open.delimiter.to_owned(),
                    opened: line.number,
                };
                self.text.clear();
                return Ok(());
            }
            if !line.text.trim().is_empty() {
                self.mode = BlockMode::Plain;
            }
        }
        self.text.push_str(line.raw);
        Ok(())
    }

    fn finish(self) -> Result<String, String> {
        if let BlockMode::Fenced { opened, .. } = self.mode {
            return Err(at(opened, "Unclosed Markdown fence"));
        }
        if self.text.len() > FIELD_LIMIT {
            return Err(at(self.line, "Input or expected output exceeds 256 KiB"));
        }
        Ok(self.text)
    }
}

fn at(line: usize, message: &str) -> String {
    format!("Line {line}. {message}")
}

fn add_case(
    cases: &mut Vec<TestCase>,
    name: Option<String>,
    input: Block,
    output: Block,
) -> Result<(), String> {
    if cases.len() >= MAX_CASES {
        return Err(at(input.line, "The document contains more than 64 cases"));
    }
    let id = cases.len() as u64 + 1;
    if name.as_ref().is_some_and(|name| name.len() > FIELD_LIMIT) {
        return Err(at(input.line, "The test case name exceeds 256 KiB"));
    }
    cases.push(TestCase {
        id,
        name: name.unwrap_or_else(|| format!("Case {id}")),
        input: input.finish()?,
        expected: output.finish()?,
        exact: false,
    });
    Ok(())
}

fn parse_alternating(document: &str) -> Result<Vec<TestCase>, String> {
    let mut cases = Vec::new();
    let mut input = None;
    let mut block: Option<Block> = None;
    for line in lines(document) {
        if line.text.is_empty() && block.as_ref().is_none_or(|block| !block.is_fenced()) {
            if let Some(complete) = block.take() {
                if let Some(pending) = input.take() {
                    add_case(&mut cases, None, pending, complete)?;
                } else {
                    input = Some(complete);
                }
            }
        } else {
            block
                .get_or_insert_with(|| Block::new(line.number))
                .push(&line)?;
        }
    }
    if let Some(complete) = block {
        if let Some(pending) = input.take() {
            add_case(&mut cases, None, pending, complete)?;
        } else {
            input = Some(complete);
        }
    }
    if let Some(pending) = input {
        let line = pending.line;
        pending.finish()?;
        return Err(at(line, "Input block has no matching output block. Separate alternating input and output blocks with empty lines."));
    }
    if cases.is_empty() {
        return Err("No input and output pairs found".into());
    }
    Ok(cases)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Label {
    Case,
    Input,
    Output,
}

struct Header<'a> {
    label: Label,
    number: Option<usize>,
    value: &'a str,
}

fn header(text: &str) -> Option<Header<'_>> {
    let trimmed = text.trim_start_matches(' ');
    if text.len() - trimmed.len() > 3 || trimmed.starts_with('\t') {
        return None;
    }
    let heading = trimmed.trim_start_matches('#');
    let heading = heading.trim_start();
    let heading = heading
        .strip_prefix("- ")
        .or_else(|| heading.strip_prefix("* "))
        .unwrap_or(heading);
    let has_colon = heading.contains(':');
    let (label, value) = heading.split_once(':').unwrap_or((heading, ""));
    let mut value = value;
    let label = label.trim().trim_end_matches('#').trim_end();
    let label = if let Some(bold) = label
        .strip_prefix("**")
        .or_else(|| label.strip_prefix("__"))
    {
        let adornment = &label[..2];
        bold.strip_suffix(adornment).unwrap_or_else(|| {
            value = value.strip_prefix(adornment).unwrap_or(value);
            bold
        })
    } else {
        label
    };
    let value = value.strip_prefix(' ').unwrap_or(value);
    let normalized = label.to_ascii_lowercase();
    let words: Vec<_> = normalized
        .split_whitespace()
        .filter(|word| !matches!(*word, "-" | "–" | "—"))
        .collect();
    let (case_prefix, rest) = match words.as_slice() {
        ["test", "case", rest @ ..] | ["testcase" | "case" | "example", rest @ ..] => (true, rest),
        [number, "testcase" | "case"] | [number, "test", "case"] if ordinal(number).is_some() => {
            return Some(Header {
                label: Label::Case,
                number: ordinal(number),
                value,
            });
        }
        ["sample", rest @ ..] => (true, rest),
        _ => (false, words.as_slice()),
    };
    let (mut number, rest) = match rest {
        [first, rest @ ..] if ordinal(first).is_some() => (ordinal(first), rest),
        _ => (None, rest),
    };
    let (label, tail) = match rest {
        ["expected", "output", tail @ ..] | ["output" | "stdout", tail @ ..] => {
            (Label::Output, tail)
        }
        ["input" | "stdin", tail @ ..] => (Label::Input, tail),
        [] if case_prefix => (Label::Case, rest),
        _ => return None,
    };
    if let [last] = tail {
        let end = ordinal(last)?;
        if number.is_some_and(|start| start != end) {
            return None;
        }
        number = Some(end);
    } else if !tail.is_empty() {
        return None;
    }
    if label == Label::Case && number.is_none() && !has_colon && heading == trimmed {
        return None;
    }
    Some(Header {
        label,
        number,
        value,
    })
}

fn ordinal(text: &str) -> Option<usize> {
    let text = text.trim_matches('#');
    let digits = text.bytes().take_while(u8::is_ascii_digit).count();
    if matches!(&text[digits..], "" | "st" | "nd" | "rd" | "th") {
        text[..digits].parse().ok()
    } else {
        None
    }
}

struct LabeledCase {
    number: Option<usize>,
    name: Option<String>,
    input: Block,
    output: Option<Block>,
    marked_input: bool,
}

impl LabeledCase {
    fn new(header: &Header<'_>, line: &SourceLine<'_>) -> Self {
        let title = (header.label == Label::Case)
            .then(|| header.value.trim())
            .filter(|title| !title.is_empty());
        let name = match (header.number, title) {
            (Some(number), Some(title)) => Some(format!("Case {number} · {title}")),
            (Some(number), None) => Some(format!("Case {number}")),
            (None, Some(title)) => Some(title.to_owned()),
            (None, None) => None,
        };
        let mut input = Block::new(line.number);
        if header.label == Label::Input {
            input.inline(header.value, line);
        }
        Self {
            number: header.number,
            name,
            input,
            output: None,
            marked_input: header.label == Label::Input,
        }
    }

    fn block(&mut self) -> &mut Block {
        self.output.as_mut().unwrap_or(&mut self.input)
    }

    fn check_number(&mut self, header: &Header<'_>, line: usize) -> Result<(), String> {
        if let Some(number) = header.number {
            if self.number.is_some_and(|current| current != number) {
                return Err(at(line, "Input and output refer to different case numbers"));
            }
            self.number = Some(number);
            if self.name.is_none() {
                self.name = Some(format!("Case {number}"));
            }
        }
        Ok(())
    }

    fn finish(self, cases: &mut Vec<TestCase>) -> Result<(), String> {
        let Some(output) = self.output else {
            let line = self.input.line;
            self.input.finish()?;
            return Err(at(line, "This test case is missing its Output section"));
        };
        add_case(cases, self.name, self.input, output)
    }
}

fn parse_labeled(document: &str) -> Result<Vec<TestCase>, String> {
    let mut cases = Vec::new();
    let mut current: Option<LabeledCase> = None;
    for line in lines(document) {
        if let Some(case) = current
            .as_mut()
            .filter(|case| case.output.as_ref().unwrap_or(&case.input).is_fenced())
        {
            case.block().push(&line)?;
            continue;
        }
        let Some(header) = header(line.text) else {
            if let Some(case) = current.as_mut() {
                case.block().push(&line)?;
            }
            continue;
        };
        match header.label {
            Label::Input
                if current.as_ref().is_some_and(|case| {
                    case.output.is_none()
                        && !case.marked_input
                        && matches!(case.input.mode, BlockMode::Start)
                }) =>
            {
                let case = current.as_mut().unwrap();
                case.check_number(&header, line.number)?;
                case.input = Block::new(line.number);
                case.input.inline(header.value, &line);
                case.marked_input = true;
            }
            Label::Case | Label::Input => {
                if let Some(case) = current.take() {
                    case.finish(&mut cases)?;
                }
                current = Some(LabeledCase::new(&header, &line));
            }
            Label::Output => {
                let case = current
                    .as_mut()
                    .ok_or_else(|| at(line.number, "Output is missing its preceding Input"))?;
                if case.output.is_some() {
                    return Err(at(
                        line.number,
                        "Start a new case with an Input or Test Case label before the next Output",
                    ));
                }
                case.check_number(&header, line.number)?;
                let mut output = Block::new(line.number);
                output.inline(header.value, &line);
                case.output = Some(output);
            }
        }
    }
    if let Some(case) = current {
        case.finish(&mut cases)?;
    }
    if cases.is_empty() {
        return Err("No input and output pairs found".into());
    }
    Ok(cases)
}

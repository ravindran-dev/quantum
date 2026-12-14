use crate::editor::{can_open_quote, Document, Language, Position};
use std::{collections::BTreeMap, path::PathBuf};

const MAX_SUGGESTIONS: usize = 8;
const OTHER_FILE_BYTES: usize = 64 * 1024;
const OTHER_BUFFERS_BYTES: usize = 256 * 1024;

pub struct Completion {
    path: PathBuf,
    cursor: Position,
    prefix_len: usize,
    names: Vec<String>,
    selected: usize,
}

impl Completion {
    pub fn preview(&self, document: &Document) -> Option<(&str, &str)> {
        if self.path != document.path || self.cursor != document.cursor {
            return None;
        }
        let (prefix, _) = prefix_at_cursor(document)?;
        let name = &self.names[self.selected];
        if prefix.len() != self.prefix_len {
            return None;
        }
        Some((name, name.strip_prefix(prefix)?))
    }

    pub fn next(&mut self) {
        self.selected = (self.selected + 1) % self.names.len();
    }
}

pub fn identifier_char(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '_' | '$')
}

fn identifier_start(ch: char) -> bool {
    ch.is_alphabetic() || matches!(ch, '_' | '$')
}

fn prefix_at_cursor(document: &Document) -> Option<(&str, &str)> {
    let line = &document.lines[document.cursor.row];
    let (before, after) = line.split_at(document.cursor.byte);
    if document.selection().is_some() || after.starts_with(identifier_char) {
        return None;
    }
    let leading = before.trim_end_matches(identifier_char);
    let prefix = &before[leading.len()..];
    let mut chars = prefix.chars();
    (chars.next().is_some_and(identifier_start) && chars.next().is_some())
        .then_some((prefix, qualifier(leading)))
}

fn qualifier(leading: &str) -> &str {
    let Some(receiver) = leading
        .strip_suffix("::")
        .or_else(|| leading.strip_suffix("->"))
        .or_else(|| leading.strip_suffix('.'))
    else {
        return "";
    };
    let start = receiver
        .trim_end_matches(|ch| identifier_char(ch) || matches!(ch, '.' | ':'))
        .len();
    &leading[start..]
}

pub fn suggest(documents: &[Document], active: usize) -> Option<Completion> {
    let document = documents.get(active)?;
    let language = document.language();
    if !matches!(
        language,
        Language::Cpp | Language::Python | Language::Java | Language::JavaScript | Language::Rust
    ) {
        return None;
    }
    let (prefix, receiver) = prefix_at_cursor(document)?;
    let cursor = document.cursor;
    let mut matches = BTreeMap::new();
    let mut add = |name: &str, rank: (u8, usize)| {
        if name.len() > prefix.len() && name.starts_with(prefix) {
            matches
                .entry(name.to_owned())
                .and_modify(|previous| *previous = rank.min(*previous))
                .or_insert(rank);
        }
    };

    let mut lexer = Lexer::Code;
    for (row, line) in document.lines.iter().enumerate() {
        if row == cursor.row
            && !lexer
                .clone()
                .scan(&line[..cursor.byte], language, |_, _| {})
        {
            return None;
        }
        lexer.scan(line, language, |start, name| {
            if receiver.is_empty() || qualifier(&line[..start]) == receiver {
                add(name, (0_u8, row.abs_diff(cursor.row)));
            }
        });
        lexer.end_line();
    }
    let mut other_bytes = OTHER_BUFFERS_BYTES;
    for (_, other) in documents
        .iter()
        .enumerate()
        .filter(|(index, doc)| *index != active && doc.language() == language)
    {
        if other_bytes == 0 {
            break;
        }
        let mut lexer = Lexer::Code;
        let mut budget = OTHER_FILE_BYTES.min(other_bytes);
        for line in &other.lines {
            let size = line.len() + 1;
            let Some(remaining) = budget.checked_sub(size) else {
                break;
            };
            budget = remaining;
            other_bytes -= size;
            lexer.scan(line, language, |start, name| {
                if receiver.is_empty() || qualifier(&line[..start]) == receiver {
                    add(name, (1, 0));
                }
            });
            lexer.end_line();
        }
    }
    for name in builtins(language, receiver).split_ascii_whitespace() {
        add(name, (2, 0));
    }

    let mut matches: Vec<_> = matches.into_iter().collect();
    matches.sort_unstable_by(|(a, a_rank), (b, b_rank)| {
        (a_rank, a.len(), a).cmp(&(b_rank, b.len(), b))
    });
    let names: Vec<_> = matches
        .into_iter()
        .take(MAX_SUGGESTIONS)
        .map(|(name, _)| name)
        .collect();
    (!names.is_empty()).then(|| Completion {
        path: document.path.clone(),
        cursor,
        prefix_len: prefix.len(),
        names,
        selected: 0,
    })
}

#[derive(Clone, Copy)]
enum Lexer {
    Code,
    Block(usize),
    Quote(&'static str),
}

impl Lexer {
    fn scan(&mut self, line: &str, language: Language, mut visit: impl FnMut(usize, &str)) -> bool {
        let mut i = 0;
        while i < line.len() {
            let rest = &line[i..];
            let ch = rest.chars().next().unwrap();
            let advance = match *self {
                Self::Block(depth) if rest.starts_with("*/") => {
                    *self = if depth == 1 {
                        Self::Code
                    } else {
                        Self::Block(depth - 1)
                    };
                    2
                }
                Self::Block(depth) if language == Language::Rust && rest.starts_with("/*") => {
                    *self = Self::Block(depth + 1);
                    2
                }
                Self::Quote(mark) if rest.starts_with(mark) => {
                    *self = Self::Code;
                    mark.len()
                }
                Self::Quote(_) if ch == '\\' => {
                    1 + rest[1..].chars().next().map_or(0, char::len_utf8)
                }
                Self::Block(_) | Self::Quote(_) => ch.len_utf8(),
                Self::Code if language == Language::Python && ch == '#' => return false,
                Self::Code
                    if language == Language::Cpp && ch == '#' && line[..i].trim().is_empty() =>
                {
                    return false
                }
                Self::Code if language != Language::Python && rest.starts_with("//") => {
                    return false
                }
                Self::Code if language != Language::Python && rest.starts_with("/*") => {
                    *self = Self::Block(1);
                    2
                }
                Self::Code => {
                    if let Some(mark) = quote_mark(rest, &line[..i], language) {
                        *self = Self::Quote(mark);
                        mark.len()
                    } else if identifier_char(ch) {
                        let end = rest.find(|c| !identifier_char(c)).unwrap_or(rest.len());
                        if identifier_start(ch) {
                            visit(i, &rest[..end]);
                        }
                        end
                    } else {
                        ch.len_utf8()
                    }
                }
            };
            i += advance;
        }
        matches!(self, Self::Code)
    }

    fn end_line(&mut self) {
        if matches!(self, Self::Quote("'" | "\"")) {
            *self = Self::Code;
        }
    }
}

fn quote_mark(rest: &str, leading: &str, language: Language) -> Option<&'static str> {
    match rest.chars().next()? {
        '\'' if can_open_quote('\'', leading, language) => {
            Some(if language == Language::Python && rest.starts_with("'''") {
                "'''"
            } else {
                "'"
            })
        }
        '"' => Some(
            if language == Language::Python && rest.starts_with("\"\"\"") {
                "\"\"\""
            } else {
                "\""
            },
        ),
        '`' if language == Language::JavaScript => Some("`"),
        _ => None,
    }
}

fn builtins(language: Language, receiver: &str) -> &'static str {
    match (language, receiver) {
        (Language::Cpp, "" | "std::") => "abs accumulate any_of array begin binary_search cerr cin clamp cout copy count deque distance end endl equal fill find fixed floor gcd getchar getline greater ios ios_base iota is_sorted less lower_bound make_pair make_shared make_tuple make_unique map max max_element min min_element move multiset next_permutation nth_element numeric_limits optional pair partition pow printf priority_queue puts queue reverse scanf set setprecision shared_ptr size_t sort sqrt stable_sort stack stoi stoll string string_view swap to_string transform tuple unique unique_ptr unordered_map unordered_set upper_bound vector",
        (Language::Python, "") => "abs all any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print property range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip Exception False None True ValueError",
        (Language::Java, "") => "ArrayList Arrays Boolean BufferedReader Character Collections Comparator Double File HashMap HashSet Integer List Long Map Math Objects Optional Scanner Set String StringBuilder System Thread",
        (Language::Java, "System.out." | "System.err.") => "print printf println",
        (Language::Java, "System.") => "arraycopy currentTimeMillis err exit getenv getProperty in nanoTime out",
        (Language::JavaScript, "") => "Array BigInt Boolean Date Error Infinity Intl JSON Map Math NaN Number Object Promise Proxy Reflect RegExp Set String Symbol URL WeakMap WeakSet clearInterval clearTimeout console decodeURIComponent encodeURIComponent fetch globalThis isFinite isNaN parseFloat parseInt process queueMicrotask setInterval setTimeout undefined",
        (Language::JavaScript, "console.") => "assert clear debug dir error info log table time timeEnd trace warn",
        (Language::Rust, "") => "Box Clone Copy Debug Default Err From Into Iterator None Ok Option Result Some String Vec assert assert_eq dbg drop eprint eprintln format matches panic print println todo unimplemented unreachable vec",
        (Language::Rust, "std::") => "any borrow cell cmp collections env error ffi fmt fs io iter mem net ops path process rc str sync thread time",
        _ => "",
    }
}

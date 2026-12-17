use crate::editor::Language;
use std::{collections::BTreeSet, path::Path};

pub type ErrorLines = BTreeSet<usize>;

fn row(line: &str) -> Option<usize> {
    line.parse::<usize>().ok()?.checked_sub(1)
}

pub fn compiler_errors(source: &Path, output: &str) -> ErrorLines {
    let source = source.to_string_lossy();
    output
        .lines()
        .filter_map(|line| {
            let location = line.strip_prefix(source.as_ref())?.strip_prefix(':')?;
            let (number, detail) = location.split_once(':')?;
            // GCC and Clang include a column. Javac goes straight to the error.
            let detail = detail.trim_start();
            let detail = detail
                .split_once(':')
                .filter(|(column, _)| {
                    !column.is_empty() && column.bytes().all(|b| b.is_ascii_digit())
                })
                .map_or(detail, |(_, message)| message.trim_start());
            if detail.starts_with("error:") || detail.starts_with("fatal error:") {
                row(number)
            } else {
                None
            }
        })
        .collect()
}

pub fn missing_cpp_brace(code: &str, errors: &ErrorLines) -> Option<(usize, usize)> {
    let lines: Vec<_> = code.lines().collect();
    let indent = |line: &str| line.len() - line.trim_start().len();
    let substantive = |line: &str| !line.trim().is_empty() && !line.trim_start().starts_with("//");
    for &error in errors {
        let Some(line) = lines.get(error) else {
            continue;
        };
        let depth = indent(line);
        let Some(header_row) = lines[..error]
            .iter()
            .rposition(|line| substantive(line) && indent(line) < depth)
        else {
            continue;
        };
        let header = lines[header_row].trim_end();
        let trimmed = header.trim_start();
        let condition = trimmed
            .strip_prefix("if")
            .or_else(|| trimmed.strip_prefix("} else if"));
        if !condition.is_some_and(|rest| rest.trim_start().starts_with('(') && rest.ends_with(')'))
        {
            continue;
        }
        if !lines[header_row + 1..error]
            .iter()
            .any(|line| substantive(line))
        {
            continue;
        }
        let Some((offset, closer)) = lines[error + 1..]
            .iter()
            .enumerate()
            .find(|(_, line)| substantive(line) && indent(line) <= indent(header))
        else {
            continue;
        };
        let closer_row = error + 1 + offset;
        if indent(closer) == indent(header)
            && closer.trim_start().starts_with('}')
            && errors.range(closer_row..).next().is_some()
        {
            let start: usize = code
                .split_inclusive('\n')
                .take(header_row)
                .map(str::len)
                .sum();
            return Some((header_row, start + header.len()));
        }
    }
    None
}

pub fn runtime_errors(
    language: Language,
    source: &Path,
    output: &str,
    java_package: Option<&str>,
) -> ErrorLines {
    let source_path = source.to_string_lossy();
    let location = match language {
        Language::Python => {
            let prefix = format!("File \"{source_path}\", line ");
            // Python prints the most recent frame last.
            output.lines().rev().find_map(|line| {
                let number = line.trim_start().strip_prefix(&prefix)?;
                row(number.split_once(',').map_or(number, |(number, _)| number))
            })
        }
        Language::JavaScript => {
            let syntax_error = output.lines().any(|line| line.starts_with("SyntaxError:"));
            output.lines().find_map(|line| {
                let line = line.trim();
                let location = if let Some(frame) = line.strip_prefix("at ") {
                    frame
                        .rsplit_once(" (")
                        .and_then(|(_, location)| location.strip_suffix(')'))
                        .unwrap_or(frame)
                } else if syntax_error {
                    line
                } else {
                    return None;
                };
                let (path, number) = location.rsplit_once(':')?;
                if matches_js_path(path, source_path.as_ref()) {
                    return row(number);
                }
                let (path, line) = path.rsplit_once(':')?;
                matches_js_path(path, source_path.as_ref())
                    .then(|| row(line))
                    .flatten()
            })
        }
        Language::Java => {
            let stem = source.file_stem().and_then(|stem| stem.to_str());
            let name = source.file_name().and_then(|name| name.to_str());
            stem.zip(name).and_then(|(stem, name)| {
                let class_name = java_package
                    .map_or_else(|| stem.to_owned(), |package| format!("{package}.{stem}"));
                output.lines().find_map(|line| {
                    let frame = line.trim_start().strip_prefix("at ")?;
                    let (method, location) = frame.strip_suffix(')')?.split_once('(')?;
                    let (class, _) = method.rsplit_once('.')?;
                    let class = class.rsplit('/').next()?;
                    if class != class_name
                        && !class
                            .strip_prefix(&class_name)
                            .is_some_and(|rest| rest.starts_with('$'))
                    {
                        return None;
                    }
                    row(location.strip_prefix(name)?.strip_prefix(':')?)
                })
            })
        }
        _ => None,
    };
    location.into_iter().collect()
}

fn matches_js_path(path: &str, source: &str) -> bool {
    let Some(url) = path.strip_prefix("file://") else {
        return path == source;
    };
    let mut bytes = url.bytes();
    let mut decoded = Vec::with_capacity(url.len());
    while let Some(byte) = bytes.next() {
        if byte == b'%' {
            let hex = |byte: Option<u8>| byte.and_then(|b| char::from(b).to_digit(16));
            let (Some(high), Some(low)) = (hex(bytes.next()), hex(bytes.next())) else {
                return false;
            };
            decoded.push((high * 16 + low) as u8);
        } else {
            decoded.push(byte);
        }
    }
    decoded == source.as_bytes()
}

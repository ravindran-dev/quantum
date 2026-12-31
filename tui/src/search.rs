use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

pub const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
pub const MAX_HITS: usize = 300;
pub const MAX_HITS_PER_FILE: usize = 40;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SearchHit {
    pub path: PathBuf,
    pub label: String,
    pub row: Option<usize>,
    pub col: usize,
    pub line_text: String,
    pub context_before: String,
    pub context_after: String,
    pub score: i32,
}

impl SearchHit {
    pub fn right_label(&self) -> String {
        match self.row {
            Some(row) => format!("Line {}", row + 1),
            None => "File".to_owned(),
        }
    }
}

/// Smart-case: case-sensitive only when the query contains an uppercase letter.
pub fn is_smart_case_sensitive(query: &str) -> bool {
    query.chars().any(char::is_uppercase)
}

/// Splits the query on whitespace into non-empty search terms.
pub fn split_terms(query: &str, case_sensitive: bool) -> Vec<String> {
    query
        .split_whitespace()
        .map(|t| {
            if case_sensitive {
                t.to_owned()
            } else {
                t.to_lowercase()
            }
        })
        .collect()
}

/// Returns true if bytes look like a binary file (null byte in first 8 KiB).
pub fn is_binary(bytes: &[u8]) -> bool {
    let check_len = bytes.len().min(8192);
    bytes[..check_len].contains(&0)
}

/// Matches all terms in a line and returns `(first_match_byte_col, score)`.
pub fn match_line(line: &str, terms: &[String], case_sensitive: bool) -> Option<(usize, i32)> {
    if terms.is_empty() {
        return None;
    }
    let hay = if case_sensitive {
        line.to_owned()
    } else {
        line.to_lowercase()
    };
    let mut first_pos: Option<usize> = None;
    let mut prev_pos = 0usize;
    let mut in_order = true;
    let mut score = 100i32;

    for (idx, term) in terms.iter().enumerate() {
        let pos = hay.find(term.as_str())?;
        if idx == 0 {
            first_pos = Some(pos);
        } else if pos < prev_pos {
            in_order = false;
        }
        prev_pos = pos + term.len();

        // Bonus for word boundary start
        let boundary_start = pos == 0
            || !hay[..pos]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_alphanumeric() || c == '_');
        if boundary_start {
            score += 25;
        }
        // Bonus for exact trimmed line match on first term
        if idx == 0 && hay.trim() == term.as_str() {
            score += 60;
        }
    }

    if in_order && terms.len() > 1 {
        score += 30;
    }
    // Prefer shorter, cleaner lines slightly when scores tie
    score -= (line.len().min(200) / 20) as i32;

    // Convert byte offset in lowercased string safely to char/byte offset in original line
    let pos = first_pos.unwrap_or(0);
    let col = if case_sensitive {
        line[..pos.min(line.len())].chars().count()
    } else {
        hay[..pos.min(hay.len())].chars().count()
    };
    Some((col, score))
}

fn match_label(label: &str, terms: &[String], case_sensitive: bool) -> Option<i32> {
    let hay = if case_sensitive {
        label.to_owned()
    } else {
        label.to_lowercase()
    };
    let mut score = 50i32;
    for term in terms {
        let pos = hay.find(term.as_str())?;
        if pos == 0 || hay.as_bytes().get(pos.saturating_sub(1)) == Some(&b'/') {
            score += 20;
        }
    }
    Some(score)
}

/// Searches every matching line in every workspace file (preferring live open
/// buffers over disk content so unsaved edits are immediately searchable).
pub fn search_workspace(
    root: &Path,
    paths: &[PathBuf],
    open_buffers: &HashMap<PathBuf, String>,
    active_path: Option<&Path>,
    raw_query: &str,
    cancel: &AtomicBool,
) -> Vec<SearchHit> {
    let trimmed = raw_query.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let case_sensitive = is_smart_case_sensitive(trimmed);
    let terms = split_terms(trimmed, case_sensitive);
    if terms.is_empty() {
        return Vec::new();
    }

    let mut line_hits: Vec<SearchHit> = Vec::new();
    let mut file_hits: Vec<SearchHit> = Vec::new();

    // Ensure open buffers are searched even if somehow not yet in `paths`
    let mut all_paths: Vec<PathBuf> = Vec::with_capacity(paths.len() + open_buffers.len());
    if let Some(active) = active_path {
        all_paths.push(active.to_path_buf());
    }
    for p in open_buffers.keys() {
        if active_path.is_none_or(|a| a != p.as_path()) {
            all_paths.push(p.clone());
        }
    }
    for p in paths {
        if active_path.is_some_and(|a| a == p.as_path()) || open_buffers.contains_key(p) {
            continue;
        }
        all_paths.push(p.clone());
    }

    for path in all_paths {
        if cancel.load(Ordering::Relaxed) {
            return Vec::new();
        }
        let label = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .into_owned();
        let is_active = active_path.is_some_and(|a| a == path.as_path());
        let is_open = open_buffers.contains_key(&path);
        let boost = if is_active {
            40
        } else if is_open {
            15
        } else {
            0
        };

        if let Some(score) = match_label(&label, &terms, case_sensitive) {
            file_hits.push(SearchHit {
                path: path.clone(),
                label: label.clone(),
                row: None,
                col: 0,
                line_text: String::new(),
                context_before: String::new(),
                context_after: String::new(),
                score: score + boost,
            });
        }

        // Read from live buffer first, otherwise from disk
        let owned_content: Option<String>;
        let text: &str = if let Some(buf) = open_buffers.get(&path) {
            buf.as_str()
        } else {
            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };
            if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
                continue;
            }
            let Ok(bytes) = fs::read(&path) else {
                continue;
            };
            if is_binary(&bytes) {
                continue;
            }
            owned_content = Some(String::from_utf8_lossy(&bytes).into_owned());
            owned_content.as_deref().unwrap_or("")
        };

        let lines: Vec<&str> = text.lines().collect();
        let mut file_count = 0usize;
        for (row, line) in lines.iter().enumerate() {
            if cancel.load(Ordering::Relaxed) {
                return Vec::new();
            }
            if let Some((col, score)) = match_line(line, &terms, case_sensitive) {
                let context_before = row
                    .checked_sub(1)
                    .and_then(|r| lines.get(r))
                    .map(|s| s.trim_end().to_owned())
                    .unwrap_or_default();
                let context_after = lines
                    .get(row + 1)
                    .map(|s| s.trim_end().to_owned())
                    .unwrap_or_default();
                line_hits.push(SearchHit {
                    path: path.clone(),
                    label: label.clone(),
                    row: Some(row),
                    col,
                    line_text: line.trim_end().to_owned(),
                    context_before,
                    context_after,
                    score: score + boost,
                });
                file_count += 1;
                if file_count >= MAX_HITS_PER_FILE {
                    break;
                }
            }
        }
    }

    // Sort line matches by score desc, then label asc, then row asc
    line_hits.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| a.label.cmp(&b.label))
            .then_with(|| a.row.cmp(&b.row))
    });
    file_hits.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.label.cmp(&b.label)));

    // Keep line hits first (they're the most useful!), then filename-only hits
    let mut combined = line_hits;
    if combined.len() < MAX_HITS {
        let remaining = MAX_HITS - combined.len();
        combined.extend(file_hits.into_iter().take(remaining));
    } else {
        combined.truncate(MAX_HITS);
    }
    combined
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_every_matching_line_and_unsaved_buffers() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.cpp");
        let b = dir.path().join("b.py");
        fs::write(&a, "int dp = 0;\nint x = 1;\ndp = dp + 1;\n").unwrap();
        fs::write(&b, "saved = 1\n").unwrap();

        let mut open = HashMap::new();
        open.insert(b.clone(), "def solve():\n    dp = [0] * n\n".to_owned());

        let hits = search_workspace(
            dir.path(),
            &[a.clone(), b.clone()],
            &open,
            Some(&a),
            "dp",
            &AtomicBool::new(false),
        );
        // 2 lines in a.cpp + 1 unsaved line in b.py
        let rows: Vec<(&str, Option<usize>)> = hits
            .iter()
            .map(|h| (h.label.as_str(), h.row))
            .collect();
        assert!(rows.contains(&("a.cpp", Some(0))));
        assert!(rows.contains(&("a.cpp", Some(2))));
        assert!(rows.contains(&("b.py", Some(1))));
    }

    #[test]
    fn smart_case_and_multi_term_matching() {
        assert!(!is_smart_case_sensitive("hello world"));
        assert!(is_smart_case_sensitive("Hello world"));

        let terms = split_terms("solve dp", false);
        assert!(match_line("int solveDP(int n)", &terms, false).is_some());
        assert!(match_line("int solve(int n)", &terms, false).is_none());

        let upper_terms = split_terms("Solve", true);
        assert!(match_line("int solve()", &upper_terms, true).is_none());
        assert!(match_line("int Solve()", &upper_terms, true).is_some());
    }

    #[test]
    fn skips_binary_files_and_keeps_filename_hits() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("data.bin");
        fs::write(&bin, b"needle\0\x01\x02").unwrap();
        let txt = dir.path().join("needle_notes.txt");
        fs::write(&txt, "nothing here\n").unwrap();

        let hits = search_workspace(
            dir.path(),
            &[bin, txt],
            &HashMap::new(),
            None,
            "needle",
            &AtomicBool::new(false),
        );
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].label, "needle_notes.txt");
        assert_eq!(hits[0].row, None);
    }

    #[test]
    fn captures_col_and_surrounding_context() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("main.rs");
        fs::write(&p, "fn a() {}\n    let target = 42;\nfn b() {}\n").unwrap();

        let hits = search_workspace(
            dir.path(),
            &[p],
            &HashMap::new(),
            None,
            "target",
            &AtomicBool::new(false),
        );
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].row, Some(1));
        assert_eq!(hits[0].col, 8);
        assert_eq!(hits[0].context_before, "fn a() {}");
        assert_eq!(hits[0].context_after, "fn b() {}");
    }
}

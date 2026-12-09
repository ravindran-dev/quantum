use crate::text_input::TextInput;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub const PROMPTS: [(&str, &str, bool); 6] = [
    (
        "Debug",
        "Find the likely bugs in this file and explain how to reproduce them.",
        false,
    ),
    (
        "Explain",
        "Explain how this code works and what the main functions do.",
        false,
    ),
    (
        "Fix",
        "Fix the issues in this file while preserving its intended behavior.",
        true,
    ),
    (
        "Optimize",
        "Improve the performance of this file while preserving its behavior.",
        true,
    ),
    (
        "Review",
        "Review this code for correctness, clarity, and edge cases.",
        false,
    ),
    (
        "Big-O",
        "Analyze time and space complexity with Big-O bounds. State your assumptions.",
        false,
    ),
];

#[derive(Default)]
pub struct Chat {
    pub open: bool,
    pub edit: bool,
    pub draft: TextInput,
    pub scroll: usize,
    pub turns: Vec<Turn>,
    pub context: Option<(PathBuf, String)>,
    pub saved_edit: Option<Proposal>,
}

#[derive(Serialize)]
pub struct Message<'a> {
    pub role: &'static str,
    pub text: &'a str,
}

#[derive(PartialEq, Eq)]
pub enum Reply {
    Waiting,
    Complete,
    Failed,
    Stopped,
}

pub struct Turn {
    pub question: String,
    pub file: Option<String>,
    pub edit: bool,
    pub answer: String,
    pub notice: String,
    pub reply: Reply,
    pub saved: bool,
}

#[derive(Clone)]
pub struct Proposal {
    pub path: PathBuf,
    pub original: String,
    pub replacement: String,
    pub edits: Vec<Change>,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub search: String,
    pub replace: String,
    #[serde(skip)]
    pub line: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Patch {
    edits: Vec<Change>,
}

pub fn standalone_edit_json(answer: &str) -> &str {
    let answer = answer.trim();
    answer
        .strip_prefix("```json\n")
        .and_then(|json| json.strip_suffix("\n```"))
        .unwrap_or(answer)
        .trim()
}

fn parse_patch(answer: &str) -> Result<Option<Patch>, String> {
    let mut lines = answer.lines();
    if !lines.by_ref().any(|line| line.trim() == "```quantum-edit") {
        return Ok(serde_json::from_str(standalone_edit_json(answer)).ok());
    }
    let mut json = String::new();
    loop {
        match lines.next() {
            Some(line) if line.trim() == "```" => break,
            Some(line) => {
                json.push_str(line);
                json.push('\n');
            }
            None => {
                return Err("The proposed edit was incomplete. Ask for a smaller change.".into());
            }
        }
    }
    if lines.any(|line| line.trim() == "```quantum-edit") {
        return Err("Ask for a single edit block.".into());
    }
    serde_json::from_str(&json)
        .map(Some)
        .map_err(|_| "The proposed edit could not be read. Ask Quantum AI to retry.".into())
}

impl Proposal {
    pub fn parse(path: PathBuf, original: String, answer: &str) -> Result<Option<Self>, String> {
        let Some(patch) = parse_patch(answer)? else {
            return Ok(None);
        };
        let mut ranges = Vec::new();
        for mut change in patch.edits {
            if change.search == change.replace {
                continue;
            }
            if change
                .replace
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
            {
                return Err("The proposed edit contains invalid text.".into());
            }
            let start = if original.is_empty() && change.search.is_empty() {
                0
            } else {
                // Check overlapping occurrences too, so a match really is unique.
                let start = original
                    .find(&change.search)
                    .filter(|_| !change.search.is_empty())
                    .ok_or("The proposed edit did not match the file. Ask Quantum AI to retry.")?;
                let next = start + original[start..].chars().next().unwrap().len_utf8();
                if original[next..].contains(&change.search) {
                    return Err("The proposed edit matches more than one place. Ask for more context in the edit.".into());
                }
                start
            };
            change.line = original[..start].bytes().filter(|&b| b == b'\n').count() + 1;
            ranges.push((start, start + change.search.len(), change));
        }
        ranges.sort_by_key(|(start, _, _)| *start);
        if ranges.is_empty() {
            return Ok(None);
        }
        let mut replacement = String::new();
        let mut end_of_previous = 0;
        let mut edits = Vec::new();
        for (start, end, change) in ranges {
            if start < end_of_previous || (original.is_empty() && !edits.is_empty()) {
                return Err("The proposed edits overlap. Ask Quantum AI to retry.".into());
            }
            replacement.push_str(&original[end_of_previous..start]);
            replacement.push_str(&change.replace);
            end_of_previous = end;
            edits.push(change);
        }
        replacement.push_str(&original[end_of_previous..]);
        Ok(Some(Self {
            path,
            original,
            replacement,
            edits,
        }))
    }
}

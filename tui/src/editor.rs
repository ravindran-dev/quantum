use std::{
    fs, io,
    path::{Path, PathBuf},
};
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

pub const TAB_SIZE: usize = 4;
const MAX_SOURCE: u64 = 2 * 1024 * 1024;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Position {
    pub row: usize,
    pub byte: usize,
}

#[derive(Debug, Clone)]
struct EditState {
    text: String,
    cursor: Position,
}

pub struct SaveSnapshot {
    pub path: PathBuf,
    previous: String,
    output: String,
    text: String,
}
impl SaveSnapshot {
    pub fn write(self) -> io::Result<Self> {
        if fs::read_to_string(&self.path)? != self.previous {
            return Err(io::Error::other(
                "File changed on disk. Close and reopen it before saving.",
            ));
        }
        atomic_write(&self.path, self.output.as_bytes())?;
        Ok(self)
    }
}

#[derive(Debug)]
pub struct Document {
    pub path: PathBuf,
    pub lines: Vec<String>,
    pub cursor: Position,
    pub anchor: Option<Position>,
    pub top: usize,
    pub left: usize,
    pub dirty: bool,
    saved: String,
    crlf: bool,
    original: String,
    undo: Vec<EditState>,
    redo: Vec<EditState>,
}

impl Document {
    pub fn open(path: PathBuf) -> io::Result<Self> {
        if !path.is_file() || fs::metadata(&path)?.len() > MAX_SOURCE {
            return Err(io::Error::other("Open a text file under 2 MiB"));
        }
        let original = fs::read_to_string(&path)?;
        if original.contains('\0') {
            return Err(io::Error::other("Binary files cannot be edited"));
        }
        let crlf = original.contains("\r\n");
        let saved = original.replace("\r\n", "\n");
        Ok(Self {
            path,
            lines: saved.split('\n').map(str::to_owned).collect(),
            cursor: Position::default(),
            anchor: None,
            top: 0,
            left: 0,
            dirty: false,
            saved,
            crlf,
            original,
            undo: vec![],
            redo: vec![],
        })
    }

    pub fn name(&self) -> String {
        filename(&self.path)
    }
    pub fn text(&self) -> String {
        self.lines.join("\n")
    }
    pub fn language(&self) -> Language {
        Language::of(&self.path)
    }
    pub fn selection(&self) -> Option<(Position, Position)> {
        self.anchor
            .filter(|a| *a != self.cursor)
            .map(|a| (a.min(self.cursor), a.max(self.cursor)))
    }
    pub fn selected_text(&self) -> Option<String> {
        let (start, end) = self.selection()?;
        if start.row == end.row {
            return Some(self.lines[start.row][start.byte..end.byte].to_owned());
        }
        let mut lines = vec![&self.lines[start.row][start.byte..]];
        lines.extend(
            self.lines[start.row + 1..end.row]
                .iter()
                .map(String::as_str),
        );
        lines.push(&self.lines[end.row][..end.byte]);
        Some(lines.join("\n"))
    }
    pub fn refresh_from_disk(&mut self) -> io::Result<Option<String>> {
        let mut refreshed = Self::open(self.path.clone())?;
        if refreshed.original == self.original {
            return Ok(None);
        }
        refreshed.point(self.cursor.row, self.column(), false);
        refreshed.top = self.top;
        refreshed.left = self.left;
        // Keep the pre-handoff buffer available from the TUI's undo history.
        refreshed.undo = std::mem::take(&mut self.undo);
        refreshed.undo.push(EditState {
            text: self.text(),
            cursor: self.cursor,
        });
        let previous = std::mem::replace(self, refreshed).original;
        Ok(Some(previous))
    }
    pub fn prepare_save(&self) -> SaveSnapshot {
        self.prepare_save_text(self.text())
    }
    pub fn prepare_save_text(&self, text: String) -> SaveSnapshot {
        let output = if self.crlf {
            text.replace('\n', "\r\n")
        } else {
            text.clone()
        };
        SaveSnapshot {
            path: self.path.clone(),
            previous: self.original.clone(),
            output,
            text,
        }
    }
    pub fn saved(&mut self, snapshot: SaveSnapshot) -> String {
        self.original = snapshot.output;
        self.saved = snapshot.text;
        self.update_dirty();
        snapshot.previous
    }
    #[cfg(test)]
    pub fn save(&mut self) -> io::Result<String> {
        let snapshot = self.prepare_save().write()?;
        Ok(self.saved(snapshot))
    }
    fn checkpoint(&mut self) {
        self.undo.push(EditState {
            text: self.text(),
            cursor: self.cursor,
        });
        if self.undo.len() > 128 {
            self.undo.remove(0);
        }
        self.redo.clear();
    }
    pub fn undo(&mut self, redo: bool) {
        let current = EditState {
            text: self.text(),
            cursor: self.cursor,
        };
        let state = if redo {
            self.redo.pop().inspect(|_| self.undo.push(current))
        } else {
            self.undo.pop().inspect(|_| self.redo.push(current))
        };
        if let Some(state) = state {
            self.lines = state.text.split('\n').map(str::to_owned).collect();
            self.cursor = state.cursor;
            self.anchor = None;
            self.dirty = state.text != self.saved;
        }
    }
    fn update_dirty(&mut self) {
        self.dirty = !self
            .lines
            .iter()
            .map(String::as_str)
            .eq(self.saved.split('\n'));
    }
    pub fn insert(&mut self, value: &str) {
        self.checkpoint();
        self.replace_range(value);
        self.update_dirty();
    }
    pub fn replace_all(&mut self, value: &str) {
        self.checkpoint();
        self.lines = value.split('\n').map(str::to_owned).collect();
        self.cursor = Position::default();
        self.anchor = None;
        self.top = 0;
        self.left = 0;
        self.update_dirty();
    }
    fn replace_range(&mut self, value: &str) {
        let (start, end) = self.selection().unwrap_or((self.cursor, self.cursor));
        let value = value.replace("\r\n", "\n").replace('\r', "\n");
        let insert: Vec<_> = value.split('\n').collect();
        let before = &self.lines[start.row][..start.byte];
        let after = &self.lines[end.row][end.byte..];
        let mut replacement = vec![format!("{before}{}", insert[0])];
        replacement.extend(insert[1..].iter().map(|line| (*line).to_owned()));
        let row = start.row + replacement.len() - 1;
        let last = replacement.last_mut().unwrap();
        let cursor = Position {
            row,
            byte: last.len(),
        };
        replacement.last_mut().unwrap().push_str(after);
        self.lines.splice(start.row..=end.row, replacement);
        self.cursor = cursor;
        self.anchor = None;
    }
    pub fn erase(&mut self, backward: bool) {
        if self.selection().is_some() {
            self.insert("");
            return;
        }
        let old = self.cursor;
        self.horizontal(if backward { -1 } else { 1 }, true);
        if self.cursor != old {
            self.insert("");
        } else {
            self.anchor = None;
        }
    }
    fn select_motion(&mut self, selecting: bool) {
        if selecting {
            self.anchor.get_or_insert(self.cursor);
        } else {
            self.anchor = None;
        }
    }
    pub fn horizontal(&mut self, delta: isize, selecting: bool) {
        self.select_motion(selecting);
        let p = &mut self.cursor;
        let line = &self.lines[p.row];
        if delta < 0 {
            if p.byte > 0 {
                p.byte = line[..p.byte]
                    .grapheme_indices(true)
                    .next_back()
                    .map_or(0, |(i, _)| i);
            } else if p.row > 0 {
                p.row -= 1;
                p.byte = self.lines[p.row].len();
            }
        } else if p.byte < line.len() {
            p.byte += line[p.byte..].graphemes(true).next().unwrap().len();
        } else if p.row + 1 < self.lines.len() {
            p.row += 1;
            p.byte = 0;
        }
    }
    pub fn vertical(&mut self, delta: isize, selecting: bool) {
        self.select_motion(selecting);
        let col = self.column();
        self.cursor.row = self
            .cursor
            .row
            .saturating_add_signed(delta)
            .min(self.lines.len() - 1);
        self.cursor.byte = byte_at_col(&self.lines[self.cursor.row], col);
    }
    pub fn edge(&mut self, end: bool, selecting: bool) {
        self.select_motion(selecting);
        self.cursor.byte = if end {
            self.lines[self.cursor.row].len()
        } else {
            0
        };
    }
    pub fn point(&mut self, row: usize, col: usize, selecting: bool) {
        self.select_motion(selecting);
        let row = row.min(self.lines.len() - 1);
        self.cursor = Position {
            row,
            byte: byte_at_col(&self.lines[row], col),
        };
    }
    pub fn column(&self) -> usize {
        cells(&self.lines[self.cursor.row][..self.cursor.byte])
    }
    pub fn ensure_visible(&mut self, width: usize, height: usize) {
        let col = self.column();
        let height = height.max(1);
        let width = width.max(1);
        let vertical_margin = 8.min(height.saturating_sub(1) / 2);
        let horizontal_margin = 8.min(width.saturating_sub(1) / 2);
        let max_top = self.lines.len().saturating_sub(height);
        let lower = (self.cursor.row + vertical_margin + 1)
            .saturating_sub(height)
            .min(max_top);
        let upper = self.cursor.row.saturating_sub(vertical_margin).min(max_top);
        self.top = self.top.clamp(lower, upper.max(lower));
        let max_left = (cells(&self.lines[self.cursor.row]) + 1).saturating_sub(width);
        let lower = (col + horizontal_margin + 1)
            .saturating_sub(width)
            .min(max_left);
        let upper = col.saturating_sub(horizontal_margin).min(max_left);
        self.left = self.left.clamp(lower, upper.max(lower));
    }
}

pub fn cells(text: &str) -> usize {
    text.graphemes(true)
        .fold(0, |col, g| col + glyph_width(g, col))
}
pub fn glyph_width(grapheme: &str, col: usize) -> usize {
    if grapheme == "\t" {
        TAB_SIZE - col % TAB_SIZE
    } else if grapheme.chars().any(char::is_control) {
        1
    } else {
        UnicodeWidthStr::width(grapheme)
    }
}
pub fn byte_at_col(line: &str, target: usize) -> usize {
    let mut col = 0;
    for (byte, glyph) in line.grapheme_indices(true) {
        col += glyph_width(glyph, col);
        if col > target {
            return byte;
        }
    }
    line.len()
}
pub fn filename(path: &Path) -> String {
    path.file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .chars()
        .map(|c| if c.is_control() { '�' } else { c })
        .collect()
}
pub fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    use std::io::Write;
    let mut temp = tempfile::NamedTempFile::new_in(
        path.parent()
            .ok_or_else(|| io::Error::other("Missing parent directory"))?,
    )?;
    if let Ok(meta) = fs::metadata(path) {
        temp.as_file().set_permissions(meta.permissions())?;
    }
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    temp.persist(path)?;
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Language {
    Cpp,
    Python,
    Java,
    JavaScript,
    Rust,
    Json,
    Markdown,
    Text,
}
impl Language {
    pub fn of(path: &Path) -> Self {
        match path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str()
        {
            "cpp" | "cc" | "cxx" | "c++" | "h" | "hpp" => Self::Cpp,
            "py" => Self::Python,
            "java" => Self::Java,
            "js" | "mjs" | "cjs" => Self::JavaScript,
            "rs" => Self::Rust,
            "json" => Self::Json,
            "md" => Self::Markdown,
            _ => Self::Text,
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Self::Cpp => "C++17",
            Self::Python => "Python",
            Self::Java => "Java",
            Self::JavaScript => "JavaScript",
            Self::Rust => "Rust",
            Self::Json => "JSON",
            Self::Markdown => "Markdown",
            Self::Text => "Plain text",
        }
    }
    pub fn icon(self) -> &'static str {
        match self {
            Self::Cpp => "C++",
            Self::Python => "PY",
            Self::Java => "JV",
            Self::JavaScript => "JS",
            Self::Rust => "RS",
            Self::Json => "{}",
            Self::Markdown => "MD",
            Self::Text => "··",
        }
    }
    pub fn api(self) -> &'static str {
        match self {
            Self::Cpp => "cpp",
            Self::Python => "python",
            Self::Java => "java",
            Self::JavaScript => "javascript",
            Self::Rust => "rust",
            Self::Json => "json",
            Self::Markdown => "markdown",
            Self::Text => "text",
        }
    }
}

use crate::editor::{byte_at_col, glyph_width, next_grapheme_boundary};
use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
use std::ops::Range;
use unicode_segmentation::UnicodeSegmentation;

#[derive(Default)]
pub struct TextInput {
    text: String,
    cursor: usize,
    anchor: Option<usize>,
    goal_column: Option<usize>,
    top: usize,
    scrolled: bool,
    limit: Option<usize>,
}

pub struct InputView<'a> {
    pub rows: Vec<(usize, &'a str)>,
    pub caret: Option<(u16, u16)>,
    pub selection: Option<Range<usize>>,
}

impl TextInput {
    pub fn with_limit(limit: usize) -> Self {
        Self {
            limit: Some(limit),
            ..Self::default()
        }
    }

    pub fn text(&self) -> &str {
        &self.text
    }

    pub fn clear(&mut self) {
        *self = Self {
            limit: self.limit,
            ..Self::default()
        };
    }

    fn selection(&self) -> Option<Range<usize>> {
        self.anchor
            .filter(|&start| start != self.cursor)
            .map(|start| start.min(self.cursor)..start.max(self.cursor))
    }

    pub fn selected(&self) -> Option<&str> {
        self.selection().map(|range| &self.text[range])
    }

    pub fn cut(&mut self) -> Option<String> {
        let selected = self.selected()?.to_owned();
        self.insert("");
        Some(selected)
    }

    pub fn insert(&mut self, text: &str) {
        let range = self.selection().unwrap_or(self.cursor..self.cursor);
        self.replace(range, text);
    }

    pub fn can_insert(&self, text: &str) -> bool {
        let selected = self.selection().map_or(0, |range| range.len());
        self.limit
            .is_none_or(|limit| self.text.len() - selected + text.len() <= limit)
    }

    pub fn append(&mut self, text: &str) {
        let end = self.text.len();
        self.replace(end..end, text);
    }

    fn replace(&mut self, range: Range<usize>, text: &str) {
        if self
            .limit
            .is_some_and(|limit| self.text.len() - range.len() + text.len() > limit)
        {
            return;
        }
        let cursor = range.start + text.len();
        self.text.replace_range(range, text);
        // Inserting or removing text can join graphemes at the edit boundary.
        let cursor = next_grapheme_boundary(&self.text, cursor);
        self.move_to(cursor, false);
    }

    fn move_to(&mut self, cursor: usize, select: bool) {
        if select {
            self.anchor.get_or_insert(self.cursor);
        } else {
            self.anchor = None;
        }
        self.cursor = cursor;
        self.goal_column = None;
        self.scrolled = false;
    }

    fn adjacent(&self, right: bool) -> usize {
        if right {
            self.cursor
                + self.text[self.cursor..]
                    .graphemes(true)
                    .next()
                    .map_or(0, str::len)
        } else {
            self.text[..self.cursor]
                .grapheme_indices(true)
                .next_back()
                .map_or(0, |(byte, _)| byte)
        }
    }

    fn vertical(&mut self, width: u16, direction: isize, select: bool) {
        let layout = Layout::new(&self.text, width);
        let (row, column) = layout.location(self.cursor);
        let column = self.goal_column.unwrap_or(column);
        let next = row
            .saturating_add_signed(direction)
            .min(layout.rows.len() - 1);
        if next != row {
            self.move_to(layout.byte_at(next, column), select);
        } else {
            self.move_to(self.cursor, select);
        }
        self.goal_column = Some(column);
    }

    pub fn key(&mut self, key: KeyEvent, width: u16) {
        let shift = key.modifiers.contains(KeyModifiers::SHIFT);
        let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
        match key.code {
            KeyCode::Char('a' | 'A') if ctrl => {
                self.move_to(0, false);
                self.move_to(self.text.len(), true);
            }
            KeyCode::Char(ch)
                if !key
                    .modifiers
                    .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT)
                    && !ch.is_control() =>
            {
                self.insert(ch.encode_utf8(&mut [0; 4]));
            }
            KeyCode::Left | KeyCode::Right => {
                let right = key.code == KeyCode::Right;
                let cursor = if let Some(range) = self.selection().filter(|_| !shift) {
                    if right {
                        range.end
                    } else {
                        range.start
                    }
                } else {
                    self.adjacent(right)
                };
                self.move_to(cursor, shift);
            }
            KeyCode::Up => self.vertical(width, -1, shift),
            KeyCode::Down => self.vertical(width, 1, shift),
            KeyCode::Home => {
                let cursor = if ctrl {
                    0
                } else {
                    self.text[..self.cursor]
                        .rfind(['\r', '\n'])
                        .map_or(0, |pos| pos + 1)
                };
                self.move_to(cursor, shift);
            }
            KeyCode::End => {
                let cursor = if ctrl {
                    self.text.len()
                } else {
                    self.text[self.cursor..]
                        .find(['\r', '\n'])
                        .map_or(self.text.len(), |pos| self.cursor + pos)
                };
                self.move_to(cursor, shift);
            }
            KeyCode::Backspace | KeyCode::Delete => {
                let cursor = self.adjacent(key.code == KeyCode::Delete);
                let range = self
                    .selection()
                    .unwrap_or(cursor.min(self.cursor)..cursor.max(self.cursor));
                self.replace(range, "");
            }
            _ => {}
        }
    }

    pub fn scroll(&mut self, amount: isize) {
        self.top = self.top.saturating_add_signed(amount);
        self.scrolled = true;
    }

    pub fn point(&mut self, width: u16, row: usize, column: usize, select: bool) {
        let layout = Layout::new(&self.text, width);
        self.move_to(layout.byte_at(self.top + row, column), select);
    }

    pub fn view(&mut self, width: u16, height: u16) -> InputView<'_> {
        let layout = Layout::new(&self.text, width);
        let height = usize::from(height);
        let (row, col) = layout.location(self.cursor);
        self.top = self.top.min(layout.rows.len().saturating_sub(height));
        if !self.scrolled && height != 0 {
            self.top = self.top.clamp((row + 1).saturating_sub(height), row);
        }
        let caret = row
            .checked_sub(self.top)
            .filter(|offset| *offset < height)
            .map(|offset| {
                (
                    col.min(usize::from(width.saturating_sub(1))) as u16,
                    offset as u16,
                )
            });
        let rows = layout
            .rows
            .iter()
            .skip(self.top)
            .take(height)
            .map(|range| (range.start, &self.text[range.clone()]))
            .collect();
        InputView {
            rows,
            caret,
            selection: self.selection(),
        }
    }
}

struct Layout<'a> {
    rows: Vec<Range<usize>>,
    text: &'a str,
}

impl<'a> Layout<'a> {
    fn new(text: &'a str, width: u16) -> Self {
        let width = usize::from(width.max(1));
        let mut rows = Vec::new();
        let mut start = 0;
        let mut column = 0;
        for (byte, glyph) in text.grapheme_indices(true) {
            if matches!(glyph, "\n" | "\r\n" | "\r") {
                rows.push(start..byte);
                start = byte + glyph.len();
                column = 0;
                continue;
            }
            if column > 0 && column + glyph_width(glyph, column) > width {
                rows.push(start..byte);
                start = byte;
                column = 0;
            }
            column += glyph_width(glyph, column);
        }
        rows.push(start..text.len());
        if column >= width {
            rows.push(text.len()..text.len());
        }
        Self { rows, text }
    }

    fn location(&self, byte: usize) -> (usize, usize) {
        let row = self.rows.partition_point(|range| range.start <= byte) - 1;
        let column = self.text[self.rows[row].start..byte]
            .graphemes(true)
            .fold(0, |col, glyph| col + glyph_width(glyph, col));
        (row, column)
    }

    fn byte_at(&self, row: usize, column: usize) -> usize {
        let Some(range) = self.rows.get(row) else {
            return self.text.len();
        };
        let line = &self.text[range.clone()];
        let offset = byte_at_col(line, column);
        if offset == line.len()
            && self
                .rows
                .get(row + 1)
                .is_some_and(|next| next.start == range.end)
        {
            // The boundary at the end of a soft wrap belongs to the next row.
            return range.start
                + line
                    .grapheme_indices(true)
                    .next_back()
                    .map_or(0, |(byte, _)| byte);
        }
        range.start + offset
    }
}

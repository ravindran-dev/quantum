use super::{clean, read_clipboard, remap_path, App, Confirm, Dialog, Focus, K, M};
use crate::{
    editor::Language,
    jobs::RunRequest,
    test_cases::{CaseAction, CaseEditor, Detail, RunMode, TestCase, MAX_CASES},
};
use crossterm::event::{KeyEvent, MouseButton, MouseEvent, MouseEventKind};
use std::{io, path::Path};

impl App {
    pub(super) fn follow_test_case_source(&mut self) {
        if !self.cases.open
            || self.cases.running()
            || self.cases.editor.is_some()
            || self.overlay.is_some()
        {
            return;
        }
        let Some(path) = self.doc().map(|doc| &doc.path) else {
            self.cases.open = false;
            if self.focus == Focus::Tests {
                self.focus = Focus::Editor;
            }
            return;
        };
        if self.cases.path.as_ref() != Some(path) {
            let path = path.clone();
            match self.ws.cases.load(&path) {
                Ok(cases) => self.cases.switch(path, cases),
                Err(error) => {
                    self.cases.open = false;
                    if self.focus == Focus::Tests {
                        self.focus = Focus::Editor;
                    }
                    self.tell(format!("Could not load test cases. {error}"), true);
                }
            }
        }
    }

    pub(super) fn test_case_destination(&self, path: &Path) -> bool {
        self.cases.path.as_deref() != Some(path)
            && matches!(
                Language::of(path),
                Language::Cpp | Language::Python | Language::Java | Language::JavaScript
            )
    }

    pub(super) fn move_test_cases(&mut self, destination: &Path) {
        let Some(source) = self.cases.path.clone() else {
            return;
        };
        let count = self.cases.cases.len();
        let result = self.ws.valid_path(destination).and_then(|path| {
            if !path.is_file() || !self.test_case_destination(&path) {
                return Err(io::Error::other("Choose another runnable source file"));
            }
            let cases = self
                .ws
                .cases
                .move_cases(&source, &path, &self.cases.cases)?;
            Ok((path, cases))
        });
        match result {
            Ok((path, cases)) => match self.opened(&path) {
                Ok(()) => {
                    let first_moved = cases.len() - count;
                    self.cases.switch(path, cases);
                    self.cases.select(first_moved);
                    self.focus = Focus::Tests;
                    self.tell(format!("Moved {count} test cases"), false);
                }
                Err(error) => {
                    self.cases.switch(source, Vec::new());
                    self.tell(
                        format!("Moved {count} cases. Could not open destination. {error}"),
                        true,
                    );
                }
            },
            Err(error) => self.tell(error.to_string(), true),
        }
    }

    pub(super) fn toggle_test_cases(&mut self) {
        let Some(path) = self.doc().map(|doc| doc.path.clone()) else {
            self.tell("Open a source file first", true);
            return;
        };
        let same = self.cases.path.as_ref() == Some(&path);
        if self.cases.open && self.focus == Focus::Tests && (same || self.cases.running()) {
            self.cases.open = false;
            self.focus = Focus::Editor;
            return;
        }
        if !self.cases.running() && (!self.cases.open || !same) {
            match self.ws.cases.load(&path) {
                Ok(cases) if !same || cases != self.cases.cases => self.cases.switch(path, cases),
                Ok(_) => {}
                Err(error) => {
                    self.tell(format!("Could not load test cases. {error}"), true);
                    return;
                }
            }
        }
        self.cases.open = true;
        self.focus = Focus::Tests;
    }

    pub(super) fn rename_test_cases(&mut self, old: &Path, new: &Path) -> io::Result<()> {
        self.ws.cases.rename(old, new)?;
        if let Some(path) = &mut self.cases.path {
            remap_path(path, old, new);
        }
        Ok(())
    }

    pub(super) fn test_case_key(&mut self, key: KeyEvent) {
        if !key.modifiers.is_empty() {
            return;
        }
        let action = match key.code {
            K::Char('n') => CaseAction::New,
            K::Char('e') | K::Enter => CaseAction::Edit,
            K::Char('d') => CaseAction::Duplicate,
            K::Char('x') | K::Delete => CaseAction::Delete,
            K::Char('m') => CaseAction::Move,
            K::Char('a') => CaseAction::Run(RunMode::All),
            K::Char('r') => CaseAction::Run(RunMode::Selected),
            K::Char('f') => CaseAction::Run(RunMode::Failed),
            K::Up | K::Char('k') => {
                self.cases.select(self.cases.selected.saturating_sub(1));
                return;
            }
            K::Down | K::Char('j') => {
                self.cases.select(self.cases.selected + 1);
                return;
            }
            K::PageUp => {
                self.cases.scroll = self.cases.scroll.saturating_sub(6);
                return;
            }
            K::PageDown => {
                self.cases.scroll = self.cases.scroll.saturating_add(6);
                return;
            }
            K::Home => {
                self.cases.scroll = 0;
                return;
            }
            K::End => {
                self.cases.scroll = usize::MAX;
                return;
            }
            K::Char(digit @ '1'..='5') => {
                self.cases.detail = Detail::TABS[usize::from(digit as u8 - b'1')].0;
                self.cases.scroll = 0;
                return;
            }
            K::Esc => {
                self.focus = Focus::Editor;
                return;
            }
            _ => return,
        };
        self.case_action(action);
    }

    fn case_action(&mut self, action: CaseAction) {
        if matches!(action, CaseAction::Stop) {
            self.cases.stop();
            return;
        }
        if self.cases.running() {
            self.tell("Stop the current test run first", false);
            return;
        }
        if let CaseAction::Run(mode) = action {
            self.run_test_cases(mode);
            return;
        }
        if matches!(action, CaseAction::Move) {
            if self.cases.cases.is_empty() {
                self.tell("Add a test case first", false);
            } else {
                self.overlay(Dialog::MoveCases);
            }
            return;
        }
        if matches!(action, CaseAction::New | CaseAction::Duplicate)
            && self.cases.cases.len() >= MAX_CASES
        {
            self.tell(
                format!("This file already has {MAX_CASES} test cases"),
                true,
            );
            return;
        }
        let id = self.cases.new_id();
        if matches!(action, CaseAction::New) {
            self.cases.editor = Some(CaseEditor::new(id, &format!("Case {id}"), "", "", false));
            return;
        }
        let Some(case) = self.cases.current() else {
            return;
        };
        match action {
            CaseAction::Edit => {
                self.cases.editor = Some(CaseEditor::new(
                    case.id,
                    &case.name,
                    &case.input,
                    &case.expected,
                    case.exact,
                ));
            }
            CaseAction::Duplicate => {
                self.cases.editor = Some(CaseEditor::new(
                    id,
                    &format!("{} copy", case.name),
                    &case.input,
                    &case.expected,
                    case.exact,
                ));
            }
            CaseAction::Delete => self.overlay(Dialog::Confirm(Confirm::DeleteCase(case.id))),
            CaseAction::New | CaseAction::Move | CaseAction::Stop | CaseAction::Run(_) => {
                unreachable!()
            }
        }
    }

    fn run_test_cases(&mut self, mode: RunMode) {
        if self.job.is_some() {
            self.tell("Stop the current program run first", false);
            return;
        }
        let Some((path, doc)) = self.cases.path.as_ref().and_then(|path| {
            self.docs
                .iter()
                .find(|doc| &doc.path == path)
                .map(|doc| (path, doc))
        }) else {
            self.tell("Open the source file to run its tests", true);
            return;
        };
        let request = RunRequest {
            workspace: self.ws.root.clone(),
            path: path.clone(),
            code: doc.text(),
            input: String::new(),
            language: doc.language(),
        };
        if let Err(error) = self.cases.run(request, mode) {
            self.tell(error, false);
        }
    }

    fn save_case_list(&self, cases: &[TestCase]) -> io::Result<()> {
        let path = self
            .cases
            .path
            .as_deref()
            .ok_or_else(|| io::Error::other("Open a source file first"))?;
        self.ws.cases.save(path, &self.cases.cases, cases.to_vec())
    }

    fn save_test_case(&mut self) {
        let Some(draft) = self.cases.editor.as_ref() else {
            return;
        };
        let case = draft.to_case();
        let id = case.id;
        let mut cases = self.cases.cases.clone();
        let selected = if let Some(index) = cases.iter().position(|previous| previous.id == id) {
            cases[index] = case;
            index
        } else {
            cases.push(case);
            cases.len() - 1
        };
        if cases != self.cases.cases {
            if let Err(error) = self.save_case_list(&cases) {
                self.tell(error.to_string(), true);
                return;
            }
            self.cases.cases = cases;
            self.cases.changed(id, false);
        }
        self.cases.select(selected);
        self.cases.editor = None;
        self.tell("Test case saved", false);
    }

    pub(super) fn remove_test_case(&mut self, id: u64) {
        let mut cases = self.cases.cases.clone();
        cases.retain(|case| case.id != id);
        match self.save_case_list(&cases) {
            Ok(()) => {
                self.cases.cases = cases;
                self.cases.select(self.cases.selected);
                self.cases.changed(id, true);
            }
            Err(error) => self.tell(error.to_string(), true),
        }
    }

    pub(super) fn paste_test_case(&mut self, text: &str) {
        let Some(editor) = &mut self.cases.editor else {
            return;
        };
        let text = if editor.active == 0 {
            clean(text).replace(['\n', '\t'], " ")
        } else {
            text.chars()
                .filter(|c| !c.is_control() || matches!(c, '\r' | '\n' | '\t'))
                .collect()
        };
        if editor.fields[editor.active].can_insert(&text) {
            editor.fields[editor.active].insert(&text);
        } else {
            self.tell("This test field would exceed its size limit", true);
        }
    }

    pub(super) fn test_case_editor_key(&mut self, key: KeyEvent) {
        if key.modifiers.contains(M::CONTROL) {
            match key.code {
                K::Char('s' | 'S') => {
                    self.save_test_case();
                    return;
                }
                K::Char('v' | 'V') => {
                    let text = read_clipboard().unwrap_or_else(|| self.clipboard.clone());
                    self.paste_test_case(&text);
                    return;
                }
                K::Char('c' | 'C' | 'x' | 'X') => {
                    let editor = self.cases.editor.as_mut().unwrap();
                    let field = &mut editor.fields[editor.active];
                    let text = if matches!(key.code, K::Char('x' | 'X')) {
                        field.cut()
                    } else {
                        field.selected().map(str::to_owned)
                    };
                    self.copy_value(text);
                    return;
                }
                _ => {}
            }
        }
        let editor = self.cases.editor.as_mut().unwrap();
        match key.code {
            K::Esc => self.cases.editor = None,
            K::Tab => editor.active = (editor.active + 1) % editor.fields.len(),
            K::BackTab => {
                editor.active = (editor.active + editor.fields.len() - 1) % editor.fields.len()
            }
            K::Enter if editor.active == 0 => editor.active = 1,
            K::Enter => editor.fields[editor.active].insert("\n"),
            K::Char('m') if key.modifiers == M::ALT => editor.exact = !editor.exact,
            K::PageUp => editor.fields[editor.active].scroll(-4),
            K::PageDown => editor.fields[editor.active].scroll(4),
            _ => editor.fields[editor.active]
                .key(key, self.hits.case_fields[editor.active].width.max(1)),
        }
    }

    pub(super) fn test_cases_mouse(&mut self, event: MouseEvent) -> bool {
        let has = |rect: ratatui::layout::Rect| {
            event.column >= rect.x
                && event.column < rect.right()
                && event.row >= rect.y
                && event.row < rect.bottom()
        };
        let down = event.kind == MouseEventKind::Down(MouseButton::Left);
        let delta = match event.kind {
            MouseEventKind::ScrollUp => -3,
            MouseEventKind::ScrollDown => 3,
            _ => 0,
        };
        if let Some(editor) = &mut self.cases.editor {
            if let Some((index, rect)) = self
                .hits
                .case_fields
                .iter()
                .enumerate()
                .find(|(_, rect)| has(**rect))
            {
                if down {
                    editor.active = index;
                    editor.fields[index].point(
                        rect.width,
                        usize::from(event.row - rect.y),
                        usize::from(event.column - rect.x),
                        event.modifiers.contains(M::SHIFT),
                    );
                } else if delta != 0 {
                    editor.fields[index].scroll(delta);
                }
            }
            return true;
        }
        if !has(self.hits.case_panel) {
            return false;
        }
        if down {
            self.focus = Focus::Tests;
            if let Some((action, _)) = self
                .hits
                .case_actions
                .iter()
                .find(|(_, rect)| has(*rect))
                .copied()
            {
                self.case_action(action);
            } else if let Some((index, _)) = self.hits.case_rows.iter().find(|(_, rect)| has(*rect))
            {
                self.cases.select(*index);
            } else if let Some((detail, _)) =
                self.hits.case_details.iter().find(|(_, rect)| has(*rect))
            {
                self.cases.detail = *detail;
                self.cases.scroll = 0;
            }
        } else if delta != 0 {
            if self.hits.case_rows.iter().any(|(_, rect)| has(*rect)) {
                self.cases
                    .select(self.cases.selected.saturating_add_signed(delta));
            } else {
                self.cases.scroll = self.cases.scroll.saturating_add_signed(delta);
            }
        }
        true
    }
}

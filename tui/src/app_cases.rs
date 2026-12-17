use super::{
    clean, matches_query, read_clipboard, remap_path, App, CaseImport, Choice, Confirm, Dialog,
    Focus, PopupAction, K, M,
};
use crate::{
    case_import,
    editor::Language,
    jobs::RunRequest,
    test_cases::{CaseAction, CaseEditor, Detail, RunMode, TestCase, MAX_CASES},
};
use crossterm::event::{KeyEvent, MouseButton, MouseEvent, MouseEventKind};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
};

impl App {
    pub(super) fn start_case_import(&mut self) {
        let Some(doc) = self.doc() else {
            self.tell("Open the program that should receive the test cases", true);
            return;
        };
        if !runnable(&doc.path) {
            self.tell(
                "Open a C++, Python, Java, or JavaScript file to receive the cases",
                true,
            );
            return;
        }
        if self.cases.running() {
            self.tell("Wait for the current test suite to finish", false);
            return;
        }
        let target = doc.path.clone();
        let mut files: Vec<_> = self
            .ws
            .index
            .iter()
            .filter(|path| case_import::markdown(path))
            .cloned()
            .collect();
        if let Some(home) = env::var_os("HOME") {
            if let Ok(downloads) = fs::read_dir(PathBuf::from(home).join("Downloads")) {
                files.extend(
                    downloads
                        .filter_map(Result::ok)
                        .map(|entry| entry.path())
                        .filter(|path| case_import::markdown(path) && path.is_file()),
                );
            }
        }
        files.sort();
        files.dedup();
        self.overlay(Dialog::ImportCases { target, files });
    }

    pub(super) fn case_import_choices(&self, files: &[PathBuf], query: &str) -> Vec<Choice> {
        let query = query.trim();
        let home = env::var_os("HOME").map(PathBuf::from);
        let resolve = if let Some(tail) = query.strip_prefix("~/") {
            home.as_ref().map(|dir| dir.join(tail))
        } else {
            Some(self.ws.root.join(query))
        };
        let typed = resolve.filter(|path| case_import::markdown(path));
        let lower = query.to_lowercase();
        let choice = |path: &Path| {
            let label = home
                .as_ref()
                .and_then(|dir| path.strip_prefix(dir).ok())
                .filter(|_| !path.starts_with(&self.ws.root))
                .map_or_else(
                    || self.ws.path_label(path),
                    |tail| format!("~/{}", tail.display()),
                );
            Choice {
                label,
                right: String::new(),
                action: PopupAction::ImportCases(path.to_owned()),
            }
        };
        let explicit = typed.as_ref().filter(|path| path.is_file());
        let mut choices: Vec<_> = explicit.into_iter().map(|path| choice(path)).collect();
        choices.extend(
            files
                .iter()
                .filter(|path| Some(*path) != explicit)
                .filter_map(|path| {
                    let found = choice(path);
                    matches_query(&found.label, &lower).then_some(found)
                })
                .take(120),
        );
        if choices.is_empty() {
            if let Some(path) = typed {
                choices.push(choice(&path));
            }
        }
        choices
    }

    pub(super) fn preview_case_import(&mut self, document: PathBuf, target: PathBuf) {
        match case_import::read(&document) {
            Ok(cases) => self.overlay(Dialog::ReviewCaseImport(CaseImport {
                document,
                target,
                cases,
                expected: false,
                scroll: 0,
                error: None,
            })),
            Err(error) => self.overlay(Dialog::Message(format!(
                "Could not import test cases. {error}"
            ))),
        }
    }

    pub(super) fn case_import_review_key(&mut self, key: KeyEvent) {
        let overlay = self.overlay.as_mut().unwrap();
        let Dialog::ReviewCaseImport(review) = &mut overlay.dialog else {
            return;
        };
        match key.code {
            K::Esc => self.overlay = None,
            K::Up | K::Down => {
                overlay.selected = if key.code == K::Up {
                    overlay.selected.saturating_sub(1)
                } else {
                    (overlay.selected + 1).min(review.cases.len() - 1)
                };
                review.scroll = 0;
            }
            K::Left | K::Char('1') => {
                review.expected = false;
                review.scroll = 0;
            }
            K::Right | K::Char('2') => {
                review.expected = true;
                review.scroll = 0;
            }
            K::PageUp => review.scroll = review.scroll.saturating_sub(6),
            K::PageDown => review.scroll = review.scroll.saturating_add(6),
            K::Enter => match self.ws.cases.append(&review.target, review.cases.clone()) {
                Ok(cases) => {
                    let target = review.target.clone();
                    let count = review.cases.len();
                    let first_imported = cases.len() - count;
                    self.overlay = None;
                    self.cases.switch(target, cases);
                    self.cases.open = true;
                    self.cases.select(first_imported);
                    self.focus = Focus::Tests;
                    self.tell(format!("Imported and saved {count} test cases"), false);
                }
                Err(error) => review.error = Some(error.to_string()),
            },
            _ => {}
        }
    }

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
        self.cases.path.as_deref() != Some(path) && runnable(path)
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
                let scroll = self.cases.focused_scroll();
                *scroll = scroll.saturating_sub(6);
                return;
            }
            K::PageDown => {
                let scroll = self.cases.focused_scroll();
                *scroll = scroll.saturating_add(6);
                return;
            }
            K::Home => {
                *self.cases.focused_scroll() = 0;
                return;
            }
            K::End => {
                *self.cases.focused_scroll() = usize::MAX;
                return;
            }
            K::Char('2') => {
                self.cases.input_focused = true;
                return;
            }
            K::Char(digit @ ('1' | '3'..='5')) => {
                if let Some((detail, ..)) = Detail::TABS.iter().find(|(_, key, ..)| *key == digit) {
                    self.cases.show_detail(*detail);
                }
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
        let revision = doc.revision;
        match self.cases.run(request, mode) {
            Ok(()) => self.test_revision = Some(revision),
            Err(error) => self.tell(error, false),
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
                self.cases.show_detail(*detail);
            } else {
                self.cases.input_focused = has(self.hits.case_input);
            }
        } else if delta != 0 {
            if self.hits.case_rows.iter().any(|(_, rect)| has(*rect)) {
                self.cases
                    .select(self.cases.selected.saturating_add_signed(delta));
            } else if has(self.hits.case_input) {
                self.cases.input_scroll = self.cases.input_scroll.saturating_add_signed(delta);
            } else {
                self.cases.scroll = self.cases.scroll.saturating_add_signed(delta);
            }
        }
        true
    }
}

fn runnable(path: &Path) -> bool {
    matches!(
        Language::of(path),
        Language::Cpp | Language::Python | Language::Java | Language::JavaScript
    )
}

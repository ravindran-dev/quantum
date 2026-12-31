use crate::{
    ai::{Chat, ChatMode, EditReply, Message, Proposal, Reply, Turn, PROMPTS},
    completion::{self, Completion},
    complexity::{self, ComplexityResult},
    design::DmonTheme,
    diagnostics::ErrorLines,
    editor::{Document, Language, Position, SaveSnapshot, TAB_SIZE},
    history::RunSnapshot,
    jobs::{self, Job, Outcome, Phase, RunRequest, Update},
    search::{self, SearchHit},
    test_cases::{CaseAction, Detail, Panel as Cases, TestCase},
    text_input::TextInput,
    workspace::{Session, SessionTab, Workspace},
};
use crossterm::event::{
    KeyCode as K, KeyEvent, KeyEventKind, KeyModifiers as M, ModifierKeyCode, MouseButton,
    MouseEvent, MouseEventKind,
};
use ratatui::layout::Rect;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{self, Receiver},
    Arc,
};
use std::{
    fs, io,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

#[path = "app_cases.rs"]
mod app_cases;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Focus {
    Rail,
    Tree,
    Editor,
    Input,
    Output,
    Ai,
    Tests,
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Normal,
    Insert,
    Visual,
}
#[derive(Clone)]
pub enum Dialog {
    Palette,
    QuickOpen,
    Buffers,
    Search,
    Recent,
    History,
    RunHistory,
    Settings,
    AiPrompts,
    AiReview(Proposal),
    ImportCases {
        target: PathBuf,
        files: Vec<PathBuf>,
    },
    ReviewCaseImport(CaseImport),
    FileActions(PathBuf),
    New(PathBuf, bool),
    Rename(PathBuf),
    MoveCases,
    Confirm(Confirm),
    Message(String),
}
#[derive(Clone)]
pub struct CaseImport {
    pub document: PathBuf,
    pub target: PathBuf,
    pub cases: Vec<TestCase>,
    pub expected: bool,
    pub scroll: usize,
    pub error: Option<String>,
}
#[derive(Clone)]
pub enum Confirm {
    Quit,
    Close(usize),
    Delete(PathBuf),
    DeleteCase(u64),
    MoveCases(PathBuf),
    Restore(PathBuf, String),
}
#[derive(Clone, Copy)]
pub struct Action {
    pub label: &'static str,
    pub keys: &'static str,
    pub kind: CommandId,
}
#[derive(Clone, Copy)]
pub enum CommandId {
    Open,
    Buffers,
    Neovim,
    Search,
    Recent,
    History,
    RunHistory,
    Settings,
    Explorer,
    FileActions,
    New,
    Run,
    TestCases,
    Stop,
    Console,
    Ai,
    Save,
    Close,
    Copy,
    Paste,
    Clear,
    Errors,
    Quit,
    BigO,
    Refresh,
}
pub const COMMANDS: &[Action] = &[
    Action {
        label: "Quick Open",
        keys: "Ctrl+P",
        kind: CommandId::Open,
    },
    Action {
        label: "Open buffers",
        keys: "Space f b",
        kind: CommandId::Buffers,
    },
    Action {
        label: "Edit with your Neovim config",
        keys: "Space n",
        kind: CommandId::Neovim,
    },
    Action {
        label: "Search workspace",
        keys: "Ctrl+F",
        kind: CommandId::Search,
    },
    Action {
        label: "Recent files",
        keys: "",
        kind: CommandId::Recent,
    },
    Action {
        label: "Local history",
        keys: "",
        kind: CommandId::History,
    },
    Action {
        label: "Run History",
        keys: "F11",
        kind: CommandId::RunHistory,
    },
    Action {
        label: "Settings",
        keys: "",
        kind: CommandId::Settings,
    },
    Action {
        label: "Toggle file explorer",
        keys: "Ctrl+E",
        kind: CommandId::Explorer,
    },
    Action {
        label: "File actions",
        keys: "F2",
        kind: CommandId::FileActions,
    },
    Action {
        label: "New file",
        keys: "Ctrl+N",
        kind: CommandId::New,
    },
    Action {
        label: "Run / rerun active file",
        keys: "F5",
        kind: CommandId::Run,
    },
    Action {
        label: "Test Cases",
        keys: "F10",
        kind: CommandId::TestCases,
    },
    Action {
        label: "Stop execution / analysis",
        keys: "F6",
        kind: CommandId::Stop,
    },
    Action {
        label: "Toggle console",
        keys: "F4",
        kind: CommandId::Console,
    },
    Action {
        label: "Quantum AI",
        keys: "F8",
        kind: CommandId::Ai,
    },
    Action {
        label: "Save current file",
        keys: "Ctrl+S",
        kind: CommandId::Save,
    },
    Action {
        label: "Close editor tab",
        keys: "Ctrl+W",
        kind: CommandId::Close,
    },
    Action {
        label: "Copy selection / focused output",
        keys: "Ctrl+C",
        kind: CommandId::Copy,
    },
    Action {
        label: "Paste clipboard",
        keys: "Ctrl+V",
        kind: CommandId::Paste,
    },
    Action {
        label: "Clear console output",
        keys: "",
        kind: CommandId::Clear,
    },
    Action {
        label: "Toggle console errors",
        keys: "F7",
        kind: CommandId::Errors,
    },
    Action {
        label: "Analyze Big-O complexity",
        keys: "F12",
        kind: CommandId::BigO,
    },
    Action {
        label: "Refresh workspace files",
        keys: "F9",
        kind: CommandId::Refresh,
    },
    Action {
        label: "Quit QuantumIDE",
        keys: "Ctrl+Q",
        kind: CommandId::Quit,
    },
];
pub const NAV: [(&str, &str, &str); 6] = [
    ("\u{f07b}", "Explorer", "E"),
    ("\u{f002}", "Search", "S"),
    ("\u{f017}", "Recent Files", "R"),
    ("\u{f1da}", "History", "H"),
    ("\u{f0d0}", "Quantum AI", "A"),
    ("\u{f013}", "Settings", "G"),
];
#[derive(Default)]
pub struct Hitboxes {
    pub rail: Vec<Rect>,
    pub tabs: Vec<(usize, Rect)>,
    pub tab_overflow: Rect,
    pub tree: Rect,
    pub tree_search: Rect,
    pub editor: Rect,
    pub input: Rect,
    pub output: Rect,
    pub ai: Rect,
    pub ai_draft: Rect,
    pub ai_edit: Rect,
    pub ai_prompt: Rect,
    pub ai_import: Rect,
    pub ai_bigo: Rect,
    pub ai_review: Rect,
    pub console_tabs: Rect,
    pub case_panel: Rect,
    pub case_input: Rect,
    pub case_rows: Vec<(usize, Rect)>,
    pub case_actions: Vec<(CaseAction, Rect)>,
    pub case_details: Vec<(Detail, Rect)>,
    pub case_fields: [Rect; 3],
    pub tree_top: usize,
    pub gutter: u16,
}
pub struct Overlay {
    pub dialog: Dialog,
    pub query: String,
    pub selected: usize,
    results: Vec<Choice>,
    pub search_hits: Vec<SearchHit>,
    search_due: Option<Instant>,
}
pub struct Console {
    pub open: bool,
    pub errors: bool,
    pub input: TextInput,
    pub output: String,
    pub diagnostics: String,
    pub scroll: usize,
    pub outcome: Option<Outcome>,
}
impl Console {
    pub fn failed(&self) -> bool {
        self.outcome.as_ref().is_some_and(|o| o.message == "Failed")
    }

    fn show_failure(&mut self, result: &Outcome) {
        self.open = true;
        self.errors = true;
        self.scroll = 0;
        if self.diagnostics.trim().is_empty() {
            self.diagnostics = match (result.code, result.signal) {
                (Some(code), _) => format!("Process exited with status {code}."),
                (_, Some(signal)) => format!("Process was terminated by signal {signal}."),
                _ => "Run failed without a diagnostic message.".into(),
            };
            if !self.output.trim().is_empty() {
                self.diagnostics
                    .push_str("\nPress F7 to view program output.");
            }
        }
    }

    fn scroll_by(&mut self, lines: isize) {
        let delta = if self.errors { lines } else { -lines };
        self.scroll = self.scroll.saturating_add_signed(delta);
    }
}
pub struct App {
    pub ws: Workspace,
    pub dmon_theme: Option<DmonTheme>,
    saved_session: Option<Session>,
    pub docs: Vec<Document>,
    pub current: usize,
    pub tab_start: usize,
    pub focus: Focus,
    pub mode: Mode,
    pub tree_open: bool,
    pub tree_index: usize,
    pub nav: usize,
    pub overlay: Option<Overlay>,
    pub console: Console,
    pub cases: Cases,
    pub ai: Chat,
    pub complexity: Option<ComplexityResult>,
    pub phase: Phase,
    pub frame: usize,
    pub notice: Option<(String, bool, Instant)>,
    saving: Option<SaveTask>,
    pub(crate) pending_ai_edit: Option<Proposal>,
    pub exit: bool,
    pub hits: Hitboxes,
    pub completion: Option<Completion>,
    pub logo_image: bool,
    pub ctrl_tap_supported: bool,
    ctrl_pressed: Option<(ModifierKeyCode, Instant)>,
    input_drag: Option<Focus>,
    leader: Option<(Option<char>, Instant)>,
    pub neovim: Option<(PathBuf, Position)>,
    job: Option<Job>,
    ai_job: Option<Job>,
    complexity_pending: Option<(PathBuf, u64, String, Language)>,
    active_run: Option<ActiveRun>,
    test_revision: Option<u64>,
    syntax_check: Option<SyntaxCheck>,
    run_done: Option<Instant>,
    clipboard: String,
    search: Option<SearchJob>,
}
#[derive(Clone)]
pub enum PopupAction {
    Command(CommandId),
    Open(PathBuf, Option<usize>),
    OpenAt(PathBuf, usize, usize),
    MoveCases(PathBuf),
    ImportCases(PathBuf),
    History(i64),
    RestoreRun(i64),
    Settings(usize),
    File(usize),
    AiPrompt(usize),
}
#[derive(Clone)]
pub struct Choice {
    pub label: String,
    pub right: String,
    pub action: PopupAction,
}

struct SaveTask {
    path: PathBuf,
    result: Receiver<io::Result<SaveSnapshot>>,
    from_ai: bool,
}
struct SearchJob {
    output: Receiver<Vec<SearchHit>>,
    stop: Arc<AtomicBool>,
}
struct SyntaxCheck {
    revision: u64,
    due: Instant,
    job: Option<Job<ErrorLines>>,
}
struct ActiveRun {
    path: PathBuf,
    revision: u64,
    input: String,
    output: String,
    diagnostics: String,
}
impl Drop for SearchJob {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

impl App {
    pub fn new(ws: Workspace) -> Self {
        Self {
            ws,
            dmon_theme: None,
            saved_session: None,
            docs: vec![],
            current: 0,
            tab_start: 0,
            focus: Focus::Tree,
            mode: Mode::Normal,
            tree_open: true,
            tree_index: 0,
            nav: 0,
            overlay: None,
            console: Console {
                open: true,
                errors: false,
                input: TextInput::default(),
                output: String::new(),
                diagnostics: String::new(),
                scroll: 0,
                outcome: None,
            },
            cases: Cases::default(),
            ai: Chat {
                draft: TextInput::with_limit(16 * 1024),
                ..Chat::default()
            },
            complexity: None,
            phase: Phase::Ready,
            frame: 0,
            notice: None,
            saving: None,
            pending_ai_edit: None,
            exit: false,
            hits: Hitboxes::default(),
            completion: None,
            logo_image: false,
            ctrl_tap_supported: false,
            ctrl_pressed: None,
            input_drag: None,
            leader: None,
            neovim: None,
            job: None,
            ai_job: None,
            complexity_pending: None,
            active_run: None,
            test_revision: None,
            syntax_check: None,
            run_done: None,
            clipboard: String::new(),
            search: None,
        }
    }
    pub fn doc(&self) -> Option<&Document> {
        self.docs.get(self.current)
    }
    pub fn doc_mut(&mut self) -> Option<&mut Document> {
        self.docs.get_mut(self.current)
    }
    pub fn tell(&mut self, text: impl Into<String>, error: bool) {
        self.notice = Some((text.into(), error, Instant::now()));
    }
    fn record_history(&mut self, path: &Path, kind: &str, detail: &str, snapshot: Option<&str>) {
        if let Err(error) = self.ws.history.record(path, kind, detail, snapshot) {
            self.tell(format!("Could not save Local History. {error}"), true);
        }
    }

    pub fn restore_session(&mut self) -> bool {
        let stored = match self.ws.load_session() {
            Ok(session) => session,
            Err(error) => {
                self.tell(
                    format!("Could not read the saved workspace session. {error}"),
                    true,
                );
                None
            }
        };
        let loaded = stored.is_some();
        let session = stored.unwrap_or_else(|| Session {
            tabs: self
                .ws
                .state
                .recent
                .iter()
                .rev()
                .map(|path| SessionTab {
                    path: path.clone(),
                    row: 0,
                    column: 0,
                    top: 0,
                    left: 0,
                })
                .collect(),
            active: self.ws.state.recent.first().cloned(),
        });
        let was_empty = loaded && session.tabs.is_empty();
        for tab in &session.tabs {
            let Ok(path) = self.ws.valid_path(&tab.path) else {
                continue;
            };
            if self.docs.iter().any(|doc| doc.path == path) {
                continue;
            }
            let Ok(mut doc) = Document::open(path) else {
                continue;
            };
            doc.point(tab.row, tab.column, false);
            doc.top = tab.top.min(doc.lines.len().saturating_sub(1));
            doc.left = tab.left;
            if session.active.as_ref() == Some(&tab.path) {
                self.current = self.docs.len();
            }
            self.docs.push(doc);
        }
        if let Some(path) = self.doc().map(|doc| doc.path.clone()) {
            let tree_open = self.tree_open;
            self.locate(&path);
            self.tree_open = tree_open;
            self.focus = Focus::Editor;
        }
        self.saved_session = loaded.then_some(session);
        was_empty || !self.docs.is_empty()
    }

    pub fn checkpoint_session(&mut self) -> io::Result<()> {
        let session = Session {
            tabs: self
                .docs
                .iter()
                .map(|doc| SessionTab {
                    path: doc.path.clone(),
                    row: doc.cursor.row,
                    column: doc.column(),
                    top: doc.top,
                    left: doc.left,
                })
                .collect(),
            active: self.doc().map(|doc| doc.path.clone()),
        };
        if self.saved_session.as_ref() != Some(&session) {
            self.ws.save_session(&session)?;
            self.saved_session = Some(session);
        }
        Ok(())
    }

    fn opened(&mut self, path: &Path) -> io::Result<()> {
        let path = self.ws.valid_path(path)?;
        if let Some(index) = self.docs.iter().position(|doc| doc.path == path) {
            self.current = index;
        } else {
            self.docs.push(Document::open(path.clone())?);
            self.current = self.docs.len() - 1;
            self.record_history(&path, "Open", "Opened file", None);
        }
        let tree_open = self.tree_open;
        self.locate(&path);
        self.tree_open = tree_open;
        self.focus = Focus::Editor;
        self.mode = Mode::Normal;
        self.ws.remember(path);
        Ok(())
    }
    pub fn open(&mut self, path: &Path) {
        if let Err(error) = self.opened(path) {
            self.tell(error.to_string(), true);
        }
    }
    fn overlay(&mut self, dialog: Dialog) {
        self.search = None;
        self.overlay = Some(Overlay {
            dialog,
            query: String::new(),
            selected: 0,
            results: vec![],
            search_hits: vec![],
            search_due: None,
        });
    }
    pub fn tick(&mut self) {
        self.frame = self.frame.wrapping_add(1);
        self.tick_search();
        if self
            .leader
            .is_some_and(|(_, time)| time.elapsed() > Duration::from_millis(1200))
        {
            self.leader = None;
        }
        if self
            .notice
            .as_ref()
            .is_some_and(|n| n.2.elapsed() > Duration::from_secs(5))
        {
            self.notice = None;
        }
        self.tick_save();
        if let Some(detail) = self.cases.tick() {
            if let Some(path) = self.cases.path.clone() {
                self.record_history(&path, "Tests", &detail, None);
            }
        }
        if let Some(lines) = self.cases.source_errors.take() {
            if let Some(revision) = self.test_revision.take() {
                self.set_error_lines(revision, lines);
            }
        }
        self.follow_test_case_source();
        if self
            .run_done
            .is_some_and(|n| n.elapsed() > Duration::from_secs(2))
        {
            self.run_done = None;
            self.phase = Phase::Ready;
        }
        let updates: Vec<_> = self
            .job
            .as_ref()
            .map(|j| j.rx.try_iter().take(64).collect())
            .unwrap_or_default();
        for update in updates {
            match update {
                Update::Phase(phase) => self.phase = phase,
                Update::Output(error, text) => {
                    if let Some(run) = &mut self.active_run {
                        append(
                            if error {
                                &mut run.diagnostics
                            } else {
                                &mut run.output
                            },
                            &text,
                        );
                    }
                    if error {
                        append(&mut self.console.diagnostics, &text);
                    } else {
                        append(&mut self.console.output, &text);
                    }
                }
                Update::Diagnostics(lines) => {
                    if let Some(revision) = self.active_run.as_ref().map(|run| run.revision) {
                        self.set_error_lines(revision, lines);
                    }
                }
                Update::Finished(result) => {
                    self.phase = match result.message.as_str() {
                        "Completed" => Phase::Completed,
                        "Stopped" => Phase::Stopped,
                        _ => Phase::Failed,
                    };
                    self.run_done = Some(Instant::now());
                    if let Some(run) = self.active_run.take() {
                        let snapshot = RunSnapshot {
                            input: run.input,
                            output: run.output,
                            diagnostics: run.diagnostics,
                            outcome: result.clone(),
                        };
                        if let Err(error) = self.ws.history.record_run(&run.path, &snapshot) {
                            self.tell(format!("Could not save Run History. {error}"), true);
                        }
                    }
                    if self.phase == Phase::Failed {
                        self.console.show_failure(&result);
                    }
                    self.console.outcome = Some(result);
                    self.job = None;
                }
            }
        }
        let updates: Vec<_> = self
            .ai_job
            .as_ref()
            .map(|j| j.rx.try_iter().take(64).collect())
            .unwrap_or_default();
        for update in updates {
            match update {
                Update::Output(error, text) => {
                    if let Some(turn) = self.ai.turns.last_mut() {
                        if error {
                            append(&mut turn.notice, &text);
                        } else if turn.answer.len() + text.len() <= 256 * 1024 {
                            turn.answer.push_str(&clean(&text));
                        } else {
                            turn.notice =
                                "Reply exceeded the output limit. Try a smaller request.".into();
                        }
                    }
                }
                Update::Finished(result) => {
                    self.ai_job = None;
                    let Some(turn) = self.ai.turns.last_mut() else {
                        continue;
                    };
                    turn.reply = match result.message.as_str() {
                        "Completed" if turn.notice.is_empty() && !turn.answer.trim().is_empty() => {
                            Reply::Complete
                        }
                        "Stopped" => Reply::Stopped,
                        _ => Reply::Failed,
                    };
                    if let Some((path, revision, code, language)) = self.complexity_pending.take() {
                        if turn.reply != Reply::Stopped {
                            let parsed = (turn.reply == Reply::Complete)
                                .then(|| ComplexityResult::parse_gemini(path.clone(), revision, &turn.answer))
                                .transpose();
                            match parsed {
                                Ok(Some(result)) => {
                                    turn.answer = result.format_reply();
                                    turn.notice.clear();
                                    self.complexity = Some(result);
                                }
                                _ => {
                                    let fallback = complexity::analyze_rule_based(
                                        path,
                                        revision,
                                        &code,
                                        language,
                                    );
                                    let reason = turn.notice.trim().replace('\n', " ");
                                    let note = if reason.is_empty() {
                                        "Used local rule-based estimate (Gemini unavailable)."
                                            .to_owned()
                                    } else {
                                        let short: String = reason.chars().take(120).collect();
                                        format!("Rule-based fallback ({short})")
                                    };
                                    turn.answer = fallback.format_reply();
                                    turn.notice = note;
                                    turn.reply = Reply::Complete;
                                    self.complexity = Some(fallback);
                                }
                            }
                        }
                    } else if turn.reply == Reply::Complete {
                        if let Some((path, original)) = self.ai.context.take() {
                            match EditReply::parse(path, original, &turn.answer, turn.mode) {
                                Ok(Some(reply)) => {
                                    if let Some(message) = reply.message {
                                        turn.answer = message;
                                    }
                                    self.pending_ai_edit = reply.proposal;
                                }
                                Ok(None) if turn.mode == ChatMode::Edit => {
                                    turn.notice =
                                        "No changes saved. Quantum AI did not return an edit."
                                            .into();
                                }
                                Ok(None) => {}
                                Err(error) => turn.notice = error,
                            }
                        }
                    } else {
                        self.ai.context = None;
                    }
                }
                _ => {}
            }
        }
        self.start_ai_save();
        self.tick_syntax_check();
    }

    fn set_error_lines(&mut self, revision: u64, mut lines: ErrorLines) {
        if let Some(doc) = self.docs.iter_mut().find(|doc| doc.revision == revision) {
            lines.retain(|line| *line < doc.lines.len());
            doc.error_lines = lines;
            doc.diagnostics_current = true;
        }
    }

    fn tick_syntax_check(&mut self) {
        let revision = self
            .doc()
            .filter(|doc| {
                !doc.diagnostics_current
                    && matches!(
                        doc.language(),
                        Language::Cpp | Language::Python | Language::Java | Language::JavaScript
                    )
            })
            .map(|doc| doc.revision);
        let Some(revision) = revision.filter(|_| self.job.is_none() && !self.cases.running())
        else {
            self.syntax_check = None;
            return;
        };
        if !self
            .syntax_check
            .as_ref()
            .is_some_and(|check| check.revision == revision)
        {
            self.syntax_check = Some(SyntaxCheck {
                revision,
                due: Instant::now() + Duration::from_millis(700),
                job: None,
            });
        }
        let check = self.syntax_check.as_ref().unwrap();
        if let Some(job) = &check.job {
            match job.rx.try_recv() {
                Ok(lines) => self.set_error_lines(revision, lines),
                Err(mpsc::TryRecvError::Empty) => return,
                Err(mpsc::TryRecvError::Disconnected) => {
                    self.set_error_lines(revision, ErrorLines::new())
                }
            }
            self.syntax_check = None;
        } else if Instant::now() >= check.due {
            let doc = self.doc().unwrap();
            let request = RunRequest {
                workspace: self.ws.root.clone(),
                path: doc.path.clone(),
                code: doc.text(),
                input: String::new(),
                language: doc.language(),
            };
            self.syntax_check.as_mut().unwrap().job = Some(jobs::check(request));
        }
    }

    pub fn phase(&self) -> Phase {
        if self.ai_job.is_some() && self.job.is_none() {
            Phase::Analyzing
        } else {
            self.phase
        }
    }
    pub fn ai_busy(&self) -> bool {
        self.ai_job.is_some() || self.pending_ai_edit.is_some()
    }
    fn tick_search(&mut self) {
        let Some(overlay) = self
            .overlay
            .as_mut()
            .filter(|p| matches!(p.dialog, Dialog::Search))
        else {
            self.search = None;
            return;
        };
        if let Some(hits) = self
            .search
            .as_ref()
            .and_then(|job| job.output.try_recv().ok())
        {
            overlay.results = hits
                .iter()
                .map(|hit| Choice {
                    label: hit.label.clone(),
                    right: hit.right_label(),
                    action: match hit.row {
                        Some(row) => PopupAction::OpenAt(hit.path.clone(), row, hit.col),
                        None => PopupAction::Open(hit.path.clone(), None),
                    },
                })
                .collect();
            overlay.search_hits = hits;
            self.search = None;
        }
        if !overlay
            .search_due
            .is_some_and(|time| time.elapsed() > Duration::from_millis(100))
        {
            return;
        }
        overlay.search_due = None;
        let query = overlay.query.trim().to_owned();
        if query.is_empty() {
            return;
        }
        let root = self.ws.root.clone();
        let paths = self.ws.index.clone();
        let active_path = self.doc().map(|d| d.path.clone());
        let open_buffers: std::collections::HashMap<PathBuf, String> = self
            .docs
            .iter()
            .map(|d| (d.path.clone(), d.text()))
            .collect();
        let (tx, output) = mpsc::channel();
        let stop = Arc::new(AtomicBool::new(false));
        let cancel = stop.clone();
        std::thread::spawn(move || {
            let hits = search::search_workspace(
                &root,
                &paths,
                &open_buffers,
                active_path.as_deref(),
                &query,
                &cancel,
            );
            let _ = tx.send(hits);
        });
        self.search = Some(SearchJob { output, stop });
    }
    pub fn searching(&self) -> bool {
        self.search.is_some()
            || self
                .overlay
                .as_ref()
                .is_some_and(|p| p.search_due.is_some())
    }
    fn changed_query(&mut self) {
        if let Some(p) = self.overlay.as_mut() {
            p.selected = 0;
            if matches!(p.dialog, Dialog::Search) {
                self.search = None;
                p.results.clear();
                p.search_hits.clear();
                p.search_due = (!p.query.trim().is_empty()).then(Instant::now);
            }
        }
    }
    pub fn choices(&self) -> Vec<Choice> {
        let Some(overlay) = self.overlay.as_ref() else {
            return vec![];
        };
        let q = overlay.query.to_lowercase();
        match &overlay.dialog {
            Dialog::Palette => COMMANDS
                .iter()
                .filter(|a| matches_query(a.label, &q))
                .map(|a| Choice {
                    label: a.label.into(),
                    right: a.keys.into(),
                    action: PopupAction::Command(a.kind),
                })
                .collect(),
            Dialog::Search => overlay.results.clone(),
            Dialog::ImportCases { files, .. } => self.case_import_choices(files, &overlay.query),
            Dialog::QuickOpen | Dialog::MoveCases => self
                .ws
                .index
                .iter()
                .filter_map(|path| {
                    let label = self.ws.path_label(path);
                    if !matches_query(&label, &q) {
                        return None;
                    }
                    let action = match overlay.dialog {
                        Dialog::MoveCases if !self.test_case_destination(path) => return None,
                        Dialog::MoveCases => PopupAction::MoveCases(path.clone()),
                        _ => PopupAction::Open(path.clone(), None),
                    };
                    Some(Choice {
                        label,
                        right: String::new(),
                        action,
                    })
                })
                .take(120)
                .collect(),
            Dialog::Buffers => self
                .docs
                .iter()
                .filter_map(|doc| {
                    let label = self.ws.path_label(&doc.path);
                    matches_query(&label, &q).then(|| Choice {
                        label,
                        right: if doc.dirty {
                            "Modified"
                        } else {
                            doc.language().label()
                        }
                        .into(),
                        action: PopupAction::Open(doc.path.clone(), None),
                    })
                })
                .collect(),
            Dialog::Recent => overlay
                .results
                .iter()
                .filter(|c| matches_query(&c.label, &q))
                .cloned()
                .collect(),
            Dialog::History | Dialog::RunHistory => overlay
                .results
                .iter()
                .filter(|c| matches_query(&c.label, &q) || matches_query(&c.right, &q))
                .cloned()
                .collect(),
            Dialog::AiPrompts => PROMPTS
                .iter()
                .enumerate()
                .filter(|(_, (label, _, _))| matches_query(label, &q))
                .map(|(i, (label, _, mode))| Choice {
                    label: (*label).into(),
                    right: mode.label().into(),
                    action: PopupAction::AiPrompt(i),
                })
                .collect(),
            Dialog::Settings => vec![
                Choice {
                    label: "ASCII glyphs".into(),
                    right: on(self.ws.state.ascii).into(),
                    action: PopupAction::Settings(0),
                },
                Choice {
                    label: "Mouse support".into(),
                    right: on(self.ws.state.mouse).into(),
                    action: PopupAction::Settings(1),
                },
            ],
            Dialog::FileActions(p) => [
                "Open / toggle folder",
                "New file here",
                "New folder here",
                "Rename",
                "Delete",
                "Reveal in explorer",
            ]
            .iter()
            .enumerate()
            .map(|(i, label)| Choice {
                label: (*label).into(),
                right: crate::editor::filename(p),
                action: PopupAction::File(i),
            })
            .collect(),
            _ => vec![],
        }
    }
    fn dispatch(&mut self, action: CommandId) {
        use CommandId::*;
        match action {
            Open => self.overlay(Dialog::QuickOpen),
            Buffers => self.overlay(Dialog::Buffers),
            Neovim => {
                if self.saving_current() || self.doc().is_some_and(|doc| doc.dirty) {
                    self.tell("Save this buffer before opening it in Neovim", true);
                } else if let Some(doc) = self.doc() {
                    self.neovim = Some((doc.path.clone(), doc.cursor));
                } else {
                    self.tell("Open a file first", true);
                }
            }
            Search => self.overlay(Dialog::Search),
            Recent => {
                let mut paths =
                    self.ws
                        .history
                        .recent_files(&self.ws.root)
                        .unwrap_or_else(|error| {
                            self.tell(format!("Could not read saved recent files. {error}"), true);
                            Vec::new()
                        });
                let mut seen: std::collections::HashSet<_> = paths.iter().cloned().collect();
                paths.extend(
                    self.ws
                        .state
                        .recent
                        .iter()
                        .filter(|path| path.is_file() && seen.insert((*path).clone()))
                        .cloned(),
                );
                let choices = paths
                    .into_iter()
                    .map(|path| Choice {
                        label: self.ws.path_label(&path),
                        right: String::new(),
                        action: PopupAction::Open(path, None),
                    })
                    .collect();
                self.overlay(Dialog::Recent);
                self.overlay.as_mut().unwrap().results = choices;
            }
            History | RunHistory => match self.ws.history.entries(&self.ws.root) {
                Ok(entries) => {
                    let runs = matches!(action, RunHistory);
                    let choices = entries
                        .into_iter()
                        .filter(|event| (event.kind == "Run") == runs)
                        .map(|event| Choice {
                            label: format!(
                                "{} · {}",
                                if runs { &event.local_time } else { &event.kind },
                                self.ws.path_label(&event.path)
                            ),
                            right: event.detail,
                            action: if runs {
                                PopupAction::RestoreRun(event.id)
                            } else {
                                PopupAction::History(event.id)
                            },
                        })
                        .collect();
                    self.overlay(if runs {
                        Dialog::RunHistory
                    } else {
                        Dialog::History
                    });
                    self.overlay.as_mut().unwrap().results = choices;
                }
                Err(error) => self.tell(format!("Could not open history. {error}"), true),
            },
            Settings => self.overlay(Dialog::Settings),
            Explorer => {
                self.tree_open = !(self.tree_open && self.hits.tree.width > 0);
                self.focus = if self.tree_open {
                    Focus::Tree
                } else {
                    Focus::Editor
                };
                self.nav = 0;
            }
            FileActions => {
                let p = self.target();
                self.overlay(Dialog::FileActions(p));
            }
            New => {
                let p = self.target();
                self.overlay(Dialog::New(directory(&p), false));
            }
            Run => self.run(),
            TestCases => self.toggle_test_cases(),
            Stop => {
                if self.cases.running() && (self.focus != Focus::Ai || self.ai_job.is_none()) {
                    self.cases.stop();
                    return;
                }
                let job = if self.focus == Focus::Ai {
                    self.ai_job.as_ref().or(self.job.as_ref())
                } else {
                    self.job.as_ref().or(self.ai_job.as_ref())
                };
                if let Some(job) = job {
                    job.stop();
                }
            }
            Console => {
                self.cases.open = false;
                self.console.open = !(self.console.open && self.hits.console_tabs.width > 0);
                self.focus = if self.console.open {
                    Focus::Input
                } else {
                    Focus::Editor
                };
            }
            Ai => {
                self.ai.open = !(self.ai.open && self.focus == Focus::Ai);
                self.focus = if self.ai.open {
                    Focus::Ai
                } else {
                    Focus::Editor
                };
                self.nav = 4;
            }
            Save => self.save(),
            Close => self.request_close(self.current),
            Copy => self.copy(),
            Paste => {
                let text = read_clipboard().unwrap_or_else(|| self.clipboard.clone());
                self.paste(&text);
            }
            Clear => {
                self.console.output.clear();
                self.console.diagnostics.clear();
                self.console.scroll = 0;
                self.console.outcome = None;
            }
            Errors => {
                self.cases.open = false;
                self.console.open = true;
                self.console.errors = !self.console.errors;
                self.console.scroll = 0;
                self.focus = Focus::Output;
            }
            Quit => {
                if self.saving.is_some() {
                    self.tell("Wait for the file to finish saving", false);
                    return;
                }
                if self.docs.iter().any(|d| d.dirty) {
                    self.overlay(Dialog::Confirm(Confirm::Quit));
                } else {
                    self.exit = true;
                }
            }
            BigO => {
                self.analyze_complexity();
            }
            Refresh => {
                self.ws.refresh();
                self.tree_index = self.tree_index.min(self.ws.entries.len().saturating_sub(1));
                self.tell("Workspace refreshed", false);
            }
        }
    }
    fn target(&self) -> PathBuf {
        if self.focus == Focus::Tree {
            self.ws.entries.get(self.tree_index).map(|x| x.path.clone())
        } else {
            self.doc().map(|d| d.path.clone())
        }
        .unwrap_or_else(|| self.ws.root.clone())
    }
    fn request_close(&mut self, index: usize) {
        let Some(doc) = self.docs.get(index) else {
            return;
        };
        if self
            .saving
            .as_ref()
            .is_some_and(|save| save.path == doc.path)
        {
            self.tell("Wait for this file to finish saving", false);
        } else if doc.dirty {
            self.overlay(Dialog::Confirm(Confirm::Close(index)));
        } else {
            self.close(index);
        }
    }
    fn close(&mut self, index: usize) {
        if index < self.docs.len() {
            self.docs.remove(index);
            if index < self.tab_start {
                self.tab_start -= 1;
            }
            if index == self.current {
                self.mode = Mode::Normal;
            }
            self.current = (self.current - usize::from(index < self.current))
                .min(self.docs.len().saturating_sub(1));
        }
    }
    fn save(&mut self) {
        if self.saving.is_some() {
            self.tell("A file is already being saved", false);
            return;
        }
        let Some(doc) = self.doc() else {
            return;
        };
        if !doc.dirty {
            self.tell("Already saved", false);
            return;
        }
        self.start_save(doc.prepare_save(), false);
    }
    fn start_save(&mut self, snapshot: SaveSnapshot, from_ai: bool) {
        let path = snapshot.path.clone();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(snapshot.write());
        });
        self.saving = Some(SaveTask {
            path,
            result: rx,
            from_ai,
        });
    }
    pub fn saving_current(&self) -> bool {
        self.saving
            .as_ref()
            .is_some_and(|save| self.doc().is_some_and(|doc| doc.path == save.path))
    }
    fn tick_save(&mut self) {
        let Some(save) = &self.saving else { return };
        let result = match save.result.try_recv() {
            Ok(result) => result,
            Err(mpsc::TryRecvError::Empty) => return,
            Err(mpsc::TryRecvError::Disconnected) => {
                Err(io::Error::other("The save worker stopped"))
            }
        };
        let proposal = if save.from_ai {
            self.pending_ai_edit.take()
        } else {
            None
        };
        self.saving = None;
        match result {
            Ok(snapshot) => {
                let path = snapshot.path.clone();
                let mut newer_buffer = false;
                if let Some(doc) = self.docs.iter_mut().find(|doc| doc.path == path) {
                    if let Some(edit) = &proposal {
                        if doc.text() == edit.original {
                            let (row, column, top, left) =
                                (doc.cursor.row, doc.column(), doc.top, doc.left);
                            doc.replace_all(&edit.replacement);
                            doc.point(row, column, false);
                            doc.top = top;
                            doc.left = left;
                        } else {
                            newer_buffer = true;
                        }
                    }
                    let old = doc.saved(snapshot);
                    let detail = if proposal.is_some() {
                        "Before Quantum AI edit"
                    } else {
                        "Previous version"
                    };
                    self.record_history(&path, "Save", detail, Some(&old));
                }
                if let Some(edit) = proposal {
                    if let Some(turn) = self.ai.turns.last_mut() {
                        turn.saved = true;
                    }
                    self.ai.saved_edit = Some(edit);
                    self.tell(
                        if newer_buffer {
                            "AI edit saved. Newer editor changes are still unsaved.".into()
                        } else {
                            format!("AI edit saved to {}", self.ws.path_label(&path))
                        },
                        false,
                    );
                }
            }
            Err(error) => {
                if proposal.is_some() {
                    self.ai_save_error(error.to_string());
                } else {
                    self.tell(error.to_string(), true);
                }
            }
        }
    }

    fn start_ai_save(&mut self) {
        if self.saving.is_some() {
            return;
        }
        let Some(edit) = &self.pending_ai_edit else {
            return;
        };
        let doc = self
            .docs
            .iter()
            .find(|doc| doc.path == edit.path && doc.text() == edit.original);
        let still_in_workspace = self
            .ws
            .valid_path(&edit.path)
            .is_ok_and(|path| path == edit.path);
        if let Some(doc) = doc.filter(|_| still_in_workspace) {
            self.start_save(doc.prepare_save_text(edit.replacement.clone()), true);
        } else {
            self.pending_ai_edit = None;
            self.ai_save_error(
                "The file changed or closed after the request. Ask again with the current file."
                    .into(),
            );
        }
    }

    fn ai_save_error(&mut self, message: String) {
        if let Some(turn) = self.ai.turns.last_mut() {
            turn.notice = message.clone();
        }
        self.tell(message, true);
    }
    fn run(&mut self) {
        if self.job.is_some() || self.cases.running() {
            self.tell("A run is already active", true);
            return;
        }
        let Some(doc) = self.doc() else {
            self.tell("Open a source file first", true);
            return;
        };
        let request = RunRequest {
            workspace: self.ws.root.clone(),
            path: doc.path.clone(),
            code: doc.text(),
            input: self.console.input.text().to_owned(),
            language: doc.language(),
        };
        self.active_run = Some(ActiveRun {
            path: request.path.clone(),
            revision: doc.revision,
            input: request.input.clone(),
            output: String::new(),
            diagnostics: String::new(),
        });
        self.job = Some(jobs::run(request));
        self.phase = Phase::Running;
        self.run_done = None;
        self.cases.open = false;
        self.console.open = true;
        self.console.errors = false;
        self.console.output.clear();
        self.console.diagnostics.clear();
        self.console.scroll = 0;
        self.console.outcome = None;
    }

    fn restore_run(&mut self, id: i64) {
        if self.job.is_some() || self.cases.running() {
            self.tell(
                "Wait for the current run to finish before restoring a run",
                true,
            );
            return;
        }
        match self.ws.history.load_run(id) {
            Ok((event, Some(snapshot))) => {
                if event.path.is_file() {
                    let _ = self.opened(&event.path);
                }
                self.cases.open = false;
                self.console.open = true;
                self.console.input.clear();
                self.console.input.insert(&snapshot.input);
                self.console.output = snapshot.output;
                self.console.diagnostics = snapshot.diagnostics;
                if snapshot.outcome.message == "Failed" {
                    self.console.show_failure(&snapshot.outcome);
                }
                self.console.outcome = Some(snapshot.outcome);
                self.console.errors = false;
                self.console.scroll = 0;
                self.focus = Focus::Output;
                self.tell(
                    format!("Restored run for {}", self.ws.path_label(&event.path)),
                    false,
                );
            }
            Ok((event, None)) => self.overlay(Dialog::Message(format!(
                "{}\n{} · {}\nThis run only has a saved status.",
                self.ws.path_label(&event.path),
                event.local_time,
                event.detail
            ))),
            Err(error) => self.tell(format!("Could not restore the run. {error}"), true),
        }
    }
    fn send_ai(&mut self, question: String, mode: ChatMode) -> bool {
        if self.ai_busy() {
            self.tell("Wait for the current AI request to finish", true);
            return false;
        }
        if question.trim().is_empty() {
            return false;
        }
        let doc = self.doc();
        if mode == ChatMode::Edit && doc.is_none() {
            self.tell("Open the file you want Quantum AI to edit", true);
            return false;
        }
        let mode = if doc.is_some() { mode } else { ChatMode::Ask };
        let edit = mode != ChatMode::Ask;
        let code = doc.map(Document::text).unwrap_or_default();
        if code.len() > 500_000 {
            self.tell("The active file exceeds the 500 KB AI context limit", true);
            return false;
        }
        let file = doc.map(|doc| self.ws.path_label(&doc.path));
        let context = doc
            .filter(|_| edit)
            .map(|doc| (doc.path.clone(), code.clone()));
        let mut messages: Vec<_> = self
            .ai
            .turns
            .iter()
            .rev()
            .filter(|turn| turn.file == file && turn.reply == Reply::Complete)
            .take(3)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .flat_map(|turn| {
                [
                    Message {
                        role: "user",
                        text: &turn.question,
                    },
                    Message {
                        role: "model",
                        text: &turn.answer[..turn.answer.floor_char_boundary(8_000)],
                    },
                ]
            })
            .collect();
        messages.push(Message {
            role: "user",
            text: &question,
        });
        let payload = serde_json::json!({
            "messages": messages,
            "code": code,
            "language": doc.map_or("text", |doc| doc.language().api()),
            "filename": file,
            "edit": edit,
            "auto": mode == ChatMode::Auto,
        });
        self.ai.turns.push(Turn {
            question,
            file,
            mode,
            answer: String::new(),
            notice: String::new(),
            reply: Reply::Waiting,
            saved: false,
        });
        if self.ai.turns.len() > 24 {
            self.ai.turns.remove(0);
        }
        self.ai.context = context;
        self.ai.scroll = 0;
        self.ai_job = Some(jobs::chat(self.ws.root.clone(), payload));
        true
    }
    fn analyze_complexity(&mut self) -> bool {
        if self.ai_busy() {
            self.tell("Wait for the current AI request to finish", true);
            return false;
        }
        let Some(doc) = self.doc() else {
            self.tell("Open a file to analyze complexity", true);
            return false;
        };
        let path = doc.path.clone();
        let revision = doc.revision;
        let language = doc.language();
        let code = doc.text();
        if code.len() > 500_000 {
            self.tell("The active file exceeds the 500 KB AI context limit", true);
            return false;
        }
        let file = self.ws.path_label(&path);
        let compact = complexity::compact_code(&code, language);
        self.ai.open = true;
        self.focus = Focus::Ai;
        if compact.is_empty() {
            let result = complexity::analyze_rule_based(path, revision, &code, language);
            self.ai.turns.push(Turn {
                question: "Big-O complexity".into(),
                file: Some(file),
                mode: ChatMode::Ask,
                answer: result.format_reply(),
                notice: String::new(),
                reply: Reply::Complete,
                saved: false,
            });
            if self.ai.turns.len() > 24 {
                self.ai.turns.remove(0);
            }
            self.complexity = Some(result);
            self.ai.scroll = 0;
            return true;
        }
        let payload = serde_json::json!({
            "messages": [{ "role": "user", "text": "Analyze time and space complexity." }],
            "code": compact,
            "language": language.api(),
            "filename": file,
            "complexity": true,
            "edit": false,
            "auto": false,
        });
        self.ai.turns.push(Turn {
            question: "Big-O complexity".into(),
            file: Some(file),
            mode: ChatMode::Ask,
            answer: String::new(),
            notice: String::new(),
            reply: Reply::Waiting,
            saved: false,
        });
        if self.ai.turns.len() > 24 {
            self.ai.turns.remove(0);
        }
        self.complexity_pending = Some((path, revision, code, language));
        self.ai.context = None;
        self.ai.scroll = 0;
        self.ai_job = Some(jobs::chat(self.ws.root.clone(), payload));
        true
    }
    fn copy(&mut self) {
        let value = match self.focus {
            Focus::Output => Some(if self.console.errors {
                self.console.diagnostics.clone()
            } else {
                self.console.output.clone()
            }),
            Focus::Input => Some(
                self.console
                    .input
                    .selected()
                    .unwrap_or(self.console.input.text())
                    .to_owned(),
            ),
            Focus::Ai => self
                .ai
                .draft
                .selected()
                .map(str::to_owned)
                .or_else(|| self.ai.turns.last().map(|turn| turn.answer.clone())),
            _ => self.doc().map(|doc| {
                doc.selected_text()
                    .unwrap_or_else(|| format!("{}\n", doc.lines[doc.cursor.row]))
            }),
        };
        self.copy_value(value);
    }
    fn copy_value(&mut self, value: Option<String>) {
        if let Some(value) = value.filter(|t| !t.is_empty()) {
            self.clipboard = value;
            if let Ok(mut child) = Command::new("wl-copy")
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                use std::io::Write;
                let text = self.clipboard.clone();
                std::thread::spawn(move || {
                    if let Some(mut input) = child.stdin.take() {
                        let _ = input.write_all(text.as_bytes());
                    }
                    let _ = child.wait();
                });
            }
            self.tell("Copied", false);
        }
    }
    pub fn paste(&mut self, text: &str) {
        self.cancel_ctrl_tap();
        self.completion = None;
        if self.cases.editor.is_some() {
            self.paste_test_case(text);
            return;
        }
        let text = clean(text);
        if let Some(p) = self.overlay.as_mut() {
            if matches!(p.dialog, Dialog::AiReview(_) | Dialog::ReviewCaseImport(_)) {
                return;
            }
            p.query.push_str(&text.replace('\n', " "));
            self.changed_query();
            return;
        }
        match self.focus {
            Focus::Input => self.console.input.insert(&text),
            Focus::Ai => self.ai.draft.insert(&text),
            Focus::Editor => {
                if let Some(doc) = self.doc_mut() {
                    doc.insert(&text);
                }
            }
            _ => {}
        }
    }
    fn activate_nav(&mut self) {
        match self.nav {
            0 => {
                self.tree_open = true;
                self.focus = Focus::Tree;
            }
            1 => self.dispatch(CommandId::Search),
            2 => self.dispatch(CommandId::Recent),
            3 => self.dispatch(CommandId::History),
            4 => {
                self.ai.open = true;
                self.focus = Focus::Ai;
            }
            _ => self.dispatch(CommandId::Settings),
        }
    }
    fn select_tree(&mut self) {
        if let Some(e) = self.ws.entries.get(self.tree_index).cloned() {
            if e.dir {
                self.ws.toggle(&e.path);
            } else {
                self.open(&e.path);
            }
        }
    }
    fn cycle_focus(&mut self, backward: bool) {
        let mut all = vec![Focus::Rail];
        if self.tree_open {
            all.push(Focus::Tree);
        }
        all.push(Focus::Editor);
        if self.cases.open {
            all.push(Focus::Tests);
        } else if self.console.open {
            all.extend([Focus::Input, Focus::Output]);
        }
        if self.ai.open {
            all.push(Focus::Ai);
        }
        let p = all.iter().position(|f| *f == self.focus).unwrap_or(0);
        self.focus = all[(p + all.len() + if backward { all.len() - 1 } else { 1 }) % all.len()];
    }
    fn cycle_tab(&mut self, backward: bool) {
        let n = self.docs.len();
        if n > 0 {
            self.current = (self.current + if backward { n - 1 } else { 1 }) % n;
            self.mode = Mode::Normal;
            self.focus = Focus::Editor;
        }
    }
    pub fn leader_hint(&self) -> Option<&'static str> {
        self.leader.map(|(prefix, _)| match prefix {
            Some('f') => "f Files  g Live grep  b Buffers",
            Some('c') => "r Compile & run",
            _ => "f Find  e Explorer  w Save  n Neovim  c Code  ? Commands",
        })
    }

    fn leader_key(&mut self, key: KeyEvent) -> bool {
        if let Some((prefix, _)) = self.leader.take() {
            if key.code == K::Esc {
                return true;
            }
            let K::Char(letter) = key.code else {
                return false;
            };
            if key.modifiers.intersects(M::CONTROL | M::ALT) {
                return false;
            }
            match (prefix, letter) {
                (None, 'f' | 'c') => self.leader = Some((Some(letter), Instant::now())),
                (None, 'e') => self.dispatch(CommandId::Explorer),
                (None, 'w') => self.dispatch(CommandId::Save),
                (None, 'n') => self.dispatch(CommandId::Neovim),
                (None, '?') => self.overlay(Dialog::Palette),
                (Some('f'), 'f') => self.dispatch(CommandId::Open),
                (Some('f'), 'g') => self.dispatch(CommandId::Search),
                (Some('f'), 'b') => self.dispatch(CommandId::Buffers),
                (Some('c'), 'r') => self.dispatch(CommandId::Run),
                _ => return false,
            }
            return true;
        }
        if key.code == K::Char(' ')
            && key.modifiers.is_empty()
            && (self.focus == Focus::Tree
                || self.focus == Focus::Rail
                || (self.focus == Focus::Editor && self.mode == Mode::Normal))
        {
            self.leader = Some((None, Instant::now()));
            return true;
        }
        false
    }

    pub fn return_from_neovim(
        &mut self,
        path: &Path,
        status: io::Result<std::process::ExitStatus>,
    ) {
        let Some(doc) = self.docs.iter_mut().find(|doc| doc.path == path) else {
            return;
        };
        let previous = match doc.refresh_from_disk() {
            Ok(previous) => previous,
            Err(error) => {
                self.tell(format!("Could not reload file: {error}"), true);
                return;
            }
        };
        if let Some(source) = previous {
            self.record_history(path, "Neovim", "Previous version", Some(&source));
        }
        match status {
            Ok(code) if code.success() => self.tell("Returned from Neovim", false),
            Ok(code) => self.tell(format!("Neovim exited with {code}"), true),
            Err(error) => self.tell(format!("Could not start Neovim: {error}"), true),
        }
    }

    pub fn completion_preview(&self) -> Option<(&str, &str)> {
        if self.focus != Focus::Editor || self.mode != Mode::Insert || self.overlay.is_some() {
            return None;
        }
        self.completion.as_ref()?.preview(self.doc()?)
    }

    fn accept_completion(&mut self) {
        if let Some((_, suffix)) = self.completion_preview() {
            let suffix = suffix.to_owned();
            self.completion = None;
            self.doc_mut().unwrap().insert(&suffix);
        }
    }

    pub fn cancel_ctrl_tap(&mut self) {
        self.ctrl_pressed = None;
    }

    fn modifier_key(&mut self, modifier: ModifierKeyCode, k: KeyEvent) {
        let ctrl = matches!(
            modifier,
            ModifierKeyCode::LeftControl | ModifierKeyCode::RightControl
        );
        if self.ctrl_tap_supported && ctrl && k.modifiers.difference(M::CONTROL).is_empty() {
            match k.kind {
                KeyEventKind::Press
                    if self.ctrl_pressed.is_none() && self.completion_preview().is_some() =>
                {
                    self.ctrl_pressed = Some((modifier, Instant::now()));
                }
                KeyEventKind::Release
                    if self.ctrl_pressed.take().is_some_and(|(pressed, at)| {
                        pressed == modifier && at.elapsed() <= Duration::from_millis(500)
                    }) =>
                {
                    self.accept_completion()
                }
                _ => self.cancel_ctrl_tap(),
            }
        } else if k.kind != KeyEventKind::Release || ctrl {
            self.cancel_ctrl_tap();
        }
    }

    pub fn key(&mut self, mut k: KeyEvent) {
        if let K::Modifier(modifier) = k.code {
            self.modifier_key(modifier, k);
            return;
        }
        if k.kind == KeyEventKind::Release {
            return;
        }
        self.cancel_ctrl_tap();
        // Crossterm substitutes the shifted character from Kitty's alternate key
        // code and clears Shift. Preserve shifted letter shortcuts.
        if self.ctrl_tap_supported
            && k.modifiers.contains(M::CONTROL)
            && matches!(k.code, K::Char(ch) if ch.is_ascii_uppercase())
        {
            k.modifiers.insert(M::SHIFT);
        }
        if self.cases.editor.is_some() {
            self.test_case_editor_key(k);
            return;
        }
        if self.focus == Focus::Editor && self.mode == Mode::Insert && self.overlay.is_none() {
            match (k.code, k.modifiers) {
                (K::Char(' '), M::CONTROL) if !self.ctrl_tap_supported => {
                    self.accept_completion();
                    return;
                }
                (K::Char('/'), M::ALT) => {
                    if let Some(completion) = &mut self.completion {
                        completion.next();
                    } else {
                        self.completion = completion::suggest(&self.docs, self.current);
                    }
                    return;
                }
                _ => {}
            }
        }
        self.completion = None;
        let control = k.modifiers.contains(M::CONTROL);
        let shift = k.modifiers.contains(M::SHIFT);
        if let Some(overlay) = &self.overlay {
            if control && matches!(k.code, K::Char('v' | 'V')) {
                if !matches!(
                    overlay.dialog,
                    Dialog::AiReview(_)
                        | Dialog::ReviewCaseImport(_)
                        | Dialog::Confirm(_)
                        | Dialog::Message(_)
                        | Dialog::Settings
                        | Dialog::FileActions(_)
                ) {
                    self.dispatch(CommandId::Paste);
                }
            } else {
                self.overlay_key(k);
            }
            return;
        }
        if self.leader_key(k) {
            return;
        }
        if control && (self.mode != Mode::Insert || self.focus != Focus::Editor) {
            let destination = match k.code {
                K::Char('h') | K::Backspace => {
                    self.tree_open = true;
                    Some(Focus::Tree)
                }
                K::Char('l') if self.focus != Focus::Editor => Some(Focus::Editor),
                K::Char('l') if self.ai.open => Some(Focus::Ai),
                K::Char('l') => return,
                K::Char('j') if self.focus != Focus::Input => {
                    self.cases.open = false;
                    self.console.open = true;
                    Some(Focus::Input)
                }
                K::Char('k') => Some(Focus::Editor),
                _ => None,
            };
            if let Some(focus) = destination {
                self.focus = focus;
                return;
            }
        }
        if self.focus == Focus::Ai {
            match (k.code, control, k.modifiers.contains(M::ALT)) {
                (K::Char('e'), false, true) => {
                    self.ai.mode = self.ai.mode.next();
                    return;
                }
                (K::Char('i' | 'I'), false, true) => {
                    self.start_case_import();
                    return;
                }
                (K::Char('t'), true, _) => {
                    self.overlay(Dialog::AiPrompts);
                    return;
                }
                (K::Char('r'), true, _) => {
                    self.show_ai_edit();
                    return;
                }
                _ => {}
            }
        }
        if k.modifiers.contains(M::ALT) {
            if let K::Char(key @ '1'..='6') = k.code {
                self.nav = (key as u8 - b'1') as usize;
                self.activate_nav();
                return;
            }
        }
        if control {
            let command = match k.code {
                K::Char('p' | 'P') if shift => {
                    self.overlay(Dialog::Palette);
                    return;
                }
                K::Char('p') => Some(CommandId::Open),
                K::Char('f') => Some(CommandId::Search),
                K::Char('e') => Some(CommandId::Explorer),
                K::Char('n') => Some(CommandId::New),
                K::Char('s') => Some(CommandId::Save),
                K::Char('w') => Some(CommandId::Close),
                K::Char('q') => Some(CommandId::Quit),
                K::Char('c') => Some(CommandId::Copy),
                K::Char('x') if matches!(self.focus, Focus::Input | Focus::Ai) => {
                    let selected = if self.focus == Focus::Ai {
                        self.ai.draft.cut()
                    } else {
                        self.console.input.cut()
                    };
                    self.copy_value(selected);
                    return;
                }
                K::Char('y') if self.focus == Focus::Ai => {
                    self.copy_value(self.ai.turns.last().map(|turn| turn.answer.clone()));
                    return;
                }
                K::Char('y') if self.focus == Focus::Editor => {
                    if let Some(doc) = self.doc_mut() {
                        doc.undo(true);
                    }
                    return;
                }
                K::Char('y') => Some(CommandId::Copy),
                K::Char('v') => Some(CommandId::Paste),
                K::Tab => {
                    self.cycle_tab(shift);
                    return;
                }
                K::BackTab => {
                    self.cycle_tab(true);
                    return;
                }
                _ => None,
            };
            if let Some(command) = command {
                self.dispatch(command);
                return;
            }
        }
        if let K::F(number) = k.code {
            match number {
                1 => self.overlay(Dialog::Palette),
                2 => self.dispatch(CommandId::FileActions),
                3 => self.cycle_tab(shift),
                4 => self.dispatch(CommandId::Console),
                5 => self.dispatch(CommandId::Run),
                6 => self.dispatch(CommandId::Stop),
                7 => self.dispatch(CommandId::Errors),
                8 => self.dispatch(CommandId::Ai),
                9 => self.dispatch(CommandId::Refresh),
                10 => self.dispatch(CommandId::TestCases),
                11 => self.dispatch(CommandId::RunHistory),
                12 => self.dispatch(CommandId::BigO),
                _ => {}
            }
            return;
        }
        if k.code == K::BackTab
            || k.code == K::Tab && (self.focus != Focus::Editor || self.mode != Mode::Insert)
        {
            self.cycle_focus(k.code == K::BackTab);
            return;
        }
        match self.focus {
            Focus::Rail => match k.code {
                K::Up | K::Char('k') => self.nav = self.nav.saturating_sub(1),
                K::Down | K::Char('j') => self.nav = (self.nav + 1).min(NAV.len() - 1),
                K::Enter | K::Right => self.activate_nav(),
                K::Esc => self.focus = Focus::Editor,
                _ => {}
            },
            Focus::Tree => match k.code {
                K::Up | K::Char('k') => self.tree_index = self.tree_index.saturating_sub(1),
                K::Down | K::Char('j') => {
                    self.tree_index =
                        (self.tree_index + 1).min(self.ws.entries.len().saturating_sub(1))
                }
                K::Enter | K::Right | K::Char('l') => self.select_tree(),
                K::Left | K::Char('h') => {
                    if let Some(entry) = self.ws.entries.get(self.tree_index).cloned() {
                        if self.ws.expanded.contains(&entry.path) {
                            self.ws.toggle(&entry.path);
                        } else if let Some(parent) = entry.path.parent() {
                            if let Some(i) =
                                self.ws.entries.iter().position(|item| item.path == parent)
                            {
                                self.tree_index = i;
                            } else {
                                self.focus = Focus::Rail;
                            }
                        }
                    }
                }
                K::Char('/') => self.overlay(Dialog::QuickOpen),
                K::Esc => self.focus = Focus::Editor,
                _ => {}
            },
            Focus::Editor => self.editor_key(k),
            Focus::Input => self.input_key(k),
            Focus::Output => match k.code {
                K::Up | K::Char('k') => self.console.scroll_by(-1),
                K::Down | K::Char('j') => self.console.scroll_by(1),
                K::PageUp => self.console.scroll_by(-8),
                K::PageDown => self.console.scroll_by(8),
                K::Home => self.console.scroll = if self.console.errors { 0 } else { usize::MAX },
                K::End => self.console.scroll = if self.console.errors { usize::MAX } else { 0 },
                K::Esc => self.focus = Focus::Editor,
                _ => {}
            },
            Focus::Ai => self.ai_key(k),
            Focus::Tests => self.test_case_key(k),
        }
    }
    fn ai_key(&mut self, k: KeyEvent) {
        match k.code {
            K::Enter if k.modifiers.intersects(M::SHIFT | M::ALT) => self.ai.draft.insert("\n"),
            K::Enter => {
                if self.send_ai(self.ai.draft.text().trim().to_owned(), self.ai.mode) {
                    self.ai.draft.clear();
                }
            }
            K::PageUp => self.ai.scroll = self.ai.scroll.saturating_add(8),
            K::PageDown => self.ai.scroll = self.ai.scroll.saturating_sub(8),
            K::Esc => {
                self.ai.open = false;
                self.focus = Focus::Editor;
            }
            _ => self.ai.draft.key(k, self.hits.ai_draft.width),
        }
    }
    fn input_key(&mut self, k: KeyEvent) {
        match k.code {
            K::Enter => self.console.input.insert("\n"),
            K::PageUp => self.console.input.scroll(-5),
            K::PageDown => self.console.input.scroll(5),
            K::Esc => self.focus = Focus::Editor,
            _ => self.console.input.key(k, self.hits.input.width),
        }
    }
    fn editor_key(&mut self, k: KeyEvent) {
        let selection = k.modifiers.contains(M::SHIFT) || self.mode == Mode::Visual;
        let insert = self.mode == Mode::Insert;
        let ctrl = k.modifiers.contains(M::CONTROL);
        let Some(d) = self.doc_mut() else {
            if matches!(k.code, K::Enter | K::Char('i')) {
                self.overlay(Dialog::QuickOpen);
            }
            return;
        };
        match k.code {
            K::Esc => {
                d.anchor = None;
                self.mode = Mode::Normal;
            }
            K::Left => d.horizontal(-1, selection),
            K::Right => d.horizontal(1, selection),
            K::Up => d.vertical(-1, selection),
            K::Down => d.vertical(1, selection),
            K::PageUp => d.vertical(-15, selection),
            K::PageDown => d.vertical(15, selection),
            K::Home => d.edge(false, selection),
            K::End => d.edge(true, selection),
            K::Char('z' | 'Z') if ctrl => {
                d.undo(k.modifiers.contains(M::SHIFT));
                if self.mode == Mode::Visual {
                    self.mode = Mode::Normal;
                }
            }
            K::Char('a' | 'A') if ctrl => {
                d.anchor = Some(Position::default());
                d.cursor = Position {
                    row: d.lines.len() - 1,
                    byte: d.lines.last().unwrap().len(),
                };
                self.mode = Mode::Visual;
            }
            K::Char(_) if ctrl || k.modifiers.contains(M::ALT) => {}
            K::Backspace if insert => {
                d.backspace();
                self.completion = completion::suggest(&self.docs, self.current);
            }
            K::Delete if insert || selection => {
                d.erase(false);
                if !insert {
                    self.mode = Mode::Normal;
                }
            }
            K::Enter if insert => d.newline(),
            K::Tab if insert => {
                let count = TAB_SIZE - d.column() % TAB_SIZE;
                d.insert(&" ".repeat(count));
            }
            K::Char(c) if insert && !ctrl && !c.is_control() => {
                d.type_char(c);
                if completion::identifier_char(c) {
                    self.completion = completion::suggest(&self.docs, self.current);
                }
            }
            K::Char('i') if !ctrl => {
                d.anchor = None;
                self.mode = Mode::Insert;
            }
            K::Char('a') if !ctrl => {
                if d.cursor.byte < d.lines[d.cursor.row].len() {
                    d.horizontal(1, false);
                } else {
                    d.edge(true, false);
                }
                self.mode = Mode::Insert;
            }
            K::Char('v') if !ctrl => {
                d.anchor = Some(d.cursor);
                self.mode = Mode::Visual;
            }
            K::Char('h') => d.horizontal(-1, selection),
            K::Char('l') => d.horizontal(1, selection),
            K::Char('j') => d.vertical(1, selection),
            K::Char('k') => d.vertical(-1, selection),
            K::Char('0') => d.edge(false, selection),
            K::Char('$') => d.edge(true, selection),
            K::Char('g') => d.point(0, 0, selection),
            K::Char('G') => d.point(d.lines.len() - 1, 0, selection),
            K::Char('x' | 'd') => {
                d.erase(false);
                self.mode = Mode::Normal;
            }
            K::Char('u') => {
                d.undo(false);
                self.mode = Mode::Normal;
            }
            K::Char('y') => self.copy(),
            K::Char('p') => {
                let text = self.clipboard.clone();
                self.paste(&text);
            }
            K::Char(':') => self.overlay(Dialog::Palette),
            K::Char('/') => self.overlay(Dialog::Search),
            _ => {}
        }
    }
    fn overlay_key(&mut self, k: KeyEvent) {
        let Some(p) = self.overlay.as_mut() else {
            return;
        };
        if matches!(p.dialog, Dialog::ReviewCaseImport(_)) {
            self.case_import_review_key(k);
            return;
        }
        if matches!(p.dialog, Dialog::AiReview(_)) {
            match k.code {
                K::Esc | K::Enter => self.overlay = None,
                K::Up | K::Char('k') => p.selected = p.selected.saturating_sub(1),
                K::Down | K::Char('j') => p.selected = p.selected.saturating_add(1),
                K::PageUp => p.selected = p.selected.saturating_sub(8),
                K::PageDown => p.selected = p.selected.saturating_add(8),
                K::Home => p.selected = 0,
                K::End => p.selected = usize::MAX,
                _ => {}
            }
            return;
        }
        let code = match (k.code, k.modifiers.contains(M::CONTROL)) {
            (K::Char('j'), true) => K::Down,
            (K::Char('k'), true) => K::Up,
            (code, _) => code,
        };
        match code {
            K::Esc => {
                self.overlay = None;
                return;
            }
            K::Backspace => {
                p.query.pop();
                self.changed_query();
                return;
            }
            K::Up => {
                p.selected = p.selected.saturating_sub(1);
                return;
            }
            K::Down | K::PageDown => {
                let selected = p
                    .selected
                    .saturating_add(if code == K::PageDown { 8 } else { 1 });
                let max = self.choices().len().saturating_sub(1);
                self.overlay.as_mut().unwrap().selected = selected.min(max);
                return;
            }
            K::PageUp => {
                p.selected = p.selected.saturating_sub(8);
                return;
            }
            K::Char(c) if !k.modifiers.contains(M::CONTROL) && !c.is_control() => {
                p.query.push(c);
                self.changed_query();
                return;
            }
            K::Enter => {}
            _ => return,
        }
        let selected = p.selected;
        let requires_choice = !matches!(
            &p.dialog,
            Dialog::Confirm(_) | Dialog::New(..) | Dialog::Rename(_) | Dialog::Message(_)
        );
        let choice = self.choices().into_iter().nth(selected);
        if choice.is_none() && requires_choice {
            return;
        }
        let overlay = self.overlay.take().unwrap();
        match overlay.dialog {
            Dialog::Confirm(action) => self.confirm(action),
            Dialog::New(parent, dir) => {
                let result = self.ws.new_path(&parent, &overlay.query).and_then(|p| {
                    if dir {
                        fs::create_dir(&p)?;
                    } else {
                        self.ws.create_file(&p)?;
                    }
                    Ok(p)
                });
                match result {
                    Ok(p) => {
                        self.ws.expanded.insert(parent);
                        self.ws.refresh();
                        if !dir {
                            self.open(&p);
                        }
                    }
                    Err(e) => self.tell(e.to_string(), true),
                }
            }
            Dialog::Rename(path) => {
                if self
                    .saving
                    .as_ref()
                    .is_some_and(|save| save.path.starts_with(&path))
                {
                    self.tell("Wait for the file to finish saving", false);
                    return;
                }
                let Some(parent) = path.parent() else {
                    return;
                };
                let result = self.ws.new_path(parent, &overlay.query).and_then(|p| {
                    if p.symlink_metadata().is_ok() {
                        return Err(io::Error::other("That name already exists"));
                    }
                    fs::rename(&path, &p)?;
                    Ok(p)
                });
                match result {
                    Ok(new) => {
                        let cases = self.rename_test_cases(&path, &new);
                        for doc in &mut self.docs {
                            if doc.path.starts_with(&path) {
                                remap_path(&mut doc.path, &path, &new);
                                doc.invalidate_diagnostics();
                            }
                        }
                        for recent in &mut self.ws.state.recent {
                            remap_path(recent, &path, &new);
                        }
                        let history = self.ws.history.rename(&path, &new);
                        if let Some(running) = &mut self.active_run {
                            remap_path(&mut running.path, &path, &new);
                        }
                        if let Some(edit) = &mut self.ai.saved_edit {
                            remap_path(&mut edit.path, &path, &new);
                        }
                        self.ws.expanded = self
                            .ws
                            .expanded
                            .drain()
                            .map(|mut folder| {
                                remap_path(&mut folder, &path, &new);
                                folder
                            })
                            .collect();
                        self.ws.refresh();
                        let focus = self.focus;
                        let tree_open = self.tree_open;
                        self.locate(&new);
                        self.focus = focus;
                        self.tree_open = tree_open;
                        match (cases, history) {
                            (Ok(()), Ok(())) => self.tell("Renamed", false),
                            (Err(error), _) => self.tell(
                                format!("File renamed. Could not move test cases. {error}"),
                                true,
                            ),
                            (_, Err(error)) => self.tell(
                                format!("File renamed. Could not move Local History. {error}"),
                                true,
                            ),
                        }
                    }
                    Err(e) => self.tell(e.to_string(), true),
                }
            }
            Dialog::Message(_) => {}
            Dialog::ImportCases { target, .. } => {
                if let Some(Choice {
                    action: PopupAction::ImportCases(path),
                    ..
                }) = choice
                {
                    self.preview_case_import(path, target);
                }
            }
            dialog => {
                if let Some(c) = choice {
                    match c.action {
                        PopupAction::Command(command) => self.dispatch(command),
                        PopupAction::MoveCases(path) => {
                            self.overlay(Dialog::Confirm(Confirm::MoveCases(path)));
                        }
                        PopupAction::ImportCases(_) => {
                            unreachable!("case import uses its file picker")
                        }
                        PopupAction::Open(p, row) => {
                            if let Err(error) = self.opened(&p) {
                                self.tell(error.to_string(), true);
                            } else if let Some(row) = row {
                                self.doc_mut().unwrap().point(row, 0, false);
                            }
                        }
                        PopupAction::OpenAt(p, row, col) => {
                            if let Err(error) = self.opened(&p) {
                                self.tell(error.to_string(), true);
                            } else if let Some(doc) = self.doc_mut() {
                                doc.point(row, col, false);
                            }
                        }
                        PopupAction::History(id) => match self.ws.history.load(id) {
                            Ok((event, Some(snapshot))) => {
                                self.overlay(Dialog::Confirm(Confirm::Restore(
                                    event.path, snapshot,
                                )));
                            }
                            Ok((event, None)) => {
                                self.overlay(Dialog::Message(format!(
                                    "{}\n{}\nUnix time {}",
                                    self.ws.path_label(&event.path),
                                    event.detail,
                                    event.timestamp
                                )));
                            }
                            Err(error) => self
                                .tell(format!("Could not read the history entry. {error}"), true),
                        },
                        PopupAction::RestoreRun(id) => self.restore_run(id),
                        PopupAction::Settings(i) => {
                            if i == 0 {
                                self.ws.state.ascii = !self.ws.state.ascii;
                            } else {
                                self.ws.state.mouse = !self.ws.state.mouse;
                            }
                            let _ = self.ws.persist();
                            self.overlay(Dialog::Settings);
                            self.overlay.as_mut().unwrap().selected = i;
                        }
                        PopupAction::AiPrompt(i) => {
                            if i == 5 {
                                self.analyze_complexity();
                            } else {
                                let (_, prompt, mode) = PROMPTS[i];
                                self.ai.mode = mode;
                                let mut text = String::new();
                                if !self.ai.draft.text().is_empty() {
                                    text.push('\n');
                                }
                                text.push_str(prompt);
                                self.ai.draft.append(&text);
                            }
                        }
                        PopupAction::File(i) => {
                            if let Dialog::FileActions(p) = dialog {
                                match i {
                                    0 => {
                                        if p.is_dir() {
                                            self.ws.toggle(&p);
                                        } else {
                                            self.open(&p);
                                        }
                                    }
                                    1 => self.overlay(Dialog::New(directory(&p), false)),
                                    2 => self.overlay(Dialog::New(directory(&p), true)),
                                    3 if p != self.ws.root => self.overlay(Dialog::Rename(p)),
                                    4 if p != self.ws.root => {
                                        self.overlay(Dialog::Confirm(Confirm::Delete(p)))
                                    }
                                    5 => self.locate(&p),
                                    _ => self.tell("The workspace root is protected", true),
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    fn locate(&mut self, p: &Path) {
        let mut parent = p.parent();
        while let Some(q) = parent.filter(|q| q.starts_with(&self.ws.root)) {
            self.ws.expanded.insert(q.to_owned());
            parent = q.parent();
        }
        self.ws.rebuild_tree();
        if let Some(i) = self.ws.entries.iter().position(|e| e.path == p) {
            self.tree_index = i;
        }
        self.tree_open = true;
        self.focus = Focus::Tree;
    }
    fn confirm(&mut self, action: Confirm) {
        match action {
            Confirm::Quit if self.saving.is_some() => {
                self.tell("Wait for the file to finish saving", false);
            }
            Confirm::Quit => self.exit = true,
            Confirm::DeleteCase(id) => self.remove_test_case(id),
            Confirm::MoveCases(path) => self.move_test_cases(&path),
            Confirm::Close(i) => {
                if self
                    .saving
                    .as_ref()
                    .is_some_and(|save| self.docs.get(i).is_some_and(|doc| doc.path == save.path))
                {
                    self.tell("Wait for this file to finish saving", false);
                } else {
                    self.close(i);
                }
            }
            Confirm::Delete(path) => {
                if self
                    .saving
                    .as_ref()
                    .is_some_and(|save| save.path.starts_with(&path))
                {
                    self.tell("Wait for the file to finish saving", false);
                    return;
                }
                if self
                    .docs
                    .iter()
                    .any(|d| d.path.starts_with(&path) && d.dirty)
                {
                    self.tell("Save or close changed tabs before deleting", true);
                    return;
                }
                let result = self.ws.valid_path(&path).and_then(|p| {
                    if p.is_dir() {
                        fs::remove_dir(p)
                    } else {
                        fs::remove_file(p)
                    }
                });
                match result {
                    Ok(()) => {
                        if let Some(index) = self.docs.iter().position(|doc| doc.path == path) {
                            self.close(index);
                        }
                        self.ws.state.recent.retain(|recent| recent != &path);
                        self.ws.expanded.remove(&path);
                        self.ws.refresh();
                        self.tree_index =
                            self.tree_index.min(self.ws.entries.len().saturating_sub(1));
                        self.tell("Deleted", false);
                    }
                    Err(e) => self.tell(e.to_string(), true),
                }
            }
            Confirm::Restore(path, text) => {
                if self.opened(&path).is_ok() {
                    self.doc_mut()
                        .unwrap()
                        .replace_all(&text.replace("\r\n", "\n"));
                    self.tell(
                        "Snapshot loaded in editor. Save to write it to disk.",
                        false,
                    );
                } else {
                    self.tell("Could not open the original file", true);
                }
            }
        }
    }
    fn show_ai_edit(&mut self) {
        if self.ai_busy() {
            self.tell("Wait for the current AI request to finish", false);
        } else if let Some(edit) = self.ai.saved_edit.clone() {
            self.overlay(Dialog::AiReview(edit));
        } else {
            self.tell("No saved AI changes yet", false);
        }
    }
    fn point_input(&mut self, focus: Focus, e: MouseEvent, selecting: bool) {
        let (rect, field) = if focus == Focus::Ai {
            (self.hits.ai_draft, &mut self.ai.draft)
        } else {
            (self.hits.input, &mut self.console.input)
        };
        if rect.is_empty() {
            return;
        }
        let row = e.row.saturating_sub(rect.y).min(rect.height - 1);
        let col = e.column.saturating_sub(rect.x).min(rect.width);
        field.point(rect.width, usize::from(row), usize::from(col), selecting);
        self.focus = focus;
    }
    pub fn mouse(&mut self, e: MouseEvent) {
        if !self.ws.state.mouse || self.overlay.is_some() {
            return;
        }
        if !matches!(e.kind, MouseEventKind::Moved) {
            self.cancel_ctrl_tap();
            self.completion = None;
        }
        if self.test_cases_mouse(e) {
            return;
        }
        let has =
            |r: Rect| e.column >= r.x && e.column < r.right() && e.row >= r.y && e.row < r.bottom();
        match e.kind {
            MouseEventKind::Down(MouseButton::Left) => {
                self.input_drag = if has(self.hits.ai_draft) {
                    Some(Focus::Ai)
                } else if has(self.hits.input) {
                    Some(Focus::Input)
                } else {
                    None
                };
                if let Some(focus) = self.input_drag {
                    self.point_input(focus, e, e.modifiers.contains(M::SHIFT));
                    return;
                }
            }
            MouseEventKind::Drag(MouseButton::Left) => {
                if let Some(focus) = self.input_drag {
                    self.point_input(focus, e, true);
                    return;
                }
            }
            MouseEventKind::Up(MouseButton::Left) => self.input_drag = None,
            _ => {}
        }
        if matches!(e.kind, MouseEventKind::Down(MouseButton::Left)) {
            if let Some(i) = self.hits.rail.iter().position(|r| has(*r)) {
                self.nav = i;
                self.activate_nav();
                return;
            }
            if has(self.hits.tab_overflow) {
                self.dispatch(CommandId::Buffers);
                return;
            }
            if let Some((i, r)) = self.hits.tabs.iter().find(|(_, r)| has(*r)).copied() {
                if e.column == r.right() - 2 {
                    self.request_close(i);
                } else if i != self.current || self.focus != Focus::Editor {
                    self.current = i;
                    self.focus = Focus::Editor;
                    self.mode = Mode::Normal;
                }
                return;
            }
            if has(self.hits.tree_search) {
                self.overlay(Dialog::QuickOpen);
                return;
            }
            if has(self.hits.tree) {
                let index = self.hits.tree_top + usize::from(e.row - self.hits.tree.y);
                if index < self.ws.entries.len() {
                    self.tree_index = index;
                    self.focus = Focus::Tree;
                    self.select_tree();
                }
                return;
            }
            if has(self.hits.console_tabs) {
                self.console.errors = e.column >= self.hits.console_tabs.x + 14;
                self.console.scroll = 0;
                self.focus = Focus::Output;
                return;
            }
            if has(self.hits.output) {
                self.focus = Focus::Output;
                return;
            }
            if has(self.hits.ai) {
                self.focus = Focus::Ai;
                if has(self.hits.ai_import) {
                    self.start_case_import();
                    return;
                }
                if has(self.hits.ai_bigo) {
                    self.analyze_complexity();
                    return;
                }
                if has(self.hits.ai_edit) {
                    self.ai.mode = self.ai.mode.next();
                }
                if has(self.hits.ai_prompt) {
                    self.overlay(Dialog::AiPrompts);
                }
                if has(self.hits.ai_review) {
                    self.show_ai_edit();
                }
                return;
            }
        }
        if has(self.hits.editor)
            && matches!(
                e.kind,
                MouseEventKind::Down(MouseButton::Left) | MouseEventKind::Drag(MouseButton::Left)
            )
        {
            let row = usize::from(e.row - self.hits.editor.y);
            let col = usize::from(
                e.column
                    .saturating_sub(self.hits.editor.x + self.hits.gutter),
            );
            self.focus = Focus::Editor;
            if let Some(d) = self.doc_mut() {
                d.point(
                    row + d.top,
                    col + d.left,
                    matches!(e.kind, MouseEventKind::Drag(_)) || e.modifiers.contains(M::SHIFT),
                );
            }
        }
        let delta = match e.kind {
            MouseEventKind::ScrollUp => -3,
            MouseEventKind::ScrollDown => 3,
            _ => 0,
        };
        if delta != 0 {
            if has(self.hits.editor) {
                let height = usize::from(self.hits.editor.height);
                if let Some(d) = self.doc_mut() {
                    d.scroll(delta, height);
                }
            } else if has(self.hits.tree) {
                self.tree_index = self
                    .tree_index
                    .saturating_add_signed(delta)
                    .min(self.ws.entries.len().saturating_sub(1));
            } else if has(self.hits.output) {
                self.console.scroll_by(delta);
            } else if has(self.hits.input) {
                self.console.input.scroll(delta);
            } else if has(self.hits.ai_draft) {
                self.ai.draft.scroll(delta);
            } else if has(self.hits.ai) {
                self.ai.scroll = self.ai.scroll.saturating_add_signed(-delta);
            }
        }
    }
}
fn on(value: bool) -> &'static str {
    if value {
        "On"
    } else {
        "Off"
    }
}
fn matches_query(label: &str, q: &str) -> bool {
    let label = label.to_lowercase();
    q.split_whitespace().all(|word| label.contains(word))
}
fn remap_path(path: &mut PathBuf, old: &Path, new: &Path) {
    if let Ok(relative) = path.strip_prefix(old) {
        *path = if relative.as_os_str().is_empty() {
            new.to_owned()
        } else {
            new.join(relative)
        };
    }
}
fn directory(p: &Path) -> PathBuf {
    if p.is_dir() {
        p.to_owned()
    } else {
        p.parent().unwrap_or(p).to_owned()
    }
}
pub(crate) fn clean(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control() || matches!(c, '\r' | '\n' | '\t'))
        .collect::<String>()
        .replace("\r\n", "\n")
        .replace('\r', "\n")
}
fn append(s: &mut String, value: &str) {
    s.push_str(&clean(value));
    const LIMIT: usize = 256 * 1024;
    if s.len() > LIMIT {
        let mut start = s.len() - LIMIT;
        while !s.is_char_boundary(start) {
            start += 1;
        }
        s.drain(..start);
    }
}
fn read_clipboard() -> Option<String> {
    let output = Command::new("wl-paste")
        .args(["--no-newline", "--type", "text"])
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if output.status.success() {
        String::from_utf8(output.stdout).ok()
    } else {
        None
    }
}

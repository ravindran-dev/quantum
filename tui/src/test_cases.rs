use crate::{
    diagnostics::ErrorLines,
    editor::atomic_write,
    jobs::{self, Job, RunRequest, SuiteFinish, SuiteUpdate},
    text_input::TextInput,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs, io,
    os::fd::AsRawFd,
    path::{Path, PathBuf},
};

pub const MAX_CASES: usize = 64;
pub const FIELD_LIMIT: usize = 256 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TestCase {
    pub id: u64,
    pub name: String,
    pub input: String,
    pub expected: String,
    pub exact: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Passed,
    WrongAnswer,
    RuntimeError,
    TimedOut,
    OutputLimit,
    Stopped,
}

impl Verdict {
    pub fn label(self) -> &'static str {
        match self {
            Self::Passed => "Passed",
            Self::WrongAnswer => "Wrong Answer",
            Self::RuntimeError => "Runtime Error",
            Self::TimedOut => "Timed Out",
            Self::OutputLimit => "Output Limit",
            Self::Stopped => "Stopped",
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Mismatch {
    pub line: usize,
    pub expected: String,
    pub actual: String,
}

pub struct CaseResult {
    pub id: u64,
    pub verdict: Verdict,
    pub detail: String,
    pub mismatch: Option<Mismatch>,
    pub stdout: String,
    pub stderr: String,
    pub elapsed_ms: u64,
}

impl TestCase {
    pub fn compare(&self, output: &[u8]) -> Option<Mismatch> {
        let expected = self.expected.as_bytes();
        if self.exact && expected == output {
            return None;
        }
        let expected = (!self.exact).then(|| normalize(expected));
        let actual = (!self.exact).then(|| normalize(output));
        let expected = expected.as_deref().unwrap_or(self.expected.as_bytes());
        let actual = actual.as_deref().unwrap_or(output);
        let mut actual_lines = actual.split(|&byte| byte == b'\n');
        let mut expected_lines = expected.split(|&byte| byte == b'\n');
        for line in 1.. {
            let expected = expected_lines.next();
            let actual = actual_lines.next();
            if expected != actual {
                return Some(Mismatch {
                    line,
                    expected: show_line(expected),
                    actual: show_line(actual),
                });
            }
            if expected.is_none() {
                break;
            }
        }
        None
    }
}

fn normalize(bytes: &[u8]) -> Vec<u8> {
    let mut result = Vec::with_capacity(bytes.len());
    for part in bytes.split_inclusive(|&b| b == b'\n') {
        let has_newline = part.ends_with(b"\n");
        let line = if has_newline {
            part.strip_suffix(b"\r\n")
                .unwrap_or(&part[..part.len() - 1])
        } else {
            part
        };
        let end = line
            .iter()
            .rposition(|b| !matches!(b, b' ' | b'\t'))
            .map_or(0, |i| i + 1);
        result.extend_from_slice(&line[..end]);
        if has_newline {
            result.push(b'\n');
        }
    }
    if result.ends_with(b"\n") {
        result.pop();
    }
    result
}

fn show_line(line: Option<&[u8]>) -> String {
    let Some(line) = line else {
        return "<end of output>".into();
    };
    // Quotes and escaped control bytes make empty lines and whitespace visible.
    match std::str::from_utf8(line) {
        Ok(text) => format!("{text:?}"),
        Err(_) => format!("b\"{}\"", line.escape_ascii()),
    }
}

type Suites = BTreeMap<PathBuf, Vec<TestCase>>;

pub struct CaseStore(PathBuf);

impl CaseStore {
    pub fn new(path: PathBuf) -> Self {
        Self(path)
    }

    fn read(&self) -> io::Result<Suites> {
        match fs::read(&self.0) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Suites::new()),
            Err(error) => Err(error),
        }
    }

    pub fn load(&self, path: &Path) -> io::Result<Vec<TestCase>> {
        Ok(self.read()?.remove(path).unwrap_or_default())
    }

    fn write(&self, update: impl FnOnce(&mut Suites) -> io::Result<bool>) -> io::Result<()> {
        fs::create_dir_all(self.0.parent().unwrap())?;
        let lock = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(false)
            .open(self.0.with_extension("lock"))?;
        // Hold the advisory lock across read, conflict check, and atomic replace.
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == -1 {
            return Err(io::Error::other(
                "Another QuantumIDE session is saving test cases. Try again.",
            ));
        }
        let mut suites = self.read()?;
        if update(&mut suites)? {
            atomic_write(&self.0, &serde_json::to_vec(&suites)?)?;
        }
        Ok(())
    }

    pub fn save(&self, path: &Path, previous: &[TestCase], cases: Vec<TestCase>) -> io::Result<()> {
        self.write(|suites| {
            if suites.get(path).map(Vec::as_slice).unwrap_or_default() != previous {
                return Err(io::Error::other(
                    "Test cases changed in another window. Reopen the panel to reload them.",
                ));
            }
            if cases.is_empty() {
                suites.remove(path);
            } else {
                suites.insert(path.to_owned(), cases);
            }
            Ok(true)
        })
    }

    pub fn append(&self, path: &Path, mut added: Vec<TestCase>) -> io::Result<Vec<TestCase>> {
        let mut merged = Vec::new();
        self.write(|suites| {
            let current = suites.entry(path.to_owned()).or_default();
            if current.len() + added.len() > MAX_CASES {
                return Err(io::Error::other(format!(
                    "{} saved + {} imported would exceed the limit of {MAX_CASES} cases",
                    current.len(),
                    added.len()
                )));
            }
            let used: BTreeSet<_> = current.iter().map(|case| case.id).collect();
            let mut available = (1..).filter(|id| !used.contains(id));
            for case in &mut added {
                case.id = available.next().unwrap();
            }
            current.append(&mut added);
            merged = current.clone();
            Ok(true)
        })?;
        Ok(merged)
    }

    pub fn move_cases(
        &self,
        from: &Path,
        to: &Path,
        previous: &[TestCase],
    ) -> io::Result<Vec<TestCase>> {
        if from == to || previous.is_empty() {
            return Err(io::Error::other(
                "Choose another file to move these cases to",
            ));
        }
        let mut merged = Vec::new();
        self.write(|suites| {
            if suites.get(from).map(Vec::as_slice) != Some(previous) {
                return Err(io::Error::other(
                    "Test cases changed in another window. Reopen the panel to reload them.",
                ));
            }
            let destination = suites.entry(to.to_owned()).or_default();
            if destination.len() + previous.len() > MAX_CASES {
                return Err(io::Error::other(format!(
                    "The destination would exceed {MAX_CASES} test cases"
                )));
            }
            let ids: BTreeSet<u64> = destination
                .iter()
                .chain(previous)
                .map(|case| case.id)
                .collect();
            let mut available = (1..).filter(|id| !ids.contains(id));
            for mut case in previous.iter().cloned() {
                if destination.iter().any(|existing| existing.id == case.id) {
                    case.id = available.next().unwrap();
                }
                destination.push(case);
            }
            merged = destination.clone();
            suites.remove(from);
            Ok(true)
        })?;
        Ok(merged)
    }

    pub fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        if !self.0.exists() {
            return Ok(());
        }
        self.write(|suites| {
            let moves: Vec<_> = suites
                .keys()
                .filter_map(|path| {
                    let tail = path.strip_prefix(from).ok()?;
                    let target = if tail.as_os_str().is_empty() {
                        to.to_owned()
                    } else {
                        to.join(tail)
                    };
                    Some((path.clone(), target))
                })
                .collect();
            if moves.iter().any(|(_, target)| suites.contains_key(target)) {
                return Err(io::Error::other(
                    "Existing test cases at the destination prevented moving the old cases",
                ));
            }
            let changed = !moves.is_empty();
            for (old, new) in moves {
                let cases = suites.remove(&old).unwrap();
                suites.insert(new, cases);
            }
            Ok(changed)
        })
    }
}

pub struct CaseEditor {
    pub id: u64,
    pub fields: [TextInput; 3],
    pub active: usize,
    pub exact: bool,
}

impl CaseEditor {
    pub fn new(id: u64, name: &str, input: &str, expected: &str, exact: bool) -> Self {
        let fields = [name, input, expected].map(|text| {
            let mut field = TextInput::with_limit(FIELD_LIMIT);
            field.insert(text);
            field
        });
        Self {
            id,
            fields,
            active: 0,
            exact,
        }
    }

    pub fn to_case(&self) -> TestCase {
        let [name, input, expected] = &self.fields;
        let name = name.text().trim();
        TestCase {
            id: self.id,
            name: if name.is_empty() {
                format!("Case {}", self.id)
            } else {
                name.to_owned()
            },
            input: input.text().to_owned(),
            expected: expected.text().to_owned(),
            exact: self.exact,
        }
    }
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub enum Detail {
    #[default]
    Result,
    Expected,
    Actual,
    Errors,
}
impl Detail {
    pub const TABS: [(Self, char, &'static str, &'static str); 4] = [
        (Self::Result, '1', "Result", "Result"),
        (Self::Expected, '3', "Expected", "Exp"),
        (Self::Actual, '4', "Actual", "Out"),
        (Self::Errors, '5', "Errors", "Err"),
    ];
}

#[derive(Clone, Copy)]
pub enum RunMode {
    All,
    Selected,
    Failed,
}

#[derive(Clone, Copy)]
pub enum CaseAction {
    New,
    Edit,
    Duplicate,
    Delete,
    Move,
    Stop,
    Run(RunMode),
}

#[derive(Default)]
pub struct Panel {
    pub open: bool,
    pub path: Option<PathBuf>,
    pub cases: Vec<TestCase>,
    pub editor: Option<CaseEditor>,
    pub selected: usize,
    pub list_top: usize,
    pub detail: Detail,
    pub scroll: usize,
    pub input_focused: bool,
    pub input_scroll: usize,
    pub results: BTreeMap<u64, CaseResult>,
    pub pending: BTreeSet<u64>,
    pub build_log: String,
    pub build_error: bool,
    pub source_errors: Option<ErrorLines>,
    pub status: &'static str,
    failed: BTreeSet<u64>,
    job: Option<Job<SuiteUpdate>>,
    run_total: usize,
    run_passed: usize,
}

impl Panel {
    pub fn switch(&mut self, path: PathBuf, cases: Vec<TestCase>) {
        *self = Self {
            open: self.open,
            path: Some(path),
            cases,
            ..Self::default()
        };
    }

    pub fn current(&self) -> Option<&TestCase> {
        self.cases.get(self.selected)
    }
    pub fn running(&self) -> bool {
        self.job.is_some()
    }

    pub fn stop(&self) {
        if let Some(job) = &self.job {
            job.stop();
        }
    }

    pub fn select(&mut self, row: usize) {
        self.selected = row.min(self.cases.len().saturating_sub(1));
        self.scroll = 0;
        self.input_scroll = 0;
    }

    pub fn show_detail(&mut self, detail: Detail) {
        self.detail = detail;
        self.scroll = 0;
        self.input_focused = false;
    }

    pub fn focused_scroll(&mut self) -> &mut usize {
        if self.input_focused {
            &mut self.input_scroll
        } else {
            &mut self.scroll
        }
    }

    pub fn new_id(&self) -> u64 {
        (1..)
            .find(|id| !self.cases.iter().any(|case| case.id == *id))
            .unwrap()
    }

    pub fn changed(&mut self, id: u64, removed: bool) {
        self.results.remove(&id);
        if removed {
            self.failed.remove(&id);
        }
        self.scroll = 0;
    }

    pub fn run(&mut self, request: RunRequest, mode: RunMode) -> Result<(), &'static str> {
        let cases: Vec<_> = match mode {
            RunMode::All => self.cases.clone(),
            RunMode::Selected => self.current().cloned().into_iter().collect(),
            RunMode::Failed => self
                .cases
                .iter()
                .filter(|case| self.failed.contains(&case.id))
                .cloned()
                .collect(),
        };
        if cases.is_empty() {
            return Err(match mode {
                RunMode::Failed => "No failed cases to rerun",
                _ => "Add a test case first",
            });
        }
        self.pending = cases.iter().map(|case| case.id).collect();
        self.run_total = cases.len();
        self.run_passed = 0;
        self.results.retain(|id, _| !self.pending.contains(id));
        self.build_error = false;
        self.source_errors = None;
        self.build_log.clear();
        self.show_detail(Detail::Result);
        self.status = "Preparing";
        self.job = Some(jobs::run_suite(request, cases));
        Ok(())
    }

    pub fn tick(&mut self) -> Option<String> {
        let updates: Vec<_> = self
            .job
            .as_ref()
            .map(|job| job.rx.try_iter().take(16).collect())
            .unwrap_or_default();
        let mut completed = None;
        for update in updates {
            match update {
                SuiteUpdate::Compiling => self.status = "Compiling",
                SuiteUpdate::BuildLog(log) => self.build_log = log,
                SuiteUpdate::Diagnostics(lines) => self.source_errors = Some(lines),
                SuiteUpdate::Running => self.status = "Running",
                SuiteUpdate::Case(result) => {
                    self.pending.remove(&result.id);
                    match result.verdict {
                        Verdict::Passed => {
                            self.run_passed += 1;
                            self.failed.remove(&result.id);
                        }
                        Verdict::Stopped => {}
                        _ => {
                            self.failed.insert(result.id);
                        }
                    }
                    self.results.insert(result.id, result);
                }
                SuiteUpdate::Finished(finish) => {
                    self.status = match finish {
                        SuiteFinish::Completed => "Finished",
                        SuiteFinish::Stopped => "Stopped",
                        SuiteFinish::BuildFailed(error) => {
                            if !self.build_log.is_empty() && !self.build_log.ends_with('\n') {
                                self.build_log.push('\n');
                            }
                            self.build_log.push_str(&error);
                            self.build_error = true;
                            self.show_detail(Detail::Errors);
                            "Build failed"
                        }
                    };
                    self.pending.clear();
                    self.job = None;
                    completed = Some(if self.status == "Finished" {
                        format!("{}/{} passed", self.run_passed, self.run_total)
                    } else {
                        self.status.to_owned()
                    });
                }
            }
        }
        completed
    }
}

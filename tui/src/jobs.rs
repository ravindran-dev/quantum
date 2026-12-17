use crate::{
    diagnostics::{self, ErrorLines},
    editor::Language,
    test_cases::{CaseResult, TestCase, Verdict},
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Read, Write},
    os::{
        fd::{AsFd, AsRawFd},
        unix::process::{CommandExt, ExitStatusExt},
    },
    path::{Path, PathBuf},
    process::{Command, ExitStatus, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc::{self, Receiver, Sender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Ready,
    Compiling,
    Running,
    Analyzing,
    Completed,
    Failed,
    Stopped,
}
#[derive(Clone, Debug)]
pub enum Update {
    Phase(Phase),
    Output(bool, String),
    Diagnostics(ErrorLines),
    Finished(Outcome),
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Outcome {
    pub code: Option<i32>,
    pub signal: Option<i32>,
    pub elapsed_ms: u64,
    pub message: String,
}
pub struct Job<T = Update> {
    pub rx: Receiver<T>,
    stop: Arc<AtomicBool>,
    worker: Option<thread::JoinHandle<()>>,
}
impl<T> Job<T> {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}
impl<T> Drop for Job<T> {
    fn drop(&mut self) {
        self.stop();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[derive(Clone)]
pub struct RunRequest {
    pub workspace: PathBuf,
    pub path: PathBuf,
    pub code: String,
    pub input: String,
    pub language: Language,
}

fn start(
    work: impl FnOnce(&Sender<Update>, &AtomicBool) -> io::Result<ExitStatus> + Send + 'static,
) -> Job {
    spawn(move |tx, cancelled| {
        let clock = Instant::now();
        let result = work(tx, cancelled);
        let message = match &result {
            _ if cancelled.load(Ordering::Relaxed) => "Stopped",
            Ok(status) if status.success() => "Completed",
            Ok(_) => "Failed",
            Err(error) => {
                let _ = tx.send(Update::Output(true, format!("{error}\n")));
                "Failed"
            }
        };
        let status = result.ok();
        let _ = tx.send(Update::Finished(Outcome {
            code: status.and_then(|s| s.code()),
            signal: status.and_then(|s| s.signal()),
            elapsed_ms: clock.elapsed().as_millis() as u64,
            message: message.to_owned(),
        }));
    })
}

fn spawn<T: Send + 'static>(work: impl FnOnce(&Sender<T>, &AtomicBool) + Send + 'static) -> Job<T> {
    let (tx, rx) = mpsc::channel();
    let stop = Arc::new(AtomicBool::new(false));
    let cancelled = Arc::clone(&stop);
    let worker = thread::spawn(move || work(&tx, &cancelled));
    Job {
        rx,
        stop,
        worker: Some(worker),
    }
}

pub fn run(request: RunRequest) -> Job {
    start(move |tx, stop| {
        let mut errors = ErrorLines::new();
        let prepared = prepare(&request, |compile, source| {
            let _ = tx.send(Update::Phase(Phase::Compiling));
            let execution = execute(
                compile,
                &request.workspace,
                "",
                stop,
                Duration::from_secs(60),
                Some((tx, true)),
            )?;
            errors = build_error_lines(&request, source, &execution, stop);
            execution.status
        });
        let result = match prepared {
            Err(error) => Err(error),
            Ok(Prepared::Failed(status)) => Ok(status),
            Ok(Prepared::Ready(program)) => {
                let _ = tx.send(Update::Phase(Phase::Running));
                let execution = execute(
                    &mut program.command(),
                    &request.workspace,
                    &request.input,
                    stop,
                    Duration::from_secs(30),
                    Some((tx, false)),
                )?;
                if execution
                    .status
                    .as_ref()
                    .is_ok_and(|status| !status.success())
                {
                    errors = runtime_errors(&request, &execution.stderr.text());
                }
                execution.status
            }
        };
        if !stop.load(Ordering::Relaxed) {
            let _ = tx.send(Update::Diagnostics(errors));
        }
        result
    })
}

fn runtime_errors(request: &RunRequest, output: &str) -> ErrorLines {
    let namespace = (request.language == Language::Java)
        .then(|| java_package(&request.code))
        .flatten();
    diagnostics::runtime_errors(
        request.language,
        &request.path,
        output,
        namespace.as_deref(),
    )
}

struct Program {
    directory: tempfile::TempDir,
    template: Command,
}

impl Program {
    fn command(&self) -> Command {
        let mut command = Command::new(self.template.get_program());
        command.args(self.template.get_args());
        for (name, value) in self.template.get_envs() {
            if let Some(value) = value {
                command.env(name, value);
            } else {
                command.env_remove(name);
            }
        }
        command
    }
}

enum Prepared {
    Ready(Program),
    Failed(ExitStatus),
}

fn prepare(
    request: &RunRequest,
    compile_once: impl FnOnce(&mut Command, &Path) -> io::Result<ExitStatus>,
) -> io::Result<Prepared> {
    let (tmp, source) = source_snapshot(request)?;
    if let Some(mut compile) = compiler(request, &source, tmp.path(), false)? {
        let status = compile_once(&mut compile, &source)?;
        if !status.success() {
            return Ok(Prepared::Failed(status));
        }
    }
    let mut exec;
    match request.language {
        Language::Cpp => {
            exec = Command::new(tmp.path().join("program"));
        }
        Language::Java => {
            let namespace = java_package(&request.code);
            let name = request
                .path
                .file_stem()
                .and_then(|n| n.to_str())
                .unwrap_or("Main");
            exec = Command::new("java");
            exec.arg("-cp")
                .arg(tmp.path())
                .arg(namespace.map_or_else(|| name.to_owned(), |ns| format!("{ns}.{name}")));
        }
        Language::Python => {
            exec = Command::new("python3");
            exec.args(["-u", "-c", include_str!("run-py.py")])
                .arg(&request.path)
                .arg(&source);
        }
        Language::JavaScript => {
            let bootstrap_dir = tmp.path().join("runner");
            fs::create_dir(&bootstrap_dir)?;
            let bootstrap = bootstrap_dir.join("run-js.cjs");
            fs::write(&bootstrap, include_str!("run-js.cjs"))?;
            exec = Command::new("node");
            exec.arg("--require")
                .arg(bootstrap)
                .arg("--")
                .arg(&request.path)
                .env("QUANTUM_RUN_SNAPSHOT", &source);
        }
        _ => {
            return Err(io::Error::other(
                "Run supports C++, Python, Java and JavaScript",
            ))
        }
    }
    Ok(Prepared::Ready(Program {
        directory: tmp,
        template: exec,
    }))
}

fn source_snapshot(request: &RunRequest) -> io::Result<(tempfile::TempDir, PathBuf)> {
    let tmp = tempfile::tempdir()?;
    let source = tmp.path().join(
        request
            .path
            .file_name()
            .ok_or_else(|| io::Error::other("Missing source filename"))?,
    );
    fs::write(&source, &request.code)?;
    Ok((tmp, source))
}

fn compiler(
    request: &RunRequest,
    source: &Path,
    directory: &Path,
    check: bool,
) -> io::Result<Option<Command>> {
    let cwd = &request.workspace;
    let parent = request.path.parent().unwrap_or(cwd);
    let mut command = match request.language {
        Language::Cpp => {
            let mut command = Command::new(std::env::var_os("CXX").unwrap_or_else(|| "g++".into()));
            command
                .arg("-std=c++17")
                .arg("-iquote")
                .arg(parent)
                .arg("-I")
                .arg(cwd.join("include"))
                .args(["-x", "c++"]);
            if check {
                command.arg("-fsyntax-only");
            } else {
                command.arg("-o").arg(directory.join("program"));
            }
            command
        }
        Language::Java => {
            let namespace = java_package(&request.code);
            let package_path: PathBuf = namespace.iter().flat_map(|name| name.split('.')).collect();
            let root = if parent.ends_with(&package_path) {
                parent
                    .ancestors()
                    .nth(package_path.components().count())
                    .unwrap_or(cwd)
            } else {
                cwd
            };
            let mut command = Command::new("javac");
            command
                .args(["-J-Duser.language=en", "-J-Duser.country=US"])
                .arg("-d")
                .arg(directory)
                .arg("-sourcepath")
                .arg(std::env::join_paths([root, cwd]).map_err(io::Error::other)?);
            if check {
                command.arg("-proc:none");
            }
            command
        }
        _ => return Ok(None),
    };
    command.env("LC_ALL", "C.UTF-8").arg(source);
    Ok(Some(command))
}

pub fn check(request: RunRequest) -> Job<ErrorLines> {
    spawn(move |tx, stop| {
        let _ = tx.send(check_source(&request, stop).unwrap_or_default());
    })
}

fn check_source(request: &RunRequest, stop: &AtomicBool) -> io::Result<ErrorLines> {
    let (tmp, source) = source_snapshot(request)?;
    let compiler = compiler(request, &source, tmp.path(), true)?;
    let compiled = compiler.is_some();
    let mut command = if let Some(compiler) = compiler {
        compiler
    } else {
        match request.language {
            Language::Python => {
                let mut command = Command::new("python3");
                command
                    .args([
                        "-I",
                        "-c",
                        "import sys; compile(open(sys.argv[1], 'rb').read(), sys.argv[1], 'exec')",
                    ])
                    .arg(&source);
                command
            }
            Language::JavaScript => {
                if source
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("js"))
                {
                    if let Some(kind) = js_package_type(&request.path) {
                        fs::write(
                            tmp.path().join("package.json"),
                            format!(r#"{{"type":"{kind}"}}"#),
                        )?;
                    }
                }
                let mut command = Command::new("node");
                command
                    .env_remove("NODE_OPTIONS")
                    .arg("--check")
                    .arg(&source);
                command
            }
            _ => return Ok(ErrorLines::new()),
        }
    };
    let execution = execute(
        &mut command,
        &request.workspace,
        "",
        stop,
        Duration::from_secs(15),
        None,
    )?;
    if compiled {
        return Ok(build_error_lines(request, &source, &execution, stop));
    }
    if execution.status?.success() {
        return Ok(ErrorLines::new());
    }
    Ok(diagnostics::runtime_errors(
        request.language,
        &source,
        &execution.stderr.text(),
        None,
    ))
}

fn build_error_lines(
    request: &RunRequest,
    source: &Path,
    execution: &Execution,
    stop: &AtomicBool,
) -> ErrorLines {
    let mut errors = execution.compiler_errors(source);
    if request.language != Language::Cpp
        || errors.len() < 2
        || stop.load(Ordering::Relaxed)
        || !execution
            .status
            .as_ref()
            .is_ok_and(|status| status.code() == Some(1))
    {
        return errors;
    }
    if let Some((row, offset)) = diagnostics::missing_cpp_brace(&request.code, &errors) {
        if let Ok(verified) = check_cpp_brace(request, source, stop, offset) {
            if verified.len() < errors.len() && errors.difference(&verified).count() >= 2 {
                errors = verified;
                errors.insert(row);
            }
        }
    }
    errors
}

fn check_cpp_brace(
    request: &RunRequest,
    source: &Path,
    stop: &AtomicBool,
    offset: usize,
) -> io::Result<ErrorLines> {
    let tmp = tempfile::tempdir()?;
    let trial = tmp.path().join(source.file_name().unwrap());
    let mut code = request.code.clone();
    code.insert_str(offset, " {");
    fs::write(&trial, code)?;
    let mut command = compiler(request, &trial, tmp.path(), true)?.unwrap();
    let execution = execute(
        &mut command,
        &request.workspace,
        "",
        stop,
        Duration::from_secs(5),
        None,
    )?;
    let errors = execution.compiler_errors(&trial);
    let status = execution.status?;
    if status.success() || status.code() == Some(1) && !errors.is_empty() {
        Ok(errors)
    } else {
        Err(io::Error::other("Could not verify C++ diagnostics"))
    }
}

fn js_package_type(path: &Path) -> Option<&'static str> {
    let manifest = path
        .ancestors()
        .skip(1)
        .map(|dir| dir.join("package.json"))
        .find(|manifest| manifest.is_file())?;
    let package: serde_json::Value = serde_json::from_slice(&fs::read(manifest).ok()?).ok()?;
    match package["type"].as_str() {
        Some("module") => Some("module"),
        Some("commonjs") => Some("commonjs"),
        _ => None,
    }
}

fn java_package(mut code: &str) -> Option<String> {
    fn skip_trivia(mut source: &str) -> &str {
        loop {
            source = source.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
            source = if let Some(comment) = source.strip_prefix("//") {
                comment.split_once('\n').map_or("", |(_, rest)| rest)
            } else if let Some(comment) = source.strip_prefix("/*") {
                comment.split_once("*/").map_or("", |(_, rest)| rest)
            } else {
                return source;
            };
        }
    }
    let is_identifier = |c: char| c.is_alphanumeric() || matches!(c, '_' | '$');
    code = skip_trivia(code).strip_prefix("package")?;
    if code.starts_with(is_identifier) {
        return None;
    }
    let mut parts = Vec::new();
    loop {
        code = skip_trivia(code);
        let end = code.find(|c: char| !is_identifier(c)).unwrap_or(code.len());
        if end == 0 {
            return None;
        }
        parts.push(&code[..end]);
        code = skip_trivia(&code[end..]);
        if code.starts_with(';') {
            return Some(parts.join("."));
        }
        code = code.strip_prefix('.')?;
    }
}

pub fn chat(workspace: PathBuf, payload: serde_json::Value) -> Job {
    start(move |tx, stop| {
        let _ = tx.send(Update::Phase(Phase::Analyzing));
        let mut command = Command::new("node");
        command.args(["-e", include_str!("ai.js")]).env(
            "QUANTUM_REPO_ENV",
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env"),
        );
        process(
            &mut command,
            &workspace,
            payload.to_string(),
            tx,
            stop,
            90,
            false,
        )
    })
}

fn nonblocking(pipe: &impl AsFd) -> io::Result<()> {
    let fd = pipe.as_fd().as_raw_fd();
    // The borrowed descriptor stays owned by the pipe for both calls.
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags == -1 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } == -1 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn feed(mut pipe: impl Write, mut input: &[u8], finished: &AtomicBool) {
    while !input.is_empty() && !finished.load(Ordering::Relaxed) {
        match pipe.write(input) {
            Ok(0) => break,
            Ok(n) => input = &input[n..],
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(10));
            }
            Err(_) => break,
        }
    }
}

const STREAM_LIMIT: usize = 1024 * 1024;
const CASE_LIMIT: usize = 256 * 1024;

#[derive(Default)]
struct Capture {
    bytes: Vec<u8>,
    truncated: bool,
}

impl Capture {
    fn text(&self) -> String {
        let mut text = String::from_utf8_lossy(&self.bytes).into_owned();
        if self.truncated {
            text.push_str("\n[Output limit reached]\n");
        }
        text
    }
}

type Stream<'a> = Option<(&'a Sender<Update>, bool)>;

fn pump(mut pipe: impl Read, stream: Stream<'_>, finished: &AtomicBool) -> Capture {
    let mut buf = [0; 4096];
    let mut pending = Vec::new();
    let mut capture = Capture::default();
    let mut remaining = if stream.is_some() {
        STREAM_LIMIT
    } else {
        CASE_LIMIT
    };
    loop {
        let child_exited = finished.load(Ordering::Relaxed);
        let n = match pipe.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) if error.kind() == io::ErrorKind::WouldBlock && !child_exited => {
                thread::sleep(Duration::from_millis(10));
                continue;
            }
            Err(_) => break,
        };
        let used = n.min(remaining);
        remaining -= used;
        if stream.is_none_or(|(_, is_error)| is_error) {
            capture.bytes.extend_from_slice(&buf[..used]);
        }
        if let Some((tx, is_error)) = stream {
            pending.extend(&buf[..used]);
            let suffix = std::str::from_utf8(&pending)
                .err()
                .filter(|e| e.error_len().is_none())
                .map_or(pending.len(), |e| e.valid_up_to());
            if suffix > 0 {
                let _ = tx.send(Update::Output(
                    is_error,
                    String::from_utf8_lossy(&pending[..suffix]).into_owned(),
                ));
                pending.drain(..suffix);
            }
        }
        if used < n {
            capture.truncated = true;
            if child_exited {
                break;
            }
        }
    }
    if let Some((tx, is_error)) = stream {
        if !pending.is_empty() {
            let _ = tx.send(Update::Output(
                is_error,
                String::from_utf8_lossy(&pending).into_owned(),
            ));
        }
        if capture.truncated {
            let _ = tx.send(Update::Output(
                is_error,
                "\n[Output limit reached]\n".into(),
            ));
        }
    }
    capture
}

fn process(
    cmd: &mut Command,
    cwd: &Path,
    input: String,
    tx: &Sender<Update>,
    stop: &AtomicBool,
    secs: u64,
    compiler: bool,
) -> io::Result<ExitStatus> {
    execute(
        cmd,
        cwd,
        &input,
        stop,
        Duration::from_secs(secs),
        Some((tx, compiler)),
    )?
    .status
}

struct Execution {
    status: io::Result<ExitStatus>,
    stdout: Capture,
    stderr: Capture,
}

impl Execution {
    fn compiler_errors(&self, source: &Path) -> ErrorLines {
        let mut errors = diagnostics::compiler_errors(source, &self.stderr.text());
        errors.extend(diagnostics::compiler_errors(source, &self.stdout.text()));
        errors
    }
}

fn execute(
    cmd: &mut Command,
    cwd: &Path,
    input: &str,
    stop: &AtomicBool,
    timeout: Duration,
    stream: Stream<'_>,
) -> io::Result<Execution> {
    let program = cmd.get_program().to_string_lossy().into_owned();
    if stop.load(Ordering::Relaxed) {
        return Err(io::Error::other("Stopped"));
    }
    let mut child = cmd
        .current_dir(cwd)
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| io::Error::other(format!("Could not start {program}: {e}")))?;
    let pgid = child.id() as i32;
    let stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    if let Err(error) = nonblocking(&stdin)
        .and_then(|_| nonblocking(&stdout))
        .and_then(|_| nonblocking(&stderr))
    {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    let done = AtomicBool::new(false);
    thread::scope(|scope| {
        let input_thread = scope.spawn(|| feed(stdin, input.as_bytes(), &done));
        let reader1 = scope.spawn(|| pump(stdout, stream, &done));
        let reader2 = scope.spawn(|| pump(stderr, stream.map(|(tx, _)| (tx, true)), &done));
        let clock = Instant::now();
        let result = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Ok(status),
                Err(error) => break Err(error),
                Ok(None) => {}
            }
            if stop.load(Ordering::Relaxed) || clock.elapsed() >= timeout {
                // The child is in its own process group, including compiler helpers.
                unsafe {
                    libc::kill(-pgid, libc::SIGKILL);
                }
                let status = child.wait();
                if stop.load(Ordering::Relaxed) {
                    break status;
                }
                break Err(io::Error::new(
                    io::ErrorKind::TimedOut,
                    format!("{program} timed out after {}s", timeout.as_secs_f64()),
                ));
            }
            thread::sleep(Duration::from_millis(15));
        };
        // A child that exited can still have descendants holding its pipes open.
        unsafe {
            libc::kill(-pgid, libc::SIGKILL);
        }
        done.store(true, Ordering::Relaxed);
        let _ = input_thread.join();
        Ok(Execution {
            status: result,
            stdout: reader1.join().unwrap(),
            stderr: reader2.join().unwrap(),
        })
    })
}

pub enum SuiteUpdate {
    Compiling,
    BuildLog(String),
    Running,
    Case(CaseResult),
    Diagnostics(ErrorLines),
    Finished(SuiteFinish),
}

pub enum SuiteFinish {
    Completed,
    Stopped,
    BuildFailed(String),
}

pub fn run_suite(request: RunRequest, cases: Vec<TestCase>) -> Job<SuiteUpdate> {
    let workers = thread::available_parallelism()
        .map_or(1, |n| n.get())
        .min(4);
    run_suite_with(request, cases, workers, Duration::from_secs(5))
}

pub(crate) fn run_suite_with(
    request: RunRequest,
    cases: Vec<TestCase>,
    workers: usize,
    timeout: Duration,
) -> Job<SuiteUpdate> {
    spawn(move |tx, stop| {
        let mut build_errors = ErrorLines::new();
        let prepared = prepare(&request, |compiler, source| {
            let _ = tx.send(SuiteUpdate::Compiling);
            let run = execute(
                compiler,
                &request.workspace,
                "",
                stop,
                Duration::from_secs(60),
                None,
            )?;
            let mut log = run.stdout.text();
            if !log.is_empty() && !log.ends_with('\n') {
                log.push('\n');
            }
            log.push_str(&run.stderr.text());
            build_errors = build_error_lines(&request, source, &run, stop);
            let _ = tx.send(SuiteUpdate::BuildLog(log));
            run.status
        });
        let finish = match prepared {
            _ if stop.load(Ordering::Relaxed) => SuiteFinish::Stopped,
            Err(error) => SuiteFinish::BuildFailed(error.to_string()),
            Ok(Prepared::Failed(status)) => {
                SuiteFinish::BuildFailed(format!("Compiler exited with {status}"))
            }
            Ok(Prepared::Ready(program)) => {
                let _ = tx.send(SuiteUpdate::Running);
                let next = AtomicUsize::new(0);
                let runtime = Mutex::new(ErrorLines::new());
                thread::scope(|scope| {
                    for _ in 0..workers.max(1).min(cases.len()) {
                        scope.spawn(|| {
                            while !stop.load(Ordering::Relaxed) {
                                let Some(case) = cases.get(next.fetch_add(1, Ordering::Relaxed))
                                else {
                                    break;
                                };
                                let result = run_case(&program, case, stop, timeout);
                                if result.verdict == Verdict::RuntimeError {
                                    let errors = runtime_errors(&request, &result.stderr);
                                    runtime.lock().unwrap().extend(errors);
                                }
                                if tx.send(SuiteUpdate::Case(result)).is_err() {
                                    break;
                                }
                            }
                        });
                    }
                });
                build_errors.extend(runtime.into_inner().unwrap());
                if stop.load(Ordering::Relaxed) {
                    SuiteFinish::Stopped
                } else {
                    SuiteFinish::Completed
                }
            }
        };
        if !stop.load(Ordering::Relaxed) {
            let _ = tx.send(SuiteUpdate::Diagnostics(build_errors));
        }
        let _ = tx.send(SuiteUpdate::Finished(finish));
    })
}

fn run_case(
    program: &Program,
    case: &TestCase,
    stop: &AtomicBool,
    timeout: Duration,
) -> CaseResult {
    let clock = Instant::now();
    let execution = tempfile::tempdir_in(program.directory.path()).and_then(|cwd| {
        execute(
            &mut program.command(),
            cwd.path(),
            &case.input,
            stop,
            timeout,
            None,
        )
    });
    let elapsed_ms = clock.elapsed().as_millis() as u64;
    let (status, stdout, stderr) = match execution {
        Ok(result) => (result.status, result.stdout, result.stderr),
        Err(error) => (Err(error), Capture::default(), Capture::default()),
    };
    let (verdict, detail, mismatch) = if stop.load(Ordering::Relaxed) {
        (Verdict::Stopped, String::new(), None)
    } else {
        match status {
            Err(error) if error.kind() == io::ErrorKind::TimedOut => {
                (Verdict::TimedOut, error.to_string(), None)
            }
            Err(error) => (Verdict::RuntimeError, error.to_string(), None),
            Ok(status) if !status.success() => (Verdict::RuntimeError, status.to_string(), None),
            Ok(_) if stdout.truncated => (
                Verdict::OutputLimit,
                "Standard output exceeded 256 KiB".into(),
                None,
            ),
            Ok(_) => match case.compare(&stdout.bytes) {
                Some(diff) => (Verdict::WrongAnswer, String::new(), Some(diff)),
                None => (Verdict::Passed, String::new(), None),
            },
        }
    };
    CaseResult {
        id: case.id,
        verdict,
        detail,
        mismatch,
        stdout: stdout.text(),
        stderr: stderr.text(),
        elapsed_ms,
    }
}

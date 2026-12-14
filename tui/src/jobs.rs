use crate::editor::Language;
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
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
        Arc,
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
    Finished(Outcome),
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Outcome {
    pub code: Option<i32>,
    pub signal: Option<i32>,
    pub elapsed_ms: u64,
    pub message: String,
}
pub struct Job {
    pub rx: Receiver<Update>,
    stop: Arc<AtomicBool>,
    worker: Option<thread::JoinHandle<()>>,
}
impl Job {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}
impl Drop for Job {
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
    let (tx, rx) = mpsc::channel();
    let stop = Arc::new(AtomicBool::new(false));
    let cancelled = Arc::clone(&stop);
    let worker = thread::spawn(move || {
        let clock = Instant::now();
        let result = work(&tx, &cancelled);
        let message = match &result {
            _ if cancelled.load(Ordering::Relaxed) => "Stopped".to_owned(),
            Ok(status) if status.success() => "Completed".to_owned(),
            Ok(_) => "Failed".to_owned(),
            Err(error) => {
                let _ = tx.send(Update::Output(true, format!("{error}\n")));
                "Failed".to_owned()
            }
        };
        let status = result.ok();
        let _ = tx.send(Update::Finished(Outcome {
            code: status.and_then(|s| s.code()),
            signal: status.and_then(|s| s.signal()),
            elapsed_ms: clock.elapsed().as_millis() as u64,
            message,
        }));
    });
    Job {
        rx,
        stop,
        worker: Some(worker),
    }
}

pub fn run(request: RunRequest) -> Job {
    start(move |tx, stop| {
        let cwd = &request.workspace;
        let tmp = tempfile::tempdir()?;
        let source = tmp.path().join(
            request
                .path
                .file_name()
                .ok_or_else(|| io::Error::other("Missing source filename"))?,
        );
        let binary = tmp.path().join("program");
        fs::write(&source, &request.code)?;
        let mut exec;
        match request.language {
            Language::Cpp => {
                let mut compile =
                    Command::new(std::env::var_os("CXX").unwrap_or_else(|| "g++".into()));
                compile
                    .arg("-std=c++17")
                    .arg("-iquote")
                    .arg(request.path.parent().unwrap_or(cwd))
                    .arg("-I")
                    .arg(cwd.join("include"))
                    .arg("-x")
                    .arg("c++")
                    .arg(&source)
                    .arg("-o")
                    .arg(&binary);
                let _ = tx.send(Update::Phase(Phase::Compiling));
                let status = process(&mut compile, cwd, String::new(), tx, stop, 60, true)?;
                if !status.success() || stop.load(Ordering::Relaxed) {
                    return Ok(status);
                }
                exec = Command::new(&binary);
            }
            Language::Java => {
                let namespace = java_package(&request.code);
                let parent = request.path.parent().unwrap_or(cwd);
                let package_path: PathBuf =
                    namespace.iter().flat_map(|name| name.split('.')).collect();
                let root = if parent.ends_with(&package_path) {
                    parent
                        .ancestors()
                        .nth(package_path.components().count())
                        .unwrap_or(cwd)
                } else {
                    cwd
                };
                let mut compile = Command::new("javac");
                compile
                    .arg("-d")
                    .arg(tmp.path())
                    .arg("-sourcepath")
                    .arg(std::env::join_paths([root, cwd]).map_err(io::Error::other)?)
                    .arg(&source);
                let _ = tx.send(Update::Phase(Phase::Compiling));
                let status = process(&mut compile, cwd, String::new(), tx, stop, 60, true)?;
                if !status.success() || stop.load(Ordering::Relaxed) {
                    return Ok(status);
                }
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
        let _ = tx.send(Update::Phase(Phase::Running));
        process(&mut exec, cwd, request.input, tx, stop, 30, false)
    })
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

fn pump(mut pipe: impl Read, is_error: bool, tx: Sender<Update>, finished: &AtomicBool) {
    let mut buf = [0; 4096];
    let mut pending = Vec::new();
    let mut remaining: usize = 1024 * 1024;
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
        if used == 0 && child_exited {
            break;
        }
        if used == 0 {
            continue;
        }
        remaining -= used;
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
        if remaining == 0 {
            let _ = tx.send(Update::Output(
                is_error,
                "\n[Output limit reached]\n".into(),
            ));
        }
    }
    if !pending.is_empty() {
        let _ = tx.send(Update::Output(
            is_error,
            String::from_utf8_lossy(&pending).into_owned(),
        ));
    }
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
    let t1 = tx.clone();
    let t2 = tx.clone();
    let done = Arc::new(AtomicBool::new(false));
    let input_done = Arc::clone(&done);
    let stdout_done = Arc::clone(&done);
    let stderr_done = Arc::clone(&done);
    let input_thread = thread::spawn(move || feed(stdin, input.as_bytes(), &input_done));
    let reader1 = thread::spawn(move || pump(stdout, compiler, t1, &stdout_done));
    let reader2 = thread::spawn(move || pump(stderr, true, t2, &stderr_done));
    let clock = Instant::now();
    let result = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Err(error) => break Err(error),
            Ok(None) => {}
        }
        if stop.load(Ordering::Relaxed) || clock.elapsed() > Duration::from_secs(secs) {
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
                format!("{program} timed out after {secs}s"),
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
    let _ = reader1.join();
    let _ = reader2.join();
    result
}

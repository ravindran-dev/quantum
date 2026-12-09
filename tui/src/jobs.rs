use crate::editor::Language;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Read, Write},
    os::unix::process::CommandExt,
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
        let _ = tx.send(Update::Finished(Outcome {
            code: result.ok().and_then(|s| s.code()),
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
                let mut compile = Command::new("javac");
                compile
                    .arg("-d")
                    .arg(tmp.path())
                    .arg("-sourcepath")
                    .arg(cwd)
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
                let namespace = request.code.lines().find_map(|line| {
                    line.trim()
                        .strip_prefix("package ")
                        .and_then(|s| s.split_once(';').map(|(s, _)| s.trim()))
                });
                exec = Command::new("java");
                exec.arg("-cp")
                    .arg(tmp.path())
                    .arg(namespace.map_or_else(|| name.to_owned(), |ns| format!("{ns}.{name}")));
            }
            Language::Python => {
                exec = Command::new("python3");
                // Run the unsaved buffer while keeping imports relative to the user's file.
                exec.args(["-u", "-c", "import sys; p,src=sys.argv[1:3]; sys.path.insert(0,p.rsplit('/',1)[0]); sys.argv=[p]; exec(compile(open(src,encoding='utf-8').read(),p,'exec'),{'__name__':'__main__','__file__':p})"]).arg(&request.path).arg(&source);
            }
            Language::JavaScript => {
                exec = Command::new("node");
                exec.args(["-e", include_str!("run-js.cjs")])
                    .arg(&request.path)
                    .arg(&source);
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

fn pump(mut pipe: impl Read, is_error: bool, tx: Sender<Update>) {
    let mut buf = [0; 4096];
    let mut pending = Vec::new();
    let mut remaining: usize = 1024 * 1024;
    while let Ok(n) = pipe.read(&mut buf) {
        if n == 0 {
            break;
        }
        let used = n.min(remaining);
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
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let t1 = tx.clone();
    let t2 = tx.clone();
    let input_thread = thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });
    let reader1 = thread::spawn(move || pump(stdout, compiler, t1));
    let reader2 = thread::spawn(move || pump(stderr, true, t2));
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
    let _ = input_thread.join();
    let _ = reader1.join();
    let _ = reader2.join();
    result
}

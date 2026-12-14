use crate::{
    boilerplate,
    editor::{atomic_write, filename},
    history::{HistoryStore, LegacyHistory},
    test_cases::CaseStore,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::{self, Write},
    os::unix::fs::PermissionsExt,
    path::{Component, Path, PathBuf},
};

#[derive(Clone)]
pub struct Entry {
    pub path: PathBuf,
    pub depth: usize,
    pub dir: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionTab {
    pub path: PathBuf,
    pub row: usize,
    pub column: usize,
    pub top: usize,
    pub left: usize,
}

#[derive(Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Session {
    pub tabs: Vec<SessionTab>,
    pub active: Option<PathBuf>,
}
#[derive(Serialize, Deserialize)]
pub struct State {
    pub recent: Vec<PathBuf>,
    #[serde(default)]
    history: Vec<LegacyHistory>,
    pub ascii: bool,
    #[serde(default = "mouse_enabled")]
    pub mouse: bool,
}

fn mouse_enabled() -> bool {
    true
}

impl Default for State {
    fn default() -> Self {
        Self {
            recent: Vec::new(),
            history: Vec::new(),
            ascii: false,
            mouse: mouse_enabled(),
        }
    }
}

pub struct Workspace {
    pub root: PathBuf,
    pub entries: Vec<Entry>,
    pub index: Vec<PathBuf>,
    pub expanded: HashSet<PathBuf>,
    pub state: State,
    pub cases: CaseStore,
    pub history: HistoryStore,
    state_path: PathBuf,
    #[cfg(test)]
    _test_state: Option<tempfile::TempDir>,
}
impl Workspace {
    #[cfg(not(test))]
    pub fn new(root: PathBuf) -> io::Result<Self> {
        let state_dir = std::env::var_os("XDG_STATE_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/state")))
            .unwrap_or_else(std::env::temp_dir)
            .join("quantumide-tui");
        Self::with_state_dir(root, &state_dir)
    }

    #[cfg(test)]
    pub fn new(root: PathBuf) -> io::Result<Self> {
        let directory = tempfile::tempdir()?;
        let mut workspace = Self::with_state_dir(root, directory.path())?;
        workspace._test_state = Some(directory);
        Ok(workspace)
    }

    pub fn with_state_dir(root: PathBuf, state_dir: &Path) -> io::Result<Self> {
        let root = root.canonicalize()?;
        if !root.is_dir() {
            return Err(io::Error::other("Workspace must be a directory"));
        }
        let key = root
            .as_os_str()
            .as_encoded_bytes()
            .iter()
            .fold(14695981039346656037u64, |hash, byte| {
                (hash ^ u64::from(*byte)).wrapping_mul(1099511628211)
            });
        let state_path = state_dir.join(format!("{key:016x}.json"));
        let mut state: State = fs::read(&state_path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let history = HistoryStore::new(state_dir.join("history.sqlite3"));
        history.migrate(&format!("{key:016x}"), &state.history)?;
        state.history.clear();
        let mut workspace = Self {
            root,
            entries: vec![],
            index: vec![],
            expanded: HashSet::new(),
            state,
            cases: CaseStore::new(state_dir.join("test-cases.json")),
            history,
            state_path,
            #[cfg(test)]
            _test_state: None,
        };
        workspace.refresh();
        Ok(workspace)
    }
    pub fn refresh(&mut self) {
        self.rebuild_tree();
        self.index.clear();
        walk(&self.root, 0, None, &mut self.index, &mut Vec::new());
    }
    pub fn rebuild_tree(&mut self) {
        self.entries.clear();
        walk(
            &self.root,
            0,
            Some(&self.expanded),
            &mut Vec::new(),
            &mut self.entries,
        );
    }
    pub fn toggle(&mut self, path: &Path) {
        if !self.expanded.remove(path) {
            self.expanded.insert(path.to_owned());
        }
        self.rebuild_tree();
    }
    pub fn path_label(&self, path: &Path) -> String {
        path.strip_prefix(&self.root)
            .unwrap_or(path)
            .to_string_lossy()
            .chars()
            .map(|c| if c.is_control() { '�' } else { c })
            .collect()
    }
    pub fn valid_path(&self, path: &Path) -> io::Result<PathBuf> {
        let path = path.canonicalize()?;
        if !path.starts_with(&self.root) {
            return Err(io::Error::other("Path is outside the workspace"));
        }
        Ok(path)
    }
    pub fn new_path(&self, parent: &Path, relative: &str) -> io::Result<PathBuf> {
        let relative = Path::new(relative.trim());
        if relative.as_os_str().is_empty()
            || relative
                .components()
                .any(|part| !matches!(part, Component::Normal(_)))
        {
            return Err(io::Error::other("Enter a workspace-relative name"));
        }
        let target = parent.join(relative);
        let target_parent = self.valid_path(target.parent().unwrap())?;
        Ok(target_parent.join(target.file_name().unwrap()))
    }
    pub fn create_file(&self, path: &Path) -> io::Result<()> {
        let Some(source) = boilerplate::for_file(path) else {
            return fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)
                .map(drop);
        };
        let parent = path
            .parent()
            .ok_or_else(|| io::Error::other("Missing parent directory"))?;
        let mut file = tempfile::Builder::new()
            .permissions(fs::Permissions::from_mode(0o666))
            .tempfile_in(parent)?;
        file.write_all(source.as_bytes())?;
        file.as_file().sync_all()?;
        file.persist_noclobber(path)?;
        Ok(())
    }
    pub fn remember(&mut self, path: PathBuf) {
        self.state.recent.retain(|p| *p != path);
        self.state.recent.insert(0, path);
        self.state.recent.truncate(80);
    }
    pub fn load_session(&self) -> io::Result<Option<Session>> {
        match fs::read(self.state_path.with_extension("session.json")) {
            Ok(data) => Ok(Some(serde_json::from_slice(&data)?)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }
    pub fn save_session(&self, session: &Session) -> io::Result<()> {
        fs::create_dir_all(self.state_path.parent().unwrap())?;
        atomic_write(
            &self.state_path.with_extension("session.json"),
            &serde_json::to_vec(session)?,
        )
    }
    pub fn persist(&self) -> io::Result<()> {
        fs::create_dir_all(self.state_path.parent().unwrap())?;
        atomic_write(&self.state_path, &serde_json::to_vec(&self.state)?)
    }
}

fn walk(
    root: &Path,
    depth: usize,
    expanded: Option<&HashSet<PathBuf>>,
    index: &mut Vec<PathBuf>,
    tree: &mut Vec<Entry>,
) {
    if depth > 32 || index.len() >= 8000 || tree.len() >= 8000 {
        return;
    }
    let Ok(read) = fs::read_dir(root) else {
        return;
    };
    let mut children = read
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let ty = entry.file_type().ok()?;
            let path = entry.path();
            let name = filename(&path);
            if ty.is_symlink()
                || matches!(
                    name.as_str(),
                    ".git" | "node_modules" | "target" | ".venv" | "__pycache__"
                )
            {
                return None;
            }
            if !ty.is_dir() && !ty.is_file() {
                return None;
            }
            Some((!ty.is_dir(), name.to_lowercase(), path))
        })
        .collect::<Vec<_>>();
    children.sort();
    for (file, _, path) in children {
        if index.len() >= 8000 || tree.len() >= 8000 {
            break;
        }
        if let Some(open) = expanded {
            tree.push(Entry {
                path: path.clone(),
                depth,
                dir: !file,
            });
            if !file && open.contains(&path) {
                walk(&path, depth + 1, expanded, index, tree);
            }
        } else if file {
            index.push(path);
        } else {
            walk(&path, depth + 1, expanded, index, tree);
        }
    }
}

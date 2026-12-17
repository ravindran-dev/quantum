use crate::jobs::Outcome;
use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs, io,
    os::unix::{ffi::OsStringExt, fs::OpenOptionsExt},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

#[derive(Serialize, Deserialize)]
pub struct LegacyHistory {
    timestamp: i64,
    path: PathBuf,
    kind: String,
    detail: String,
    snapshot: Option<String>,
}

pub struct HistoryItem {
    pub id: i64,
    pub timestamp: i64,
    pub path: PathBuf,
    pub kind: String,
    pub detail: String,
    pub local_time: String,
}

#[derive(Serialize, Deserialize)]
pub struct RunSnapshot {
    pub input: String,
    pub output: String,
    pub diagnostics: String,
    pub outcome: Outcome,
}

pub struct HistoryStore(PathBuf);

fn from_path(bytes: Vec<u8>) -> PathBuf {
    std::ffi::OsString::from_vec(bytes).into()
}

fn item(row: &Row<'_>) -> rusqlite::Result<HistoryItem> {
    Ok(HistoryItem {
        id: row.get(0)?,
        timestamp: row.get(1)?,
        path: from_path(row.get(2)?),
        kind: row.get(3)?,
        detail: row.get(4)?,
        local_time: row.get(5)?,
    })
}

fn sql_error(error: rusqlite::Error) -> io::Error {
    io::Error::other(error)
}

impl HistoryStore {
    pub fn new(path: PathBuf) -> Self {
        Self(path)
    }

    fn connect(&self) -> io::Result<Connection> {
        fs::create_dir_all(self.0.parent().unwrap())?;
        fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .open(&self.0)?;
        let db = Connection::open(&self.0).map_err(sql_error)?;
        db.busy_timeout(Duration::from_millis(750))
            .map_err(sql_error)?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS history (
                id INTEGER PRIMARY KEY,
                timestamp INTEGER NOT NULL,
                path BLOB NOT NULL,
                kind TEXT NOT NULL,
                detail TEXT NOT NULL,
                snapshot TEXT,
                legacy_key TEXT UNIQUE
            );
            CREATE INDEX IF NOT EXISTS history_timestamp ON history(timestamp DESC, id DESC);",
        )
        .map_err(sql_error)?;
        Ok(db)
    }

    pub fn record(
        &self,
        path: &Path,
        kind: &str,
        detail: &str,
        snapshot: Option<&str>,
    ) -> io::Result<()> {
        let seconds = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let timestamp = i64::try_from(seconds).unwrap_or(i64::MAX);
        self.connect()?
            .execute(
                "INSERT INTO history (timestamp, path, kind, detail, snapshot)
             VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    timestamp,
                    path.as_os_str().as_encoded_bytes(),
                    kind,
                    detail,
                    snapshot
                ],
            )
            .map_err(sql_error)?;
        Ok(())
    }

    pub fn migrate(&self, namespace: &str, rows: &[LegacyHistory]) -> io::Result<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let mut db = self.connect()?;
        let transaction = db.transaction().map_err(sql_error)?;
        {
            let mut insert = transaction
                .prepare(
                    "INSERT OR IGNORE INTO history
                 (timestamp, path, kind, detail, snapshot, legacy_key)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                )
                .map_err(sql_error)?;
            let mut duplicates = HashMap::<u64, usize>::new();
            for row in rows.iter().rev() {
                let data = serde_json::to_vec(row)?;
                let hash = data.iter().fold(14695981039346656037u64, |hash, byte| {
                    (hash ^ u64::from(*byte)).wrapping_mul(1099511628211)
                });
                let occurrence = duplicates.entry(hash).or_default();
                let key = format!("{namespace}:{hash:016x}:{occurrence}");
                *occurrence += 1;
                insert
                    .execute(params![
                        row.timestamp,
                        row.path.as_os_str().as_encoded_bytes(),
                        row.kind,
                        row.detail,
                        row.snapshot,
                        key,
                    ])
                    .map_err(sql_error)?;
            }
        }
        transaction.commit().map_err(sql_error)
    }

    pub fn record_run(&self, path: &Path, snapshot: &RunSnapshot) -> io::Result<()> {
        let outcome = &snapshot.outcome;
        let detail = format!(
            "{} · {} ms{}",
            outcome.message,
            outcome.elapsed_ms,
            outcome
                .code
                .map(|code| format!(" · exit {code}"))
                .unwrap_or_default()
        );
        self.record(
            path,
            "Run",
            &detail,
            Some(&serde_json::to_string(snapshot)?),
        )
    }

    pub fn load_run(&self, id: i64) -> io::Result<(HistoryItem, Option<RunSnapshot>)> {
        let (event, json) = self.load(id)?;
        if event.kind != "Run" {
            return Err(io::Error::other("The selected entry is not a run"));
        }
        let snapshot = json.as_deref().map(serde_json::from_str).transpose()?;
        Ok((event, snapshot))
    }

    pub fn entries(&self, root: &Path) -> io::Result<Vec<HistoryItem>> {
        let db = self.connect()?;
        let mut select = db
            .prepare(
                "SELECT id, timestamp, path, kind, detail,
                        COALESCE(datetime(timestamp, 'unixepoch', 'localtime'), '')
                 FROM history
             ORDER BY timestamp DESC, id DESC",
            )
            .map_err(sql_error)?;
        let rows = select.query_map([], item).map_err(sql_error)?;
        let mut entries = Vec::new();
        for row in rows {
            let entry = row.map_err(sql_error)?;
            if entry.path.starts_with(root) {
                entries.push(entry);
            }
        }
        Ok(entries)
    }

    pub fn recent_files(&self, root: &Path) -> io::Result<Vec<PathBuf>> {
        let db = self.connect()?;
        let mut select = db
            .prepare(
                "SELECT path FROM history WHERE kind = 'Open'
             GROUP BY path ORDER BY MAX(id) DESC",
            )
            .map_err(sql_error)?;
        let rows = select
            .query_map([], |row| Ok(from_path(row.get(0)?)))
            .map_err(sql_error)?;
        let mut files = Vec::new();
        for row in rows {
            let path = row.map_err(sql_error)?;
            if path.starts_with(root) && path.is_file() {
                files.push(path);
            }
        }
        Ok(files)
    }

    pub fn load(&self, id: i64) -> io::Result<(HistoryItem, Option<String>)> {
        self.connect()?
            .query_row(
                "SELECT id, timestamp, path, kind, detail,
                        COALESCE(datetime(timestamp, 'unixepoch', 'localtime'), ''), snapshot
                 FROM history WHERE id = ?1",
                [id],
                |row| Ok((item(row)?, row.get(6)?)),
            )
            .map_err(sql_error)
    }

    pub fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        if !self.0.exists() {
            return Ok(());
        }
        let mut db = self.connect()?;
        let transaction = db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(sql_error)?;
        let moved = {
            let mut select = transaction
                .prepare("SELECT DISTINCT path FROM history")
                .map_err(sql_error)?;
            let rows = select
                .query_map([], |row| Ok(from_path(row.get(0)?)))
                .map_err(sql_error)?;
            let mut moves = Vec::new();
            for row in rows {
                let path = row.map_err(sql_error)?;
                if let Ok(tail) = path.strip_prefix(from) {
                    let new = if tail.as_os_str().is_empty() {
                        to.to_owned()
                    } else {
                        to.join(tail)
                    };
                    moves.push((path, new));
                }
            }
            moves
        };
        let mut update = transaction
            .prepare("UPDATE history SET path = ?1 WHERE path = ?2")
            .map_err(sql_error)?;
        for (old, new) in moved {
            update
                .execute(params![
                    new.as_os_str().as_encoded_bytes(),
                    old.as_os_str().as_encoded_bytes()
                ])
                .map_err(sql_error)?;
        }
        drop(update);
        transaction.commit().map_err(sql_error)
    }
}

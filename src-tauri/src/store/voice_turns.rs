// Voice turns of the Personal Agent Live conversation (#2504): one append-only JSON-lines file per
// session in `<data_dir>/voice-turns/`. They are Refract's own entries and never reach the OMP
// session file. The text is stored but never logged.
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;

const FOLDER: &str = "voice-turns";
const MAX_SESSION_ID_CHARS: usize = 128;

/// Who spoke: the person, or the model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VoiceRole {
    User,
    Model,
}

/// One spoken turn. `at` is milliseconds since the epoch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTurn {
    pub id: String,
    pub live_session_id: String,
    pub role: VoiceRole,
    pub text: String,
    pub at: i64,
}

/// The id of a message `ask_personal_agent` forwarded, so the renderer can mark it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Delegation {
    message_id: String,
    at: i64,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Entry {
    Turn(VoiceTurn),
    Delegate(Delegation),
}

/// Windows opens `CON`, `NUL`, `COM1` and the like as devices whatever the extension, so no file
/// may be named for one.
fn is_windows_reserved(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || stem
            .strip_prefix("COM")
            .or_else(|| stem.strip_prefix("LPT"))
            .is_some_and(|digit| matches!(digit.as_bytes(), [b'1'..=b'9']))
}

pub struct VoiceTurnStore {
    dir: PathBuf,
    // One whole line per write; the lock keeps two sessions' lines from interleaving mid-write.
    write_lock: tokio::sync::Mutex<()>,
}

impl VoiceTurnStore {
    /// A store under `<data_dir>/voice-turns/`; nothing is created until the first append.
    pub fn new(data_dir: &Path) -> Self {
        Self {
            dir: data_dir.join(FOLDER),
            write_lock: tokio::sync::Mutex::new(()),
        }
    }

    fn file_for(&self, session_id: &str) -> io::Result<PathBuf> {
        let plain = !session_id.is_empty()
            && session_id.chars().count() <= MAX_SESSION_ID_CHARS
            && !session_id.starts_with('.')
            && session_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
            && !is_windows_reserved(session_id);
        if !plain {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "a voice-turn session id is 1 to 128 letters, digits, dots, dashes or underscores",
            ));
        }
        Ok(self.dir.join(format!("{session_id}.jsonl")))
    }

    async fn push(&self, session_id: &str, entry: &Entry) -> io::Result<()> {
        let file = self.file_for(session_id)?;
        let mut line = serde_json::to_vec(entry).expect("voice entries are JSON-serialisable");
        line.push(b'\n');
        let _guard = self.write_lock.lock().await;
        tokio::fs::create_dir_all(&self.dir).await?;
        let mut handle = tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&file)
            .await?;
        handle.write_all(&line).await?;
        handle.flush().await
    }

    /// Stores a turn and returns it, so the caller can announce exactly what was saved.
    pub async fn append(
        &self,
        session_id: &str,
        role: VoiceRole,
        text: &str,
        at: i64,
    ) -> io::Result<VoiceTurn> {
        let turn = VoiceTurn {
            id: uuid::Uuid::new_v4().to_string(),
            live_session_id: session_id.to_owned(),
            role,
            text: text.to_owned(),
            at,
        };
        self.push(session_id, &Entry::Turn(turn.clone())).await?;
        Ok(turn)
    }

    /// Notes the message `ask_personal_agent` sent to the Personal Agent.
    pub async fn record_delegate(
        &self,
        session_id: &str,
        message_id: &str,
        at: i64,
    ) -> io::Result<()> {
        let delegation = Delegation {
            message_id: message_id.to_owned(),
            at,
        };
        self.push(session_id, &Entry::Delegate(delegation)).await
    }

    /// Every turn of the session in arrival order; the caller merges by `at` with OMP messages.
    pub async fn read(&self, session_id: &str) -> io::Result<Vec<VoiceTurn>> {
        let entries = self.entries(session_id).await?;
        Ok(entries
            .into_iter()
            .filter_map(|entry| match entry {
                Entry::Turn(turn) => Some(turn),
                Entry::Delegate(_) => None,
            })
            .collect())
    }

    /// The ids of the messages the Live session forwarded, in the order they were sent.
    pub async fn delegated_message_ids(&self, session_id: &str) -> io::Result<Vec<String>> {
        let entries = self.entries(session_id).await?;
        Ok(entries
            .into_iter()
            .filter_map(|entry| match entry {
                Entry::Delegate(delegation) => Some(delegation.message_id),
                Entry::Turn(_) => None,
            })
            .collect())
    }

    // A line cut by a crash or an unknown kind from a newer build is skipped, not fatal.
    async fn entries(&self, session_id: &str) -> io::Result<Vec<Entry>> {
        let file = self.file_for(session_id)?;
        let raw = match tokio::fs::read_to_string(&file).await {
            Ok(text) => text,
            Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(err) => return Err(err),
        };
        Ok(raw
            .lines()
            .filter_map(|line| serde_json::from_str::<Entry>(line).ok())
            .collect())
    }
}

#[cfg(test)]
#[path = "voice_turns.test.rs"]
mod tests;

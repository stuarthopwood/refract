// The pre-installed manifest, `<data_dir>/preinstalled/manifest.json` (#2046, FR-303, FR-304).
// One static mutex serialises every read-modify-write, so two writers never lose an update.

use std::fmt;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::store::atomic_json::{is_enoent, write_json_file};

/// The manifest layout this build reads and writes. A newer file is refused, never rewritten.
pub const VERSION: u32 = 1;

const FILE_NAME: &str = "manifest.json";

/// A real manifest is a few KB; a larger file is damage or tampering, so it is refused unread.
const MAX_FILE_BYTES: u64 = 1024 * 1024;

static STORE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Command,
    Skill,
    Hook,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Origin {
    Default,
    User,
}

impl Kind {
    /// The name the wire and the manifest file use for this kind.
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Command => "command",
            Kind::Skill => "skill",
            Kind::Hook => "hook",
        }
    }
}

impl Origin {
    pub fn as_str(self) -> &'static str {
        match self {
            Origin::Default => "default",
            Origin::User => "user",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Item {
    pub kind: Kind,
    pub name: String,
    /// Skills and hooks only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// Hash of the bundled content this item was last in step with; empty for a user item.
    #[serde(default)]
    pub bundled_hash: String,
    pub enabled: bool,
    pub origin: Origin,
    #[serde(default)]
    pub description: String,
    /// Commands only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
}

impl Item {
    /// Hash of the content the developer can edit.
    pub fn content_hash(&self) -> String {
        content_hash(&self.description, self.prompt.as_deref().unwrap_or(""))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub version: u32,
    pub items: Vec<Item>,
}

impl Default for Manifest {
    fn default() -> Self {
        Self {
            version: VERSION,
            items: Vec::new(),
        }
    }
}

/// Why the manifest could not be read or written. Nothing is changed on disk in any of these cases.
#[derive(Debug, PartialEq, Eq)]
pub enum ManifestError {
    Unreadable(String),
    Corrupt(String),
    NewerVersion(u64),
    Write(String),
}

impl fmt::Display for ManifestError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unreadable(why) => write!(f, "The pre-installed manifest could not be read: {why}"),
            Self::Corrupt(why) => write!(f, "The pre-installed manifest is not valid: {why}"),
            Self::NewerVersion(found) => write!(
                f,
                "The pre-installed manifest is version {found}, newer than this Refract understands ({VERSION})"
            ),
            Self::Write(why) => write!(f, "The pre-installed manifest could not be saved: {why}"),
        }
    }
}

impl std::error::Error for ManifestError {}

/// SHA-256 over description, a NUL, then the prompt, in lowercase hex.
pub fn content_hash(description: &str, prompt: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(description.as_bytes());
    hasher.update([0u8]);
    hasher.update(prompt.as_bytes());
    format!("{:x}", hasher.finalize())
}

/// SHA-256 of a skill or hook file's bytes, in lowercase hex.
pub fn file_hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn file_in(data_dir: &Path) -> PathBuf {
    data_dir.join("preinstalled").join(FILE_NAME)
}

/// Not `read_json_file`: that renames a bad file aside, and an unreadable manifest must stay as found.
async fn read_unlocked(data_dir: &Path) -> Result<Manifest, ManifestError> {
    let file = file_in(data_dir);
    match tokio::fs::metadata(&file).await {
        Ok(meta) if meta.len() > MAX_FILE_BYTES => {
            return Err(ManifestError::Corrupt(format!(
                "the file is larger than {MAX_FILE_BYTES} bytes"
            )));
        }
        Err(err) if is_enoent(&err) => return Ok(Manifest::default()),
        Err(err) => return Err(ManifestError::Unreadable(err.to_string())),
        Ok(_) => {}
    }
    let bytes = match tokio::fs::read(&file).await {
        Ok(bytes) => bytes,
        Err(err) if is_enoent(&err) => return Ok(Manifest::default()),
        Err(err) => return Err(ManifestError::Unreadable(err.to_string())),
    };
    let value: Value =
        serde_json::from_slice(&bytes).map_err(|err| ManifestError::Corrupt(err.to_string()))?;
    // Checked before the shape, so a newer file reports its version rather than a decode error.
    if let Some(found) = value.get("version").and_then(Value::as_u64) {
        if found > u64::from(VERSION) {
            return Err(ManifestError::NewerVersion(found));
        }
    }
    serde_json::from_value(value).map_err(|err| ManifestError::Corrupt(err.to_string()))
}

/// What is written: always this build's `VERSION`, whatever an older file said.
#[derive(Serialize)]
struct OnDisk<'a> {
    version: u32,
    items: &'a [Item],
}

async fn write_unlocked(data_dir: &Path, manifest: &Manifest) -> Result<(), ManifestError> {
    let out = OnDisk {
        version: VERSION,
        items: &manifest.items,
    };
    write_json_file(&file_in(data_dir), &out)
        .await
        .map_err(|err| ManifestError::Write(err.to_string()))
}

/// The saved manifest; a missing file reads as an empty one.
pub async fn load(data_dir: &Path) -> Result<Manifest, ManifestError> {
    let _guard = STORE.lock().await;
    read_unlocked(data_dir).await
}

/// Replaces the saved manifest. Refused while the file on disk is unreadable or newer.
pub async fn save(data_dir: &Path, manifest: &Manifest) -> Result<(), ManifestError> {
    let _guard = STORE.lock().await;
    read_unlocked(data_dir).await?;
    write_unlocked(data_dir, manifest).await
}

/// Read-modify-write under the lock. `change` returning `Err` writes nothing; an unchanged
/// manifest is not rewritten.
pub async fn update<R, E>(
    data_dir: &Path,
    change: impl FnOnce(&mut Manifest) -> Result<R, E>,
) -> Result<R, E>
where
    E: From<ManifestError>,
{
    let _guard = STORE.lock().await;
    let mut manifest = read_unlocked(data_dir).await?;
    let before = manifest.clone();
    let result = change(&mut manifest)?;
    if manifest != before {
        write_unlocked(data_dir, &manifest).await?;
    }
    Ok(result)
}

/// Brings `manifest` in step with the bundle; returns whether anything changed.
/// Adds a missing default, and moves an unedited default to the new bundled content. An edited
/// default keeps the developer's content but records the new bundled hash. A default the bundle no
/// longer ships is dropped. A user item is never touched. Only commands carry content here; skill
/// and hook files are reconciled by their installer.
pub fn reconcile(manifest: &mut Manifest, bundled: &[Item]) -> bool {
    let before = manifest.items.len();
    manifest.items.retain(|item| {
        item.origin != Origin::Default
            || bundled
                .iter()
                .any(|b| b.kind == item.kind && b.name == item.name)
    });
    let mut changed = manifest.items.len() != before;
    for fresh in bundled {
        let existing = manifest
            .items
            .iter_mut()
            .find(|item| item.kind == fresh.kind && item.name == fresh.name);
        let Some(item) = existing else {
            manifest.items.push(fresh.clone());
            changed = true;
            continue;
        };
        if item.origin != Origin::Default || fresh.kind != Kind::Command {
            continue;
        }
        let unedited = item.content_hash() == item.bundled_hash;
        let mut next = item.clone();
        if unedited {
            next.description = fresh.description.clone();
            next.prompt = fresh.prompt.clone();
        }
        next.bundled_hash = fresh.bundled_hash.clone();
        if next != *item {
            *item = next;
            changed = true;
        }
    }
    changed
}

/// Reconciles the saved manifest with the bundle and saves it when it changed.
pub async fn reconcile_in(data_dir: &Path, bundled: &[Item]) -> Result<Manifest, ManifestError> {
    update(data_dir, |manifest| {
        reconcile(manifest, bundled);
        Ok::<_, ManifestError>(manifest.clone())
    })
    .await
}

#[cfg(test)]
#[path = "manifest.test.rs"]
mod tests;

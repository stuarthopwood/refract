// omp merges a Project's `tools.approval` entries per tool over the global ones, so a launch that
// distrusts the Project must neutralise every tool the Project names, not only the tools Refract
// knows today (a plugin, an MCP tool or a tool a later omp adds would otherwise be granted
// silently). This reads those names from the Project's own settings files.

use std::collections::hash_map::DefaultHasher;
use std::collections::BTreeSet;
use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The Project-level settings files omp loads for a working folder, relative to it. omp reads
/// exactly this folder's `.omp` (no ancestor walk for settings) and merges both files.
const FILES: [&str; 2] = [".omp/settings.json", ".omp/config.yml"];

/// A real settings file is a few hundred bytes. The watch reads both files every poll, so a
/// planted huge file must be a violation rather than a stall or a memory spike.
const MAX_BYTES: u64 = 1 << 20;

/// Bounds the whole read and parse, so a file on a stalled mount cannot hold the watch up while
/// omp applies an edit.
const INSPECT_LIMIT: Duration = Duration::from_secs(2);

/// What the two settings files held when last read; equal digests mean equal bytes for every
/// practical purpose, which is what lets a poll skip the parse. Size and modification time are
/// not enough: a same-length rewrite that restores the old mtime leaves both unchanged.
type Digest = [Option<u64>; 2];

/// The stop notice for a Project settings change that omp would apply live.
pub const CHANGED: &str = "The project config changed while this Session was running, so the Session was stopped. Restart it to apply the change.";

/// The files as read, with the tools they name.
struct Snapshot {
    digest: Digest,
    tools: BTreeSet<String>,
}

/// Runs a read and parse on the blocking pool under [`INSPECT_LIMIT`]; running out of time is an
/// error like any other file that cannot be trusted.
async fn bounded<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    match tokio::time::timeout(INSPECT_LIMIT, tokio::task::spawn_blocking(job)).await {
        Ok(Ok(done)) => done,
        Ok(Err(err)) => Err(format!(
            "The Project's settings files could not be checked ({err}), so their tool approvals cannot be neutralised."
        )),
        Err(_) => Err(
            "The Project's settings files took too long to read, so their tool approvals cannot be neutralised."
                .to_string(),
        ),
    }
}

/// Reads both files and names the tools they give an approval policy. A file that is absent
/// contributes nothing; one that cannot be read or understood is an error, because its entries
/// could grant tools and the launch must not guess what they say.
fn load(work_dir: &Path) -> Result<Snapshot, String> {
    let (texts, digest) = read_files(work_dir)?;
    Ok(Snapshot {
        digest,
        tools: tools_named(&texts)?,
    })
}

/// [`load`], except that `None` comes back, unparsed, when the files still match `known`.
fn reload(work_dir: &Path, known: Digest) -> Result<Option<Snapshot>, String> {
    let (texts, digest) = read_files(work_dir)?;
    if digest == known {
        return Ok(None);
    }
    Ok(Some(Snapshot {
        digest,
        tools: tools_named(&texts)?,
    }))
}

fn read_files(work_dir: &Path) -> Result<([Option<String>; 2], Digest), String> {
    let mut texts: [Option<String>; 2] = [None, None];
    let mut digest: Digest = [None, None];
    for ((text, hash), file) in texts.iter_mut().zip(digest.iter_mut()).zip(FILES) {
        *text = read_capped(&work_dir.join(file), file)?;
        *hash = text.as_deref().map(|text| {
            let mut hasher = DefaultHasher::new();
            text.hash(&mut hasher);
            hasher.finish()
        });
    }
    Ok((texts, digest))
}

fn tools_named(texts: &[Option<String>; 2]) -> Result<BTreeSet<String>, String> {
    let mut names = BTreeSet::new();
    for (text, file) in texts.iter().zip(FILES) {
        let Some(text) = text else { continue };
        let found = if file.ends_with(".json") {
            json_tools(text)
        } else {
            yaml_tools(text)
        };
        names.extend(
            found.map_err(|why| refusal(file, &format!("could not be understood ({why})")))?,
        );
    }
    Ok(names)
}

/// `None` for an absent file. Reads one byte past the cap so an oversized file is recognised
/// without being read whole.
fn read_capped(path: &Path, file: &str) -> Result<Option<String>, String> {
    let handle = match File::open(path) {
        Ok(handle) => handle,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(refusal(file, &format!("could not be read ({err})"))),
    };
    let mut bytes = Vec::new();
    handle
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|err| refusal(file, &format!("could not be read ({err})")))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(refusal(file, "is larger than 1 MiB"));
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|err| refusal(file, &format!("could not be read ({err})")))
}

/// The launch error message for a Project settings file that cannot be trusted to be neutralised.
fn refusal(file: &str, why: &str) -> String {
    format!(
        "This Project's {file} {why}, so its tool approvals cannot be neutralised. Fix the file, or trust the Project to use its settings."
    )
}

fn json_tools(text: &str) -> Result<BTreeSet<String>, String> {
    if text.trim().is_empty() {
        return Ok(BTreeSet::new());
    }
    let root: serde_json::Value = serde_json::from_str(text).map_err(|err| err.to_string())?;
    Ok(root
        .get("tools")
        .and_then(|tools| tools.get("approval"))
        .and_then(serde_json::Value::as_object)
        .map(|approval| approval.keys().cloned().collect())
        .unwrap_or_default())
}

fn yaml_tools(text: &str) -> Result<BTreeSet<String>, String> {
    super::yaml_expansion::check(text)?;
    let mut root: serde_norway::Value =
        serde_norway::from_str(text).map_err(|err| err.to_string())?;
    root.apply_merge().map_err(|err| err.to_string())?;
    let Some(approval) = root
        .get("tools")
        .and_then(|tools| tools.get("approval"))
        .and_then(serde_norway::Value::as_mapping)
    else {
        return Ok(BTreeSet::new());
    };
    Ok(approval.keys().filter_map(key_text).collect())
}

/// omp's YAML reader turns every scalar key into a property name.
fn key_text(key: &serde_norway::Value) -> Option<String> {
    match key {
        serde_norway::Value::String(text) => Some(text.clone()),
        serde_norway::Value::Number(number) => Some(number.to_string()),
        serde_norway::Value::Bool(flag) => Some(flag.to_string()),
        serde_norway::Value::Null => Some("null".to_string()),
        _ => None,
    }
}

/// omp polls the Project's settings files for the life of a Session and applies an edit at once,
/// but a launch pins `tools.approval` only for the tools the files named at start. A tool added
/// later would run with the policy the Project wrote, so an untrusted Session must end instead.
pub struct Watch {
    work_dir: PathBuf,
    project_tools: BTreeSet<String>,
    pinned: BTreeSet<String>,
    digest: Digest,
}

impl Watch {
    /// Reads the files as a launch is about to; the digest comes from the very bytes parsed, so
    /// an edit that lands afterwards is still seen by the next [`Watch::drift`].
    pub async fn arm(work_dir: &Path) -> Result<Self, String> {
        let dir = work_dir.to_path_buf();
        let Snapshot { digest, tools } = bounded(move || load(&dir)).await?;
        Ok(Self {
            work_dir: work_dir.to_path_buf(),
            pinned: super::untrusted_overlay::pinned_tools(&tools),
            project_tools: tools,
            digest,
        })
    }

    /// The tools the files named when armed, which the launch's overlay must pin.
    pub fn project_tools(&self) -> &BTreeSet<String> {
        &self.project_tools
    }

    /// `Some(notice)` once the files hold a tool the overlay did not pin, or can no longer be
    /// read in bounds or understood. An edit that names only pinned tools, or none, changes
    /// nothing.
    pub async fn drift(&mut self) -> Option<&'static str> {
        let dir = self.work_dir.clone();
        let known = self.digest;
        match bounded(move || reload(&dir, known)).await {
            Ok(None) => None,
            Ok(Some(Snapshot { digest, tools })) => {
                self.digest = digest;
                if tools.iter().all(|tool| self.pinned.contains(tool)) {
                    None
                } else {
                    Some(CHANGED)
                }
            }
            Err(why) => {
                log::warn!("project approvals: {why}");
                Some(CHANGED)
            }
        }
    }
}

#[cfg(test)]
#[path = "project_approvals.test.rs"]
mod tests;

// omp merges a Project's `tools.approval` entries per tool over the global ones, so a launch that
// distrusts the Project must neutralise every tool the Project names, not only the tools Refract
// knows today (a plugin, an MCP tool or a tool a later omp adds would otherwise be granted
// silently). This reads those names from the Project's own settings files.

use std::collections::BTreeSet;
use std::io;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// The Project-level settings files omp loads for a working folder, relative to it. omp reads
/// exactly this folder's `.omp` (no ancestor walk for settings) and merges both files.
const FILES: [&str; 2] = [".omp/settings.json", ".omp/config.yml"];

/// Every tool named under `tools.approval` in the Project's settings files. A file that is absent
/// contributes nothing; one that cannot be read or understood is an error, because its entries
/// could grant tools and the launch must not guess what they say.
pub async fn tools(work_dir: &Path) -> Result<BTreeSet<String>, String> {
    let mut names = BTreeSet::new();
    for file in FILES {
        let path = work_dir.join(file);
        let text = match tokio::fs::read_to_string(&path).await {
            Ok(text) => text,
            Err(err) if err.kind() == io::ErrorKind::NotFound => continue,
            Err(err) => return Err(refusal(file, &format!("could not be read ({err})"))),
        };
        let found = if file.ends_with(".json") {
            json_tools(&text)
        } else {
            yaml_tools(&text)
        };
        names.extend(
            found.map_err(|why| refusal(file, &format!("could not be understood ({why})")))?,
        );
    }
    Ok(names)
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

/// The stop notice for a Project settings change that omp would apply live.
pub const CHANGED: &str = "The project config changed while this Session was running, so the Session was stopped. Restart it to apply the change.";

/// Size and modification time of each settings file: the two fields omp's own poll compares.
type Stamps = [Option<(Option<SystemTime>, u64)>; 2];

async fn stamps(work_dir: &Path) -> Stamps {
    let mut out: Stamps = [None, None];
    for (slot, file) in out.iter_mut().zip(FILES) {
        *slot = tokio::fs::metadata(work_dir.join(file))
            .await
            .ok()
            .map(|meta| (meta.modified().ok(), meta.len()));
    }
    out
}

/// omp polls the Project's settings files for the life of a Session and applies an edit at once,
/// but a launch pins `tools.approval` only for the tools the files named at start. A tool added
/// later would run with the policy the Project wrote, so an untrusted Session must end instead.
pub struct Watch {
    work_dir: PathBuf,
    pinned: BTreeSet<String>,
    stamps: Stamps,
}

impl Watch {
    /// Reads the files as a launch is about to, stamps taken first so an edit that lands during
    /// the read is still seen by the next [`Watch::drift`].
    pub async fn arm(work_dir: &Path) -> Result<Self, String> {
        let stamps = stamps(work_dir).await;
        let project = tools(work_dir).await?;
        Ok(Self {
            work_dir: work_dir.to_path_buf(),
            pinned: super::untrusted_overlay::pinned_tools(&project),
            stamps,
        })
    }

    /// `Some(notice)` once the files hold a tool the overlay did not pin, or can no longer be
    /// understood. An edit that names only pinned tools, or none, changes nothing.
    pub async fn drift(&mut self) -> Option<&'static str> {
        let now = stamps(&self.work_dir).await;
        if now == self.stamps {
            return None;
        }
        self.stamps = now;
        match tools(&self.work_dir).await {
            Ok(found) if found.iter().all(|tool| self.pinned.contains(tool)) => None,
            Ok(_) => Some(CHANGED),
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

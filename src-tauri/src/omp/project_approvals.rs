// omp merges a Project's `tools.approval` entries per tool over the global ones, so a launch that
// distrusts the Project must neutralise every tool the Project names, not only the tools Refract
// knows today (a plugin, an MCP tool or a tool a later omp adds would otherwise be granted
// silently). This reads those names from the Project's own settings files.

use std::collections::BTreeSet;
use std::io;
use std::path::Path;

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

#[cfg(test)]
#[path = "project_approvals.test.rs"]
mod tests;

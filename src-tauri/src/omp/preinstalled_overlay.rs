// Pre-installed skills (#2047, FR-309): omp reads skills from `skills.customDirectories`, and a later
// `--config` overlay replaces that array, so the overlay carries the developer's own list first and
// Refract's folder after it. `skills.ignoredSkills` is merged the same way. The developer's
// `config.yml` is only read, never written.

use std::io;
use std::path::{Path, PathBuf};

use super::token_guard::config_yaml::string_list;

const FILE_NAME: &str = "preinstalled-skills.yml";

/// The launch warning when the developer's `config.yml` cannot be read, so no overlay is passed.
pub const CONFIG_UNREADABLE: &str =
    "Pre-installed skills were not loaded because your omp config could not be read.";

/// The launch warning when the omp agent folder is unknown: the overlay would replace the
/// developer's own skill lists, so it is not passed.
pub const AGENT_DIR_UNKNOWN: &str =
    "Pre-installed skills were not loaded because your omp folder could not be found.";

/// Where the overlay is written under `data_dir`.
pub fn path(data_dir: &Path) -> PathBuf {
    data_dir.join(FILE_NAME)
}

/// `first` then `extra`, each name once, in the order first seen.
pub fn union(first: Vec<String>, extra: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(first.len() + extra.len());
    for item in first.into_iter().chain(extra.iter().cloned()) {
        if !out.contains(&item) {
            out.push(item);
        }
    }
    out
}

/// Entries are JSON strings, which are valid YAML double-quoted scalars, so a Windows path or an
/// odd name never needs hand escaping.
fn list(key: &str, items: &[String]) -> String {
    // An entry that cannot be serialised is skipped: an empty scalar would add a bogus path or
    // ignore nothing.
    let entries: Vec<String> = items
        .iter()
        .filter_map(|item| serde_json::to_string(item).ok())
        .collect();
    if entries.is_empty() {
        return format!("  {key}: []\n");
    }
    let mut out = format!("  {key}:\n");
    for entry in entries {
        out.push_str(&format!("    - {entry}\n"));
    }
    out
}

/// The overlay text for the two merged lists.
pub fn render(custom_directories: &[String], ignored_skills: &[String]) -> String {
    format!(
        "skills:\n{}{}",
        list("customDirectories", custom_directories),
        list("ignoredSkills", ignored_skills)
    )
}

/// The developer's two lists. A missing file is an empty value; one that exists but cannot be read
/// or understood is an `Err`, because a replaced array would otherwise drop their entries.
async fn developer_lists(config: Option<&Path>) -> Result<(Vec<String>, Vec<String>), String> {
    let Some(config) = config else {
        return Ok((Vec::new(), Vec::new()));
    };
    let text = match tokio::fs::read_to_string(config).await {
        Ok(text) => text,
        Err(err) if err.kind() == io::ErrorKind::NotFound => String::new(),
        Err(err) => return Err(err.to_string()),
    };
    Ok((
        string_list(&text, "skills", "customDirectories")?,
        string_list(&text, "skills", "ignoredSkills")?,
    ))
}

/// Writes the overlay and returns its path. `agent_config` is the developer's `config.yml`;
/// `disabled` the names of pre-installed skills they switched off. `Err` is a launch warning.
pub async fn write(
    data_dir: &Path,
    agent_config: Option<&Path>,
    disabled: &[String],
) -> Result<PathBuf, String> {
    let (custom, ignored) = developer_lists(agent_config).await.map_err(|why| {
        log::warn!("preinstalled: omp config unreadable: {why}");
        CONFIG_UNREADABLE.to_string()
    })?;
    let skills_dir = crate::preinstalled::install::base_dir(data_dir).join("skills");
    let custom = union(custom, &[skills_dir.to_string_lossy().into_owned()]);
    let ignored = union(ignored, disabled);
    let file = path(data_dir);
    super::token_guard::write_atomic_if_changed(&file, render(&custom, &ignored).as_bytes())
        .await
        .map_err(|err| {
            log::warn!("preinstalled: skills overlay not written: {err}");
            format!("Pre-installed skills were not loaded because their overlay could not be written ({err}).")
        })?;
    Ok(file)
}

#[cfg(test)]
#[path = "preinstalled_overlay.test.rs"]
mod tests;

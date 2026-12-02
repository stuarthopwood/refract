// `repositories.setRestrictedFolders`: replaces a Project's restricted folders (#2525). Kept apart
// from `repositories.rs` (#806). Each entry is expanded (`~`), must be absolute and an existing
// folder, so a typo never saves as a restriction that silently guards nothing.

use std::path::{Path, PathBuf};

use serde_json::Value;

use super::{arg_str, invalid_argument, map_registry_error, AppState, Dispatcher, HandlerFuture};

pub fn register(d: &mut Dispatcher) {
    d.register(
        "repositories.setRestrictedFolders",
        repositories_set_restricted_folders,
    );
}

/// `~`, `~/x` and `~\x` expand against `home`; anything else is taken as typed. A trailing
/// separator is dropped so `C:\a\` and `C:\a` are one entry.
fn expand(raw: &str, home: Option<&Path>) -> Result<PathBuf, String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err("A restricted folder cannot be empty.".to_string());
    }
    let expanded = match raw.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            let home =
                home.ok_or_else(|| "The home folder could not be resolved.".to_string())?;
            home.join(rest.trim_start_matches(['/', '\\']))
        }
        _ => PathBuf::from(raw),
    };
    if !expanded.is_absolute() {
        return Err(format!(
            "{raw} is not an absolute path. Use a full path such as C:\\Projects\\secrets or ~/secrets."
        ));
    }
    let text = expanded.to_string_lossy();
    let trimmed = text.trim_end_matches(['/', '\\']);
    // A bare drive or filesystem root trims to nothing useful, so it stays as expanded.
    if trimmed.is_empty() || trimmed.ends_with(':') {
        return Ok(expanded);
    }
    Ok(PathBuf::from(trimmed))
}

/// The expanded, existing, de-duplicated list in the order given, or the first problem in words.
async fn validate(raw: &[String], home: Option<&Path>) -> Result<Vec<String>, String> {
    let mut folders: Vec<String> = Vec::with_capacity(raw.len());
    for entry in raw {
        let path = expand(entry, home)?;
        match tokio::fs::metadata(&path).await {
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => return Err(format!("{} is a file, not a folder.", path.display())),
            Err(_) => return Err(format!("{} does not exist.", path.display())),
        }
        let text = path.to_string_lossy().into_owned();
        if !folders.contains(&text) {
            folders.push(text);
        }
    }
    Ok(folders)
}

fn parse_folders(value: Option<&Value>) -> Option<Vec<String>> {
    value?
        .as_array()?
        .iter()
        .map(|v| v.as_str().map(str::to_string))
        .collect()
}

/// Returns the plain registry shape; the renderer merges its own remote back in.
pub fn repositories_set_restricted_folders(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let usage = "repositories.setRestrictedFolders expects (id, folders: string[])";
        let id = arg_str(&args, 0).ok_or_else(|| invalid_argument(usage))?;
        let raw = parse_folders(args.get(1)).ok_or_else(|| invalid_argument(usage))?;
        let folders = validate(&raw, dirs::home_dir().as_deref())
            .await
            .map_err(invalid_argument)?;
        let updated = state
            .registry
            .lock()
            .await
            .update_repository_restricted_folders(id, folders)
            .await
            .map_err(map_registry_error)?;
        state.session_manager.notify_list_changed();
        Ok(serde_json::to_value(&updated).expect("Repository is always JSON-serialisable"))
    })
}

#[cfg(test)]
#[path = "repositories_restricted.test.rs"]
mod tests;

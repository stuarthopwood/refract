// `ompSettings.get|set|reset`: the curated omp settings. The renderer sends a key and a value, never
// a path; only catalogue keys are read or written, and token guard keys go through the token guard.

use std::path::Path;

use serde_json::{json, Value};

use crate::omp::advisor_roster::agent_dir;
use crate::omp::config::{OmpExecutor, RealOmpExecutor};
use crate::omp::curated::{self, catalogue};
use crate::omp::project_config;
use crate::omp::token_guard::overlay;
use crate::omp::token_guard::values;

use super::token_guard::{apply_change, Change};
use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("ompSettings.get", omp_settings_get);
    d.register("ompSettings.set", omp_settings_set);
    d.register("ompSettings.reset", omp_settings_reset);
}

fn key_arg(args: &[Value], channel: &str) -> Result<String, IpcError> {
    args.first()
        .and_then(|arg| arg.get("key"))
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| invalid_argument(format!("{channel} expects {{ key }}")))
}

/// The open Project's overrides of catalogue keys; none without a known `repositoryId`.
async fn project_overrides(state: &AppState, args: &[Value]) -> Vec<(String, Option<String>)> {
    let Some(id) = args
        .first()
        .and_then(|a| a.get("repositoryId"))
        .and_then(Value::as_str)
    else {
        return Vec::new();
    };
    let path = state
        .registry
        .lock()
        .await
        .get_repository(id)
        .map(|r| r.path.clone());
    match path {
        Some(p) => project_config::read(Path::new(&p), |k| catalogue::find(k).is_some()).await,
        None => Vec::new(),
    }
}

/// Checks, writes, and returns the best-effort warnings. `value` is `None` for a reset (the default
/// is written again, since omp has no unset). A guarded key takes the token guard's path: migrate
/// check, global write, legacy overlay refresh.
async fn apply(
    executor: &dyn OmpExecutor,
    dir: &Path,
    config: Option<&Path>,
    legacy_launched: bool,
    key: &str,
    value: Option<Value>,
) -> Result<Vec<String>, String> {
    let value = match value {
        Some(v) => v,
        None => {
            curated::default_for(key).ok_or_else(|| format!("Not an editable setting: {key}"))?
        }
    };
    curated::check_write(executor, key, &value).await?;
    if !values::is_key(key) {
        curated::write_plain(executor, key, &value).await?;
        return Ok(Vec::new());
    }
    let change = Change::Set(key.to_string(), value.clone());
    let applied = apply_change(executor, dir, config, legacy_launched, change).await?;
    curated::note_written(key, &value);
    Ok(applied.warnings)
}

async fn reply(state: &AppState, args: &[Value], list: &Value, warnings: Vec<String>) -> Value {
    let mut snapshot = curated::snapshot(list, project_overrides(state, args).await);
    snapshot.warnings = warnings;
    json!(snapshot)
}

fn omp_settings_get(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let list = curated::load(&RealOmpExecutor)
            .await
            .map_err(invalid_argument)?;
        Ok(reply(&state, &args, &list, Vec::new()).await)
    })
}

async fn write(
    state: AppState,
    args: Vec<Value>,
    channel: &str,
    value: Option<Value>,
) -> Result<Value, IpcError> {
    let key = key_arg(&args, channel)?;
    let config = agent_dir().map(|d| d.join("config.yml"));
    let warnings = apply(
        &RealOmpExecutor,
        &state.data_dir,
        config.as_deref(),
        overlay::legacy_session_launched(),
        &key,
        value,
    )
    .await
    .map_err(invalid_argument)?;
    let list = curated::current(&RealOmpExecutor)
        .await
        .map_err(invalid_argument)?;
    Ok(reply(&state, &args, &list, warnings).await)
}

fn omp_settings_set(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let value = args
            .first()
            .and_then(|arg| arg.get("value"))
            .cloned()
            .ok_or_else(|| invalid_argument("ompSettings.set expects { key, value }"))?;
        write(state, args, "ompSettings.set", Some(value)).await
    })
}

fn omp_settings_reset(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move { write(state, args, "ompSettings.reset", None).await })
}

// Tests live in a sibling file, as in `token_guard.rs`.
#[cfg(test)]
#[path = "omp_settings_tests.rs"]
mod tests;

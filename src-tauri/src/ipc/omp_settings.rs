// `ompSettings.get|set|reset`: the curated omp settings. The renderer sends a key and a value, never
// a path; only catalogue keys are read or written, and token guard keys go through the token guard.

use std::path::Path;

use serde_json::{json, Value};

use crate::omp::advisor_roster::agent_dir;
use crate::omp::config::{OmpExecutor, RealOmpExecutor};
use crate::omp::curated::{self, catalogue, SettingsError};
use crate::omp::project_config;
use crate::omp::token_guard::overlay;
use crate::omp::token_guard::values;

use super::model_roles::to_ipc_error as omp_ipc_error;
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

/// A rejected key or value is the caller's mistake; a failed `omp` call or token guard step keeps
/// the error kind the rest of the omp config handlers use.
fn to_ipc_error(err: SettingsError) -> IpcError {
    match err {
        SettingsError::Invalid(message) => invalid_argument(message),
        SettingsError::Omp(err) => omp_ipc_error(&err),
        SettingsError::Guard(message) => IpcError::new("omp-probe-failed", message),
    }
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
) -> Result<Vec<String>, SettingsError> {
    let value = match value {
        Some(v) => v,
        None => curated::default_for(key)
            .ok_or_else(|| SettingsError::Invalid(format!("Not an editable setting: {key}")))?,
    };
    curated::check_write(executor, key, &value).await?;
    if !values::is_key(key) {
        curated::write_plain(executor, key, &value).await?;
        return Ok(Vec::new());
    }
    // Checked here so what the token guard path reports afterwards is never the caller's mistake.
    values::validate(key, &value).map_err(SettingsError::Invalid)?;
    let change = Change::Set(key.to_string(), value.clone());
    match apply_change(executor, dir, config, legacy_launched, change).await {
        Ok(applied) => {
            curated::note_written(key, &value);
            Ok(applied.warnings)
        }
        Err(err) => {
            // A guarded write that fails midway may have changed omp anyway.
            curated::forget();
            Err(SettingsError::Guard(err))
        }
    }
}

async fn reply(state: &AppState, args: &[Value], list: &Value, warnings: Vec<String>) -> Value {
    let mut snapshot = curated::snapshot(list, project_overrides(state, args).await);
    snapshot.warnings = warnings;
    json!(snapshot)
}

async fn get(
    state: &AppState,
    args: &[Value],
    executor: &dyn OmpExecutor,
) -> Result<Value, IpcError> {
    let list = curated::load(executor).await.map_err(to_ipc_error)?;
    Ok(reply(state, args, &list, Vec::new()).await)
}

fn omp_settings_get(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move { get(&state, &args, &RealOmpExecutor).await })
}

async fn write(
    state: &AppState,
    args: &[Value],
    channel: &str,
    value: Option<Value>,
    executor: &dyn OmpExecutor,
) -> Result<Value, IpcError> {
    let key = key_arg(args, channel)?;
    let config = agent_dir().map(|d| d.join("config.yml"));
    let warnings = apply(
        executor,
        &state.data_dir,
        config.as_deref(),
        overlay::legacy_session_launched(),
        &key,
        value,
    )
    .await
    .map_err(to_ipc_error)?;
    let list = curated::current(executor).await.map_err(to_ipc_error)?;
    Ok(reply(state, args, &list, warnings).await)
}

fn omp_settings_set(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let value = args
            .first()
            .and_then(|arg| arg.get("value"))
            .cloned()
            .ok_or_else(|| invalid_argument("ompSettings.set expects { key, value }"))?;
        write(
            &state,
            &args,
            "ompSettings.set",
            Some(value),
            &RealOmpExecutor,
        )
        .await
    })
}

fn omp_settings_reset(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move { write(&state, &args, "ompSettings.reset", None, &RealOmpExecutor).await })
}

// Tests live in a sibling file, as in `token_guard.rs`.
#[cfg(test)]
#[path = "omp_settings_tests.rs"]
mod tests;

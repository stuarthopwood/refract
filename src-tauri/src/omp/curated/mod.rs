// Curated omp settings for the Agent section: reads over `omp config list`, plain writes over
// `omp config set`. Guarded keys are also token guard keys; `ipc/omp_settings.rs` writes those
// through the token guard so both Settings pages stay in step.

pub mod catalogue;

use std::collections::BTreeMap;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;

use crate::omp::config::{list_config_with, set_config_with, OmpConfigError, OmpExecutor};
use crate::omp::token_guard::values;

use catalogue::find;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub value: Value,
    pub default: Value,
    pub guarded: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub rows: BTreeMap<String, Row>,
    pub project_overrides: BTreeMap<String, Option<String>>,
    pub warnings: Vec<String>,
}

/// Why a settings call failed; the IPC layer maps each kind to its own error code.
#[derive(Debug)]
pub enum SettingsError {
    /// The key or value is not one the catalogue allows.
    Invalid(String),
    /// An `omp config` call failed.
    Omp(OmpConfigError),
    /// The token guard path failed (migration or write); it reports plain text.
    Guard(String),
}

impl std::fmt::Display for SettingsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Invalid(message) | Self::Guard(message) => f.write_str(message),
            Self::Omp(err) => f.write_str(&err.message),
        }
    }
}

/// The last `omp config list`. A write patches it instead of paying for another list (about 2 s);
/// `load` refreshes it, so an outside edit shows up the next time Settings loads.
static LIST: Mutex<Option<Value>> = Mutex::new(None);

fn cached() -> Option<Value> {
    LIST.lock().expect("poisoned").clone()
}

fn remember(list: &Value) {
    *LIST.lock().expect("poisoned") = Some(list.clone());
}

fn omp_error(prefix: &str, err: OmpConfigError) -> SettingsError {
    SettingsError::Omp(OmpConfigError::new(
        err.code,
        format!("{prefix}: {}", err.message),
    ))
}

/// Reads every setting omp lists and remembers the result.
pub async fn load(executor: &dyn OmpExecutor) -> Result<Value, SettingsError> {
    let list = list_config_with(executor, &[])
        .await
        .map_err(|err| omp_error("Could not read settings", err))?;
    remember(&list);
    Ok(list)
}

/// The remembered list, or a fresh read when there is none yet.
pub async fn current(executor: &dyn OmpExecutor) -> Result<Value, SettingsError> {
    match cached() {
        Some(list) => Ok(list),
        None => load(executor).await,
    }
}

/// The value omp holds for a catalogue key that was never set; token guard keys use that guard's own
/// default so both Settings pages agree.
pub fn default_for(key: &str) -> Option<Value> {
    let entry = find(key)?;
    Some(values::default_for(key).unwrap_or_else(|| entry.default.to_value()))
}

/// A key counts as listed when omp reports it, with or without a value.
fn is_listed(list: &Value, key: &str) -> bool {
    list.get(key).is_some() || values::raw_value(list, key).is_some()
}

/// One row per catalogue key omp lists, with the Project's values for catalogue keys it overrides.
/// A value that is absent or fails the catalogue check shows as the default.
pub fn snapshot(list: &Value, overrides: Vec<(String, Option<String>)>) -> Snapshot {
    let rows = catalogue::all()
        .filter(|entry| is_listed(list, entry.key))
        .filter_map(|entry| {
            let default = default_for(entry.key)?;
            let value = values::raw_value(list, entry.key)
                .filter(|v| entry.check(v).is_ok())
                .cloned()
                .unwrap_or_else(|| default.clone());
            let row = Row {
                value,
                default,
                guarded: values::is_key(entry.key),
            };
            Some((entry.key.to_string(), row))
        })
        .collect();
    Snapshot {
        rows,
        project_overrides: overrides.into_iter().collect(),
        warnings: Vec::new(),
    }
}

/// Keeps the remembered list in step with a write that succeeded.
pub fn note_written(key: &str, value: &Value) {
    let mut guard = LIST.lock().expect("poisoned");
    if let Some(entry) = guard
        .as_mut()
        .and_then(|list| list.get_mut(key))
        .and_then(Value::as_object_mut)
    {
        entry.insert("value".to_string(), value.clone());
    }
}

/// Refuses a key outside the catalogue, a bad value, or a key the installed agent does not list.
/// Runs before any write, so a refused write never reaches `omp`.
pub async fn check_write(
    executor: &dyn OmpExecutor,
    key: &str,
    value: &Value,
) -> Result<(), SettingsError> {
    catalogue::validate(key, value).map_err(SettingsError::Invalid)?;
    if is_listed(&current(executor).await?, key) {
        Ok(())
    } else {
        Err(SettingsError::Invalid(format!(
            "The installed agent does not list {key}"
        )))
    }
}

/// Writes a key that is not a token guard key. Guarded keys go through the token guard instead.
pub async fn write_plain(
    executor: &dyn OmpExecutor,
    key: &str,
    value: &Value,
) -> Result<(), SettingsError> {
    set_config_with(executor, key, value, &[])
        .await
        .map_err(|err| omp_error("Could not save the setting", err))?;
    note_written(key, value);
    Ok(())
}

/// Drops the remembered list so the next read asks omp: a write that failed may have changed it.
pub fn forget() {
    *LIST.lock().expect("poisoned") = None;
}

/// The remembered list, the token guard snapshot and its migration marker are process-wide, so a
/// test that touches any of them holds this lock.
#[cfg(test)]
pub(crate) static SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[cfg(test)]
pub(crate) fn cached_list() -> Option<Value> {
    cached()
}

#[cfg(test)]
mod tests;

// `preinstalled.commands.*` (#2046, FR-304 to FR-307) list and edit the pre-installed commands;
// `preinstalled.items.*` (#2047, #2049, FR-309, FR-311, FR-314 to FR-316) list, switch and reset the
// skills and hooks. Every call returns the whole list, and a command mutation re-filters the slash
// list of the open agents.

use std::collections::HashSet;

use serde_json::{json, Value};

use crate::preinstalled::bundled;
use crate::preinstalled::commands::{self, EffectiveCommand};
use crate::preinstalled::install::{self, ResetError};
use crate::preinstalled::items::{self, ItemView};
use crate::preinstalled::manifest::{self, Kind, Manifest, ManifestError, Origin};
use crate::preinstalled::user_items::{self, UserItem};
use crate::session::agent::builtin_claimed_names;

use super::{
    invalid_argument, not_found, AppState, Dispatcher, HandlerFuture, HandlerResult, IpcError,
};

pub fn register(d: &mut Dispatcher) {
    d.register("preinstalled.commands.list", commands_list);
    d.register("preinstalled.commands.save", commands_save);
    d.register("preinstalled.commands.setEnabled", commands_set_enabled);
    d.register("preinstalled.commands.reset", commands_reset);
    d.register("preinstalled.commands.remove", commands_remove);
    d.register("preinstalled.items.list", items_list);
    d.register("preinstalled.items.setEnabled", items_set_enabled);
    d.register("preinstalled.items.reset", items_reset);
    d.register("preinstalled.items.open", items_open);
}

/// Why a call failed: the edit was refused, or the manifest could not be read or written.
enum Failure {
    Refused(String),
    Manifest(ManifestError),
}

impl From<ManifestError> for Failure {
    fn from(err: ManifestError) -> Self {
        Self::Manifest(err)
    }
}

impl From<Failure> for IpcError {
    fn from(failure: Failure) -> Self {
        match failure {
            Failure::Refused(message) => invalid_argument(message),
            Failure::Manifest(err) => IpcError::new("preinstalled-unavailable", err.to_string()),
        }
    }
}

fn wire(command: &EffectiveCommand) -> Value {
    json!({
        "name": command.name,
        "description": command.description,
        "prompt": command.prompt,
        "enabled": command.enabled,
        "edited": command.edited,
        "origin": command.origin.as_str(),
        "hiddenReason": command.hidden_reason,
    })
}

fn wire_list(list: &[EffectiveCommand]) -> Value {
    Value::Array(list.iter().map(wire).collect())
}

/// What the agents have reported, or the saved list before any has: the builtin names a command may not take.
async fn reported_commands(state: &AppState) -> Vec<Value> {
    let mut raw = Vec::new();
    for agent in state.session_manager.live_agents() {
        raw.extend(agent.raw_commands().await);
    }
    crate::preinstalled::reported_commands(raw).await
}

/// Unlike `load_effective`, an unreadable manifest is an error, so Settings can say so.
async fn list(state: &AppState) -> HandlerResult {
    let raw = reported_commands(state).await;
    let manifest = manifest::reconcile_in(&state.data_dir, &bundled::items())
        .await
        .map_err(Failure::from)?;
    Ok(wire_list(&commands::effective(
        &manifest,
        &builtin_claimed_names(&raw),
    )))
}

async fn refresh_open_agents(state: &AppState) {
    for agent in state.session_manager.live_agents() {
        agent.refresh_commands(&state.data_dir).await;
    }
}

/// Reconciles, applies `edit` and saves, all under the manifest lock. A refused edit writes nothing.
async fn mutate(
    state: &AppState,
    edit: impl FnOnce(&mut Manifest, &HashSet<&str>) -> Result<(), String>,
) -> HandlerResult {
    let raw = reported_commands(state).await;
    let claimed = builtin_claimed_names(&raw);
    let bundle = bundled::items();
    let saved = manifest::update(&state.data_dir, |m| {
        manifest::reconcile(m, &bundle);
        edit(m, &claimed).map_err(Failure::Refused)?;
        Ok::<_, Failure>(m.clone())
    })
    .await?;
    refresh_open_agents(state).await;
    Ok(wire_list(&commands::effective(&saved, &claimed)))
}

fn commands_list(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move { list(&state).await })
}

fn string_field<'a>(input: &'a Value, key: &str) -> Result<&'a str, IpcError> {
    input.get(key).and_then(Value::as_str).ok_or_else(|| {
        invalid_argument(format!("preinstalled.commands.save expects a string {key}"))
    })
}

fn commands_save(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let input = args.first().ok_or_else(|| {
            invalid_argument("preinstalled.commands.save expects { name, description, prompt }")
        })?;
        let name = string_field(input, "name")?;
        let description = string_field(input, "description")?;
        let prompt = string_field(input, "prompt")?;
        mutate(&state, |manifest, claimed| {
            commands::save_command(manifest, name, description, prompt, claimed)
        })
        .await
    })
}

fn commands_set_enabled(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (Some(name), Some(enabled)) = (
            args.first().and_then(Value::as_str),
            args.get(1).and_then(Value::as_bool),
        ) else {
            return Err(invalid_argument(
                "preinstalled.commands.setEnabled expects (name, enabled)",
            ));
        };
        mutate(&state, |manifest, _| {
            commands::set_enabled(manifest, name, enabled)
        })
        .await
    })
}

fn commands_reset(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let Some(name) = args.first().and_then(Value::as_str) else {
            return Err(invalid_argument(
                "preinstalled.commands.reset expects a name",
            ));
        };
        mutate(&state, |manifest, _| {
            commands::reset(manifest, name, &bundled::items())
        })
        .await
    })
}

fn commands_remove(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let Some(name) = args.first().and_then(Value::as_str) else {
            return Err(invalid_argument(
                "preinstalled.commands.remove expects a name",
            ));
        };
        mutate(&state, |manifest, _| commands::remove(manifest, name)).await
    })
}

fn wire_item(item: &ItemView) -> Value {
    json!({
        "kind": item.kind.as_str(),
        "name": item.name,
        "description": item.description,
        "path": item.path,
        "enabled": item.enabled,
        "edited": item.edited,
        "origin": item.origin.as_str(),
        "clash": item.clash,
    })
}

/// The developer's own item: it has no `enabled` (Refract does not switch it) and nothing to reset.
fn wire_user_item(item: &UserItem) -> Value {
    json!({
        "kind": item.kind.as_str(),
        "name": item.name,
        "description": item.description,
        "path": item.path,
        "edited": false,
        "origin": "user",
        "clash": null,
    })
}

/// Where the developer's own skills and hooks are read. A test build lists none, so no test reads
/// the real agent dir; the tests that want rows call `items_wire_in` with a scratch one.
fn user_agent_dir() -> Option<std::path::PathBuf> {
    if cfg!(test) {
        None
    } else {
        crate::omp::advisor_roster::agent_dir()
    }
}

/// Makes sure the files and manifest exist, then reports every pre-installed skill and hook with its
/// on-disk state, followed by the developer's own from `agent_dir`.
async fn items_wire_in(state: &AppState, agent_dir: Option<&std::path::Path>) -> HandlerResult {
    crate::preinstalled::prepare(&state.data_dir)
        .await
        .map_err(|why| IpcError::new("preinstalled-unavailable", why))?;
    let saved = manifest::load(&state.data_dir)
        .await
        .map_err(Failure::from)?;
    let raw = reported_commands(state).await;
    let rows = items::list(&state.data_dir, &saved, &raw).await;
    let own = match agent_dir {
        Some(dir) => user_items::list(dir).await,
        None => Vec::new(),
    };
    Ok(Value::Array(
        rows.iter()
            .map(wire_item)
            .chain(own.iter().map(wire_user_item))
            .collect(),
    ))
}

async fn items_wire(state: &AppState) -> HandlerResult {
    items_wire_in(state, user_agent_dir().as_deref()).await
}

fn items_list(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move { items_wire(&state).await })
}

/// Changes only the manifest flag: the file and its hash stay, and the next launch's overlay or
/// `--hook` list carries the change.
fn items_set_enabled(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (Some(kind), Some(name), Some(enabled)) = (
            args.first().and_then(Value::as_str),
            args.get(1).and_then(Value::as_str),
            args.get(2).and_then(Value::as_bool),
        ) else {
            return Err(invalid_argument(
                "preinstalled.items.setEnabled expects (kind, name, enabled)",
            ));
        };
        let kind = items::parse_kind(kind).map_err(invalid_argument)?;
        manifest::update(&state.data_dir, |m| {
            items::set_enabled(m, kind, name, enabled).map_err(Failure::Refused)
        })
        .await?;
        items_wire(&state).await
    })
}

/// Restores a pre-installed skill or hook file to the bundle and clears its Edited state. The
/// developer's own items are not in the bundle, so they are refused.
fn items_reset(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (Some(kind), Some(name)) = (
            args.first().and_then(Value::as_str),
            args.get(1).and_then(Value::as_str),
        ) else {
            return Err(invalid_argument(
                "preinstalled.items.reset expects (kind, name)",
            ));
        };
        let kind = items::parse_kind(kind).map_err(invalid_argument)?;
        crate::preinstalled::prepare(&state.data_dir)
            .await
            .map_err(|why| IpcError::new("preinstalled-unavailable", why))?;
        install::reset(&state.data_dir, bundled::BUNDLED, kind, name)
            .await
            .map_err(|err| match err {
                ResetError::NotBundled(message) => invalid_argument(message),
                ResetError::Io(message) => IpcError::new("preinstalled-unavailable", message),
                ResetError::Manifest(err) => {
                    IpcError::new("preinstalled-unavailable", err.to_string())
                }
            })?;
        items_wire(&state).await
    })
}

/// How a listed file is shown: a skill opens in the default editor, but a hook is only revealed in
/// its folder, because opening a `.js` file may run it under Windows Script Host.
#[derive(Debug, PartialEq, Eq)]
enum OpenAction {
    Open,
    Reveal,
}

fn open_action(kind: Kind) -> OpenAction {
    match kind {
        Kind::Hook => OpenAction::Reveal,
        Kind::Skill | Kind::Command => OpenAction::Open,
    }
}

/// The file of the skill or hook `kind`/`origin`/`name`. A default item is resolved from the bundle
/// and an own item by scanning the developer's folders only: no install, no manifest, no full
/// list. The path never comes from the caller.
async fn item_path_in(
    state: &AppState,
    agent_dir: Option<&std::path::Path>,
    kind: Kind,
    origin: Origin,
    name: &str,
) -> Result<String, IpcError> {
    let path = match origin {
        Origin::Default => bundled::BUNDLED
            .iter()
            .find(|b| b.kind == kind && b.name == name)
            .and_then(|b| install::file_path(&state.data_dir, b.kind, b.name))
            .map(|file| file.to_string_lossy().into_owned()),
        Origin::User => match agent_dir {
            Some(dir) => user_items::find(dir, kind, name).await.map(|i| i.path),
            None => None,
        },
    };
    path.ok_or_else(|| {
        not_found(format!(
            "{name} is not a listed {} from {}.",
            kind.as_str(),
            origin.as_str()
        ))
    })
}

fn parse_origin(text: &str) -> Result<Origin, String> {
    match text {
        "default" => Ok(Origin::Default),
        "user" => Ok(Origin::User),
        other => Err(format!("{other} is not an origin.")),
    }
}

fn show(action: OpenAction, path: String) -> Result<(), String> {
    match action {
        OpenAction::Open => {
            tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string())
        }
        OpenAction::Reveal => super::files::show_item_in_folder(std::path::Path::new(&path))
            .map_err(|e| e.to_string()),
    }
}

/// Opens a listed skill, or reveals a listed hook, by kind, origin and name.
fn items_open(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (Some(kind), Some(origin), Some(name)) = (
            args.first().and_then(Value::as_str),
            args.get(1).and_then(Value::as_str),
            args.get(2).and_then(Value::as_str),
        ) else {
            return Err(invalid_argument(
                "preinstalled.items.open expects (kind, origin, name)",
            ));
        };
        let kind = items::parse_kind(kind).map_err(invalid_argument)?;
        let origin = parse_origin(origin).map_err(invalid_argument)?;
        let path = item_path_in(&state, user_agent_dir().as_deref(), kind, origin, name).await?;
        let action = open_action(kind);
        tokio::task::spawn_blocking(move || show(action, path))
            .await
            .map_err(|err| IpcError::new("open-failed", err.to_string()))?
            .map_err(|err| IpcError::new("open-failed", err))?;
        Ok(Value::Null)
    })
}

#[cfg(test)]
#[path = "preinstalled.test.rs"]
mod tests;

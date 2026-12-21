// `avatar.getCharacters`, `avatar.getManifest`, `avatar.getFrame`, `avatar.showCharactersFolder`,
// `avatar.getState` and `avatar.userActive` (spec 152, contract avatar-ipc.md).

use std::path::{Path, PathBuf};
use std::time::Instant;

use serde_json::{json, Value};

use super::{arg_str, invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};
use crate::avatar::driver::AvatarSignal;
use crate::avatar::emotion::AvatarFrameKey;
use crate::avatar::manifest::{bundled_catalog, AvatarManifest, AvatarManifestView};
use crate::store::character_packs::{self, FrameError, PackScan};
use crate::store::settings::personal_agent_character::is_valid_id;

pub fn register(d: &mut Dispatcher) {
    // String literals, so scripts/check-parity.mjs can see the registrations.
    d.register("avatar.getCharacters", avatar_get_characters);
    d.register("avatar.getManifest", avatar_get_manifest);
    d.register("avatar.getState", avatar_get_state);
    d.register("avatar.userActive", avatar_user_active);
    d.register("avatar.getFrame", avatar_get_frame);
    d.register("avatar.showCharactersFolder", avatar_show_characters_folder);
}

fn session_id_arg<'a>(args: &'a [Value], channel: &str) -> Result<&'a str, IpcError> {
    match arg_str(args, 0) {
        Some(id) if !id.is_empty() => Ok(id),
        _ => Err(invalid_argument(format!(
            "{channel} expects a non-empty sessionId"
        ))),
    }
}

/// The pack scan on a blocking thread: it reads the disk synchronously.
async fn scan_packs(data_dir: &Path) -> Result<PackScan, IpcError> {
    let data_dir = data_dir.to_path_buf();
    tokio::task::spawn_blocking(move || character_packs::scan(&data_dir, &bundled_ids()))
        .await
        .map_err(|err| IpcError::new("internal", err.to_string()))
}

fn bundled_ids() -> Vec<&'static str> {
    bundled_catalog()
        .characters
        .iter()
        .map(|c| c.id.as_str())
        .collect()
}

fn summary(manifest: &AvatarManifest, source: &str) -> Value {
    json!({
        "id": manifest.id,
        "name": manifest.name,
        "shortName": manifest.short_name,
        "source": source,
    })
}

/// Bundled characters in catalogue order, then user packs by folder name, and the packs refused.
pub fn avatar_get_characters(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let catalog = bundled_catalog();
        let scan = scan_packs(&state.data_dir).await?;
        let characters: Vec<Value> = catalog
            .characters
            .iter()
            .map(|c| summary(c, "bundled"))
            .chain(scan.packs.iter().map(|p| summary(&p.manifest, "user")))
            .collect();
        Ok(json!({
            "defaultCharacterId": catalog.default_character_id,
            "characters": characters,
            "rejected": scan.rejected,
        }))
    })
}

/// The manifest of the stored character; a vanished or invalid pack reads as the default, and
/// the stored id is left alone so the pack returns when it is fixed (FR-065).
pub fn avatar_get_manifest(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let id = state
            .settings
            .lock()
            .await
            .personal_agent_character_id()
            .to_owned();
        let catalog = bundled_catalog();
        let user_pack = if catalog.find(&id).is_none() && is_valid_id(&id) {
            scan_packs(&state.data_dir)
                .await?
                .packs
                .into_iter()
                .find(|pack| pack.id == id)
        } else {
            None
        };
        let view = match user_pack {
            Some(pack) => AvatarManifestView {
                source: "user",
                ..pack.manifest.view()
            },
            None => catalog.resolve(&id).view(),
        };
        Ok(serde_json::to_value(view).expect("the view is always JSON-serialisable"))
    })
}

/// One frame of a user pack as a PNG data URL.
pub fn avatar_get_frame(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (Some(id), Some(frame_key)) = (arg_str(&args, 0), arg_str(&args, 1)) else {
            return Err(invalid_argument(
                "avatar.getFrame expects a characterId and a frameKey",
            ));
        };
        let known_key = serde_json::from_value::<AvatarFrameKey>(json!(frame_key)).is_ok();
        if !known_key || !is_valid_id(id) || bundled_catalog().find(id).is_some() {
            return Err(invalid_argument(
                "avatar.getFrame expects a user pack id and one of the six frame keys",
            ));
        }
        let data_dir = state.data_dir.clone();
        let (id, frame_key) = (id.to_owned(), frame_key.to_owned());
        let result = tokio::task::spawn_blocking(move || {
            character_packs::read_frame_data_url(&data_dir, &bundled_ids(), &id, &frame_key)
        })
        .await
        .map_err(|err| IpcError::new("internal", err.to_string()))?;
        match result {
            Ok(data_url) => Ok(json!({ "dataUrl": data_url })),
            Err(FrameError::NotFound) => Err(IpcError::new(
                "character-not-found",
                "no character pack with that id and frame",
            )),
            Err(FrameError::Invalid(reason)) => Err(IpcError::new("character-invalid", reason)),
        }
    })
}

/// Creates the user characters folder when missing, then opens it.
pub fn avatar_show_characters_folder(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let dir = ensure_characters_dir(&state.data_dir).await?;
        tauri_plugin_opener::open_path(dir, None::<&str>)
            .map_err(|err| IpcError::new("unsupported", err.to_string()))?;
        Ok(Value::Null)
    })
}

async fn ensure_characters_dir(data_dir: &Path) -> Result<PathBuf, IpcError> {
    let dir = character_packs::characters_dir(data_dir);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|err| IpcError::new("unsupported", err.to_string()))?;
    Ok(dir)
}

/// True for a bundled id or the id of a user pack that scans valid now.
pub(super) async fn is_selectable_character(data_dir: &Path, id: &str) -> Result<bool, IpcError> {
    if bundled_catalog().find(id).is_some() {
        return Ok(true);
    }
    if !is_valid_id(id) {
        return Ok(false);
    }
    Ok(scan_packs(data_dir)
        .await?
        .packs
        .iter()
        .any(|pack| pack.id == id))
}

pub fn avatar_get_state(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let id = session_id_arg(&args, "avatar.getState")?;
        Ok(state
            .session_manager
            .avatar()
            .state(id)
            .map_or(Value::Null, |event| {
                serde_json::to_value(event).expect("the event is always JSON-serialisable")
            }))
    })
}

pub fn avatar_user_active(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let id = session_id_arg(&args, "avatar.userActive")?;
        let Some(active) = args.get(1).and_then(Value::as_bool) else {
            return Err(invalid_argument(
                "avatar.userActive expects a boolean `active`",
            ));
        };
        let is_personal = state
            .registry
            .lock()
            .await
            .get_session(id)
            .is_some_and(|session| session.is_personal());
        if !is_personal {
            return Err(IpcError::new(
                "not-personal-agent",
                "the character only follows the Personal Agent",
            ));
        }
        let now = Instant::now();
        let avatar = state.session_manager.avatar();
        avatar.track(id, now);
        avatar.signal(id, AvatarSignal::UserActive(active), now);
        Ok(Value::Null)
    })
}

#[cfg(test)]
#[path = "avatar.test.rs"]
mod tests;

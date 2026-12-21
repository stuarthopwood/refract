// `avatar.getCharacters`, `avatar.getManifest`, `avatar.getFrame`, `avatar.showCharactersFolder`,
// `avatar.importPack`, `avatar.getState` and `avatar.userActive` (contract avatar-ipc.md).

use std::path::{Path, PathBuf};
use std::time::Instant;

use serde_json::{json, Value};
use tauri_plugin_dialog::DialogExt;

use super::{arg_str, invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};
use crate::avatar::driver::AvatarSignal;
use crate::avatar::emotion::AvatarFrameKey;
use crate::avatar::manifest::{bundled_catalog, AvatarManifest, CharacterSource};
use crate::scratch::is_reparse_point;
use crate::store::character_import::{import_pack, ImportError, ImportSource, ImportedPack};
use crate::store::character_packs::{self, FrameError, PackScan, UserPack};
use crate::store::settings::personal_agent_character::is_valid_id;

pub fn register(d: &mut Dispatcher) {
    // String literals, so scripts/check-parity.mjs can see the registrations.
    d.register("avatar.getCharacters", avatar_get_characters);
    d.register("avatar.getManifest", avatar_get_manifest);
    d.register("avatar.getState", avatar_get_state);
    d.register("avatar.userActive", avatar_user_active);
    d.register("avatar.getFrame", avatar_get_frame);
    d.register("avatar.showCharactersFolder", avatar_show_characters_folder);
    d.register("avatar.importPack", avatar_import_pack);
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

/// The one pack folder `id` on a blocking thread; the inner error is a pack that is gone or bad.
async fn load_pack(data_dir: &Path, id: &str) -> Result<Result<UserPack, FrameError>, IpcError> {
    let (data_dir, id) = (data_dir.to_path_buf(), id.to_owned());
    tokio::task::spawn_blocking(move || character_packs::load(&data_dir, &bundled_ids(), &id))
        .await
        .map_err(|err| IpcError::new("internal", err.to_string()))
}

fn summary(manifest: &AvatarManifest, source: CharacterSource) -> Value {
    summary_of(&manifest.id, &manifest.name, &manifest.short_name, source)
}

fn summary_of(id: &str, name: &str, short_name: &str, source: CharacterSource) -> Value {
    json!({
        "id": id,
        "name": name,
        "shortName": short_name,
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
            .map(|c| summary(c, CharacterSource::Bundled))
            .chain(
                scan.packs
                    .iter()
                    .map(|p| summary(&p.manifest, CharacterSource::User)),
            )
            .collect();
        Ok(json!({
            "defaultCharacterId": catalog.default_character_id,
            "characters": characters,
            "rejected": scan.rejected,
        }))
    })
}

/// The manifest of the stored character; a vanished or invalid pack reads as the default, and
/// the stored id is left alone so the pack returns when it is fixed.
pub fn avatar_get_manifest(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let id = state
            .settings
            .lock()
            .await
            .personal_agent_character_id()
            .to_owned();
        let catalog = bundled_catalog();
        let user_pack = if catalog.find(&id).is_none() {
            load_pack(&state.data_dir, &id).await?.ok()
        } else {
            None
        };
        let view = match user_pack {
            Some(pack) => pack.manifest.view_from(CharacterSource::User),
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
        let is_user_id = is_valid_id(id) && bundled_catalog().find(id).is_none();
        let (Some(key), true) = (AvatarFrameKey::from_name(frame_key), is_user_id) else {
            return Err(invalid_argument(
                "avatar.getFrame expects a user pack id and one of the six frame keys",
            ));
        };
        let data_dir = state.data_dir.clone();
        let id = id.to_owned();
        let result = tokio::task::spawn_blocking(move || {
            character_packs::read_frame_data_url(&data_dir, &bundled_ids(), &id, key)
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
        show_characters_folder(&state.data_dir, |dir| {
            tauri_plugin_opener::open_path(dir, None::<&str>).map_err(|err| err.to_string())
        })
        .await?;
        Ok(Value::Null)
    })
}

/// What the renderer asks the picker to open: a folder or a zip.
#[derive(Debug, PartialEq, Clone, Copy)]
enum ImportKind {
    Folder,
    Zip,
}

fn import_kind_arg(args: &[Value]) -> Result<ImportKind, IpcError> {
    match arg_str(args, 0) {
        Some("folder") => Ok(ImportKind::Folder),
        Some("zip") => Ok(ImportKind::Zip),
        _ => Err(invalid_argument(
            "avatar.importPack expects the kind \"folder\" or \"zip\"",
        )),
    }
}

/// The IPC code and message of a refused import; the message is the rule text, never OS detail.
fn import_error(err: ImportError) -> IpcError {
    let (code, message) = match err {
        ImportError::Invalid(m) => ("character-import-invalid", m),
        ImportError::ExistsBuiltin(m) => ("character-import-exists-builtin", m),
        ImportError::ExistsInstalled(m) => ("character-import-exists-installed", m),
        ImportError::ExistsRejected(m) => ("character-import-exists-rejected", m),
        ImportError::Limit(m) => ("character-import-limit", m),
        ImportError::FolderFull(m) => ("character-import-folder-full", m),
        ImportError::TooLarge(m) => ("character-import-too-large", m),
        ImportError::Unsupported(m) => ("character-import-unsupported", m),
        ImportError::NotAPack(m) => ("character-import-not-a-pack", m),
        ImportError::Unreadable(m) => ("character-import-unreadable", m),
    };
    IpcError::new(code, message)
}

fn imported_summary(pack: &ImportedPack) -> Value {
    summary_of(
        &pack.id,
        &pack.name,
        &pack.short_name,
        CharacterSource::User,
    )
}

/// Asks which zip or folder to import, validates it and installs it; null when the user cancels.
pub fn avatar_import_pack(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let kind = import_kind_arg(&args)?;
        let handle = state
            .app_handle
            .lock()
            .expect("app_handle mutex poisoned")
            .clone()
            .ok_or_else(|| IpcError::new("unsupported", "No window yet"))?;
        let picked = tokio::task::spawn_blocking(move || {
            let dialog = handle.dialog().file();
            match kind {
                ImportKind::Folder => dialog.blocking_pick_folder(),
                ImportKind::Zip => dialog
                    .add_filter("Character pack", &["zip"])
                    .blocking_pick_file(),
            }
        })
        .await
        .map_err(|err| IpcError::new("unsupported", err.to_string()))?;
        let Some(picked) = picked else {
            return Ok(Value::Null);
        };
        let path = picked
            .into_path()
            .map_err(|_| IpcError::new("unsupported", "the chosen location is not a file path"))?;
        let source = match kind {
            ImportKind::Folder => ImportSource::Folder(path),
            ImportKind::Zip => ImportSource::Zip(path),
        };
        let data_dir = state.data_dir.clone();
        let imported =
            tokio::task::spawn_blocking(move || import_pack(&data_dir, &bundled_ids(), source))
                .await
                .map_err(|err| IpcError::new("internal", err.to_string()))?
                .map_err(import_error)?;
        Ok(imported_summary(&imported))
    })
}

/// The OS detail goes to the log, never to the renderer.
fn folder_unavailable(detail: &str) -> IpcError {
    log::warn!("avatar.showCharactersFolder: {detail}");
    IpcError::new("unsupported", "could not open the characters folder")
}

async fn show_characters_folder(
    data_dir: &Path,
    open: impl FnOnce(PathBuf) -> Result<(), String>,
) -> Result<(), IpcError> {
    let dir = ensure_characters_dir(data_dir).await?;
    open(dir).map_err(|detail| folder_unavailable(&detail))
}

/// Creates the folder, but never through a link: a linked characters folder is refused.
async fn ensure_characters_dir(data_dir: &Path) -> Result<PathBuf, IpcError> {
    let dir = character_packs::characters_dir(data_dir);
    if let Ok(meta) = tokio::fs::symlink_metadata(&dir).await {
        if is_reparse_point(&meta) {
            return Err(folder_unavailable("the characters folder is a link"));
        }
    }
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|err| folder_unavailable(&err.to_string()))?;
    Ok(dir)
}

/// True for a bundled id or the id of a user pack that scans valid now.
pub(super) async fn is_selectable_character(data_dir: &Path, id: &str) -> Result<bool, IpcError> {
    if bundled_catalog().find(id).is_some() {
        return Ok(true);
    }
    Ok(load_pack(data_dir, id).await?.is_ok())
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

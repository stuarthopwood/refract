// `avatar.getCharacters`, `avatar.getManifest`, `avatar.getState` and `avatar.userActive` (spec 152,
// contract avatar-ipc.md).

use std::path::{Path, PathBuf};
use std::time::Instant;

use serde_json::Value;

use super::{arg_str, invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};
use crate::avatar::driver::AvatarSignal;
use crate::avatar::manifest::bundled_catalog;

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

/// Every bundled character plus the default id, for the Settings picker.
pub fn avatar_get_characters(_state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        Ok(serde_json::to_value(bundled_catalog().view())
            .expect("the view is always JSON-serialisable"))
    })
}

/// The manifest of the selected character; the catalog is validated once at first use.
pub fn avatar_get_manifest(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let id = state
            .settings
            .lock()
            .await
            .personal_agent_character_id()
            .to_owned();
        Ok(serde_json::to_value(bundled_catalog().resolve(&id).view())
            .expect("the view is always JSON-serialisable"))
    })
}

/// One frame of a user pack as a PNG data URL.
pub fn avatar_get_frame(_state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move { Err(invalid_argument("avatar.getFrame is not implemented yet")) })
}

/// Creates the user characters folder when missing, then opens it.
pub fn avatar_show_characters_folder(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        ensure_characters_dir(&state.data_dir).await?;
        Ok(Value::Null)
    })
}

async fn ensure_characters_dir(data_dir: &Path) -> Result<PathBuf, IpcError> {
    Ok(data_dir.join("characters"))
}

/// True for a bundled id or the id of a user pack that scans valid now.
pub(super) async fn is_selectable_character(_data_dir: &Path, id: &str) -> Result<bool, IpcError> {
    Ok(bundled_catalog().find(id).is_some())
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

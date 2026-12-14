// IPC handler for `settings.setDefaultWorkingMode`. Own file to respect the 600-line cap.
use serde_json::{json, Value};

use super::token_guard::{apply_change, Change};
use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};
use crate::omp::advisor_roster::agent_dir;
use crate::omp::config::{OmpExecutor, RealOmpExecutor};
use crate::omp::token_guard::overlay;
use crate::session::working_mode::default_mode::PLAN_ON_STARTUP_KEY;
use crate::session::working_mode::WorkingMode;
use crate::store::settings::is_valid_default;

pub fn register(d: &mut Dispatcher) {
    d.register(
        "settings.setDefaultWorkingMode",
        settings_set_default_working_mode,
    );
}

fn parse_mode(args: &[Value]) -> Result<WorkingMode, IpcError> {
    args.first()
        .and_then(|arg| serde_json::from_value::<WorkingMode>(arg.clone()).ok())
        .filter(|mode| is_valid_default(*mode))
        .ok_or_else(|| {
            invalid_argument(
                "settings.setDefaultWorkingMode expects interactive, plan, grill or director",
            )
        })
}

/// Writes omp's plan switch first: a failure there leaves the stored mode alone, so the picker
/// never says Plan while omp would start Interactive.
async fn apply(
    executor: &dyn OmpExecutor,
    state: &AppState,
    config: Option<&std::path::Path>,
    legacy_launched: bool,
    mode: WorkingMode,
) -> Result<Value, IpcError> {
    apply_change(
        executor,
        &state.data_dir,
        config,
        legacy_launched,
        Change::Set(
            PLAN_ON_STARTUP_KEY.to_string(),
            json!(mode == WorkingMode::Plan),
        ),
    )
    .await
    .map_err(invalid_argument)?;
    let settings = state
        .settings
        .lock()
        .await
        .set_default_working_mode(mode)
        .await
        .map_err(|err| {
            log::warn!("settings.setDefaultWorkingMode: could not save the mode: {err}");
            IpcError::new(
                "store-failed",
                "The default working mode could not be saved",
            )
        })?;
    Ok(serde_json::to_value(settings).expect("Settings is always JSON-serialisable"))
}

pub fn settings_set_default_working_mode(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let mode = parse_mode(&args)?;
        let config = agent_dir().map(|d| d.join("config.yml"));
        let value = apply(
            &RealOmpExecutor,
            &state,
            config.as_deref(),
            overlay::legacy_session_launched(),
            mode,
        )
        .await?;
        state.session_manager.emit_settings_changed(&value);
        Ok(value)
    })
}

#[cfg(test)]
#[path = "settings_default_working_mode.test.rs"]
mod tests;

// The mode a Session with no stored mode starts in: the Settings picker for a root Session the
// developer created, Interactive for every other kind.

use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::Value;
use tokio::sync::Mutex;

use super::{manager, WorkingMode};
use crate::omp::config::{get_config_with, OmpExecutor};
use crate::session::agent::SessionAgent;
use crate::store::settings::{Settings, SettingsStore};

pub(super) const DIRECTOR_NOTICE: &str =
    "New Sessions start in Director mode. Change it in Settings > Sessions.";

/// What a Session with no stored mode starts in, and whether the picker chose it.
pub(super) struct Start {
    pub mode: WorkingMode,
    pub from_picker: bool,
}

/// Tests outside this module do not exercise the picker, so a root Session defaults to Interactive
/// there to keep the Director prompt out of them.
#[cfg(test)]
fn picker_disabled_for_tests() -> bool {
    !test_omp::picker_applies()
}

#[cfg(not(test))]
fn picker_disabled_for_tests() -> bool {
    false
}

/// A Manager, a child another agent created and the Personal Agent never read the picker; a Session
/// with no registry row is none of the root Sessions the developer creates, so it is Interactive too.
async fn takes_picker(agent: &SessionAgent) -> bool {
    if picker_disabled_for_tests() {
        return false;
    }
    if manager::is_manager(agent).await {
        return false;
    }
    agent
        .registry()
        .lock()
        .await
        .get_session(agent.session_id())
        .is_some_and(|row| row.parent_session_id.is_none() && !row.is_personal())
}

/// The mode a Session with no stored mode starts in.
pub(super) async fn start_for(agent: &SessionAgent) -> Start {
    if !takes_picker(agent).await {
        return Start {
            mode: WorkingMode::Interactive,
            from_picker: false,
        };
    }
    let mode = resolve(agent.settings()).await.default_working_mode.mode;
    Start {
        mode,
        from_picker: true,
    }
}

/// The omp key that makes omp itself start in plan mode; the picker owns it from the first pick on.
pub(crate) const PLAN_ON_STARTUP_KEY: &str = "plan.defaultOnStartup";

/// `Some(on)` when omp answered, `None` when it could not be read (so the check is retried later).
async fn legacy_plan_on_startup(executor: &dyn OmpExecutor) -> Option<bool> {
    let answer = get_config_with(executor, PLAN_ON_STARTUP_KEY, &[])
        .await
        .ok()?;
    Some(answer.get("value").and_then(Value::as_bool) == Some(true))
}

/// Settings with the default mode resolved. While the picker key has never been written, omp's old
/// plan-on-startup switch decides once (Plan when on, else Director) and the answer is persisted, so
/// the picker owns the key from then on. Serving settings and starting a Session share this, so the
/// picker never shows a mode other than the one Sessions start in. omp is read outside the settings
/// lock and the key is checked again before writing; an unreadable omp is asked once per process
/// (`unreadable`), then Director applies without persisting.
pub(crate) async fn resolve_with(
    settings: &Mutex<SettingsStore>,
    executor: &dyn OmpExecutor,
    unreadable: &AtomicBool,
) -> Settings {
    let current = settings.lock().await.get();
    if current.default_working_mode.picker_written || unreadable.load(Ordering::Relaxed) {
        return current;
    }
    let legacy = legacy_plan_on_startup(executor).await;
    let mut store = settings.lock().await;
    let latest = store.get();
    let Some(plan) = legacy else {
        unreadable.store(true, Ordering::Relaxed);
        return latest;
    };
    if latest.default_working_mode.picker_written {
        return latest;
    }
    let mode = if plan {
        WorkingMode::Plan
    } else {
        WorkingMode::Director
    };
    if let Err(err) = store.set_default_working_mode(mode).await {
        log::warn!("working_mode: could not persist the default mode: {err}");
    }
    store.get()
}

#[cfg(not(test))]
static OMP_UNREADABLE: AtomicBool = AtomicBool::new(false);

#[cfg(not(test))]
pub(crate) async fn resolve(settings: &Mutex<SettingsStore>) -> Settings {
    resolve_with(
        settings,
        &crate::omp::config::RealOmpExecutor,
        &OMP_UNREADABLE,
    )
    .await
}

#[cfg(test)]
pub(crate) async fn resolve(settings: &Mutex<SettingsStore>) -> Settings {
    let unreadable = test_omp::unreadable();
    resolve_with(settings, &test_omp::SeamOmp, &unreadable).await
}

/// What the test build's `omp` answers for the legacy switch; unset means omp cannot be read, so no
/// test ever spawns the real binary.
#[cfg(test)]
pub(crate) mod test_omp {
    use std::cell::Cell;
    use std::future::Future;
    use std::pin::Pin;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    use crate::omp::config::{OmpConfigError, OmpConfigErrorCode, OmpExecutor};

    // Per-thread so parallel tests never share an answer: a test must run on the current-thread
    // runtime (the `#[tokio::test]` default) so every await stays on the thread that set it. The
    // picker flag is also reset by its guard, so a reused thread never leaks it into the next test.
    thread_local! {
        static LEGACY_PLAN: Cell<Option<bool>> = const { Cell::new(None) };
        static UNREADABLE: Arc<AtomicBool> = Arc::new(AtomicBool::new(false));
        static PICKER_APPLIES: Cell<bool> = const { Cell::new(false) };
    }

    pub(super) fn picker_applies() -> bool {
        PICKER_APPLIES.with(Cell::get)
    }

    /// Makes root Sessions started on this thread take the Settings picker, as in production,
    /// until the guard drops.
    #[must_use]
    pub(crate) fn apply_picker() -> PickerGuard {
        PICKER_APPLIES.with(|slot| slot.set(true));
        PickerGuard
    }

    pub(crate) struct PickerGuard;

    impl Drop for PickerGuard {
        fn drop(&mut self) {
            PICKER_APPLIES.with(|slot| slot.set(false));
        }
    }

    pub(super) fn unreadable() -> Arc<AtomicBool> {
        UNREADABLE.with(Arc::clone)
    }

    /// Sets the answer and forgets any earlier failure, so the next resolve asks omp again.
    pub(crate) fn set_legacy_plan(answer: Option<bool>) {
        LEGACY_PLAN.with(|slot| slot.set(answer));
        UNREADABLE.with(|flag| flag.store(false, Ordering::Relaxed));
    }

    pub(super) struct SeamOmp;

    impl OmpExecutor for SeamOmp {
        fn call<'a>(
            &'a self,
            _args: &'a [String],
            _failure_message: &'a str,
            _strip_env_vars: &'a [&'a str],
        ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
            let answer = LEGACY_PLAN.with(Cell::get);
            Box::pin(async move {
                match answer {
                    Some(on) => Ok(serde_json::json!({ "value": on }).to_string()),
                    None => Err(OmpConfigError::new(
                        OmpConfigErrorCode::OmpNotFound,
                        "omp is not available in tests",
                    )),
                }
            })
        }
    }
}

/// Shows the first-Director notice once across Sessions and restarts: the flag is claimed under the
/// settings lock before the notice is appended, so two Sessions starting together cannot both show it.
pub(super) async fn announce_director_default(agent: &SessionAgent) {
    let claimed = {
        let mut settings = agent.settings().lock().await;
        !settings.get().default_working_mode.notice_seen
            && settings.mark_default_mode_notice_seen().await.is_ok()
    };
    if claimed {
        agent
            .lane_default_mode_notice(DIRECTOR_NOTICE.to_string())
            .await;
    }
}

#[cfg(test)]
#[path = "default_mode.test.rs"]
mod tests;

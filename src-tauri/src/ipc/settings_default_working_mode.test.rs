use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex as StdMutex};

use serde_json::json;
use tokio::sync::Mutex as AsyncMutex;

use super::*;
use crate::events::EventSink;
use crate::omp::config::{OmpConfigError, OmpConfigErrorCode};
use crate::omp::curated::SERIAL;
use crate::omp::token_guard::values;
use crate::session::working_mode::default_mode::test_omp;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;

/// Fake `omp` that records every `config set` and can refuse them.
struct FakeOmp {
    sets: StdMutex<Vec<Vec<String>>>,
    fail_sets: bool,
}

impl FakeOmp {
    fn new(fail_sets: bool) -> Self {
        Self {
            sets: StdMutex::new(Vec::new()),
            fail_sets,
        }
    }

    fn written(&self) -> Vec<Vec<String>> {
        self.sets.lock().unwrap().clone()
    }
}

impl OmpExecutor for FakeOmp {
    fn call<'a>(
        &'a self,
        args: &'a [String],
        _failure_message: &'a str,
        _strip_env_vars: &'a [&'a str],
    ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
        Box::pin(async move {
            if args[0] == "--version" {
                return Ok("19.1.1\n".to_string());
            }
            match args[1].as_str() {
                "list" => Ok("{}".to_string()),
                "set" if self.fail_sets => Err(OmpConfigError::new(
                    OmpConfigErrorCode::OmpFailed,
                    "omp is unavailable",
                )),
                "set" => {
                    self.sets.lock().unwrap().push(args.to_vec());
                    Ok("{}".to_string())
                }
                other => panic!("unexpected omp call: {other}"),
            }
        })
    }
}

async fn make_state() -> AppState {
    let dir =
        crate::test_scratch::path(format!("refract-default-mode-ipc-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    std::fs::write(
        dir.join("token-guard-migration.json"),
        r#"{"cacheRetentionApplied":true,"prewalkAutoApplied":true}"#,
    )
    .unwrap();
    let registry = Arc::new(AsyncMutex::new(
        RegistryStore::open(&dir).await.expect("open registry"),
    ));
    let settings = Arc::new(AsyncMutex::new(
        SettingsStore::open(&dir).await.expect("open settings"),
    ));
    let slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle: slot,
        session_manager,
    }
}

fn plan_switch(on: bool) -> Vec<String> {
    [
        "config",
        "set",
        PLAN_ON_STARTUP_KEY,
        "--json",
        "--",
        if on { "true" } else { "false" },
    ]
    .map(String::from)
    .to_vec()
}

async fn stored_mode(state: &AppState) -> WorkingMode {
    state.settings.lock().await.get().default_working_mode.mode
}

#[tokio::test]
async fn away_an_unknown_value_or_a_missing_argument_is_rejected_and_nothing_changes() {
    for args in [
        vec![json!("away")],
        vec![json!("autopilot")],
        vec![json!(3)],
        vec![json!(null)],
        vec![],
    ] {
        let state = make_state().await;
        let err = settings_set_default_working_mode(state.clone(), args.clone())
            .await
            .expect_err("must be rejected");
        assert_eq!(err.code, "invalid-argument", "{args:?}");
        assert_eq!(stored_mode(&state).await, WorkingMode::Director, "{args:?}");
    }
}

#[tokio::test]
async fn each_picker_mode_is_stored_and_plan_alone_switches_omps_plan_start_on() {
    let _serial = SERIAL.lock().await;
    for (mode, plan_on) in [
        (WorkingMode::Plan, true),
        (WorkingMode::Interactive, false),
        (WorkingMode::Grill, false),
        (WorkingMode::Director, false),
    ] {
        values::forget();
        let state = make_state().await;
        let omp = FakeOmp::new(false);
        let result = apply(&omp, &state, None, false, mode).await.unwrap();
        assert_eq!(
            result["defaultWorkingMode"],
            serde_json::to_value(mode).unwrap()
        );
        assert_eq!(stored_mode(&state).await, mode);
        assert_eq!(omp.written(), vec![plan_switch(plan_on)], "{mode:?}");
    }
}

#[tokio::test]
async fn a_failed_omp_write_leaves_the_stored_mode_alone() {
    let _serial = SERIAL.lock().await;
    values::forget();
    let state = make_state().await;
    state
        .settings
        .lock()
        .await
        .set_default_working_mode(WorkingMode::Grill)
        .await
        .unwrap();
    let omp = FakeOmp::new(true);
    let err = apply(&omp, &state, None, false, WorkingMode::Plan)
        .await
        .expect_err("omp refused the write");
    assert_eq!(err.code, "invalid-argument");
    assert_eq!(stored_mode(&state).await, WorkingMode::Grill);
}

#[tokio::test]
async fn switching_from_plan_to_grill_turns_omps_plan_start_off_again() {
    let _serial = SERIAL.lock().await;
    values::forget();
    let state = make_state().await;
    let omp = FakeOmp::new(false);

    apply(&omp, &state, None, false, WorkingMode::Plan)
        .await
        .unwrap();
    apply(&omp, &state, None, false, WorkingMode::Grill)
        .await
        .unwrap();

    assert_eq!(omp.written(), vec![plan_switch(true), plan_switch(false)]);
    assert_eq!(stored_mode(&state).await, WorkingMode::Grill);
}

#[tokio::test]
async fn serving_settings_carries_a_legacy_plan_start_over_once() {
    test_omp::set_legacy_plan(Some(true));
    let state = make_state().await;

    let served = crate::ipc::settings::settings_get(state.clone(), vec![])
        .await
        .unwrap();
    test_omp::set_legacy_plan(Some(false));
    let served_again = crate::ipc::settings::settings_get(state.clone(), vec![])
        .await
        .unwrap();
    test_omp::set_legacy_plan(None);

    assert_eq!(served["defaultWorkingMode"], json!("plan"));
    assert_eq!(served_again["defaultWorkingMode"], json!("plan"));
    assert_eq!(stored_mode(&state).await, WorkingMode::Plan);
}

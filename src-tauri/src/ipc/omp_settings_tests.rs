use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex as StdMutex};

use tokio::sync::Mutex as AsyncMutex;

use super::*;
use crate::events::EventSink;
use crate::ipc::Handler;
use crate::omp::config::refuse_real_omp::Forbid;
use crate::omp::config::{OmpConfigError, OmpConfigErrorCode};
use crate::omp::curated::SERIAL;
use crate::omp::token_guard::overlay::{path as overlay_path, write_legacy};
use crate::session::SessionManager;
use crate::store::registry::{RegistryStore, Repository};
use crate::store::settings::SettingsStore;

/// Fake `omp`: records argv, lists one plain and one token guard catalogue key, and can fail every
/// call of one subcommand with a chosen code.
struct FakeOmp {
    calls: StdMutex<Vec<Vec<String>>>,
    failing: Option<(&'static str, OmpConfigErrorCode)>,
}

impl FakeOmp {
    fn new() -> Self {
        Self {
            calls: StdMutex::new(Vec::new()),
            failing: None,
        }
    }

    fn failing(subcommand: &'static str, code: OmpConfigErrorCode) -> Self {
        Self {
            failing: Some((subcommand, code)),
            ..Self::new()
        }
    }

    fn sets(&self) -> Vec<Vec<String>> {
        let calls = self.calls.lock().unwrap();
        calls
            .iter()
            .filter(|c| c.get(1).is_some_and(|a| a == "set"))
            .cloned()
            .collect()
    }

    fn call_count(&self) -> usize {
        self.calls.lock().unwrap().len()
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
            self.calls.lock().unwrap().push(args.to_vec());
            if args[0] == "--version" {
                return Ok("19.1.1\n".to_string());
            }
            if let Some((subcommand, code)) = self.failing {
                if args[1] == subcommand {
                    return Err(OmpConfigError::new(code, "omp said no"));
                }
            }
            match args[1].as_str() {
                "list" => Ok(json!({
                    "lsp.enabled": { "value": true },
                    "prewalk.enabled": { "value": false },
                    "modelRoles": { "value": { "advisor": "github-copilot/gemini-4-argon:auto" } },
                })
                .to_string()),
                "get" => Ok(r#"{"value":{}}"#.to_string()),
                "set" => Ok("{}".to_string()),
                other => panic!("unexpected omp call: {other}"),
            }
        })
    }
}

/// A data dir whose token guard migration is already recorded, so a write never starts it.
fn scratch(name: &str) -> PathBuf {
    let dir = crate::test_scratch::path(format!("refract-ipc-os-{name}"));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("token-guard-migration.json"),
        r#"{"cacheRetentionApplied":true,"prewalkAutoApplied":true}"#,
    )
    .unwrap();
    dir
}

fn set_call(key: &str, json: &str) -> Vec<String> {
    ["config", "set", key, "--json", "--", json]
        .map(String::from)
        .to_vec()
}

fn overlay_text(dir: &Path) -> String {
    std::fs::read_to_string(overlay_path(dir)).unwrap()
}

#[tokio::test]
async fn a_plain_key_is_written_with_omp_config_set() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let dir = scratch("plain");
    let omp = FakeOmp::new();
    let warnings = apply(&omp, &dir, None, false, "lsp.enabled", Some(json!(false)))
        .await
        .unwrap();
    assert!(warnings.is_empty());
    assert_eq!(omp.sets(), vec![set_call("lsp.enabled", "false")]);
    let list = curated::cached_list().unwrap();
    assert_eq!(
        curated::snapshot(&list, Vec::new()).rows["lsp.enabled"].value,
        json!(false)
    );
}

#[tokio::test]
async fn a_guarded_key_refreshes_the_legacy_overlay_and_a_plain_key_does_not() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let dir = scratch("guarded");
    write_legacy(&dir, &values::defaults()).await.unwrap();
    let before = overlay_text(&dir);
    assert!(
        before.contains("prewalk:\n  auto: \"on\"\n  enabled: false"),
        "{before}"
    );
    let omp = FakeOmp::new();

    apply(&omp, &dir, None, true, "prewalk.enabled", Some(json!(true)))
        .await
        .unwrap();

    assert_eq!(omp.sets(), vec![set_call("prewalk.enabled", "true")]);
    let after = overlay_text(&dir);
    assert!(
        after.contains("prewalk:\n  auto: \"on\"\n  enabled: true"),
        "{after}"
    );
    assert!(
        !after.contains("prewalk:\n  auto: \"on\"\n  enabled: false"),
        "{after}"
    );
    let list = curated::cached_list().unwrap();
    assert_eq!(
        curated::snapshot(&list, Vec::new()).rows["prewalk.enabled"].value,
        json!(true)
    );

    apply(&omp, &dir, None, true, "lsp.enabled", Some(json!(false)))
        .await
        .unwrap();
    assert_eq!(overlay_text(&dir), after);
    values::forget();
}

#[tokio::test]
async fn a_plain_write_leaves_the_migration_marker_untouched() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let dir = scratch("marker");
    let marker = dir.join("token-guard-migration.json");
    let before = std::fs::read_to_string(&marker).unwrap();
    let omp = FakeOmp::new();
    apply(&omp, &dir, None, false, "lsp.enabled", Some(json!(false)))
        .await
        .unwrap();
    assert_eq!(std::fs::read_to_string(&marker).unwrap(), before);
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
}

#[tokio::test]
async fn a_reset_writes_the_default_back() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let dir = scratch("reset");
    let omp = FakeOmp::new();
    apply(&omp, &dir, None, false, "lsp.enabled", None)
        .await
        .unwrap();
    assert_eq!(omp.sets(), vec![set_call("lsp.enabled", "true")]);
}

#[tokio::test]
async fn a_guarded_reset_writes_the_guards_default_through_the_guard() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let dir = scratch("guarded-reset");
    let omp = FakeOmp::new();
    apply(&omp, &dir, None, false, "prewalk.enabled", None)
        .await
        .unwrap();
    assert_eq!(omp.sets(), vec![set_call("prewalk.enabled", "false")]);
    values::forget();
}

#[tokio::test]
async fn resetting_an_unknown_key_is_refused_before_any_omp_call() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let dir = scratch("reset-unknown");
    let omp = FakeOmp::new();
    let err = apply(&omp, &dir, None, false, "no.such.key", None)
        .await
        .unwrap_err();
    assert!(matches!(err, SettingsError::Invalid(_)), "{err:?}");
    assert!(err.to_string().contains("Not an editable setting"), "{err}");
    assert_eq!(omp.call_count(), 0);
}

#[tokio::test]
async fn a_credential_a_wrong_kind_and_an_unknown_key_never_reach_omp() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let dir = scratch("refused");
    let omp = FakeOmp::new();
    for (key, value) in [
        ("auth.token", json!("x")),
        ("providers.openai.apiKey", json!("x")),
        ("lsp.enabled", json!("yes")),
        ("compaction.thresholdPercent", json!(55)),
    ] {
        let result = apply(&omp, &dir, None, false, key, Some(value)).await;
        assert!(
            matches!(result, Err(SettingsError::Invalid(_))),
            "{key} was accepted or failed another way"
        );
    }
    assert!(omp.sets().is_empty());
}

#[tokio::test]
async fn a_failed_guarded_write_drops_the_remembered_list() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let dir = scratch("guarded-fails");
    let omp = FakeOmp::failing("set", OmpConfigErrorCode::OmpFailed);
    let err = apply(
        &omp,
        &dir,
        None,
        false,
        "prewalk.enabled",
        Some(json!(true)),
    )
    .await
    .unwrap_err();
    assert!(matches!(err, SettingsError::Guard(_)), "{err:?}");
    assert!(curated::cached_list().is_none());
    values::forget();
}

#[tokio::test]
async fn an_omp_failure_keeps_its_own_error_kind_and_only_a_bad_value_is_invalid_argument() {
    let _serial = SERIAL.lock().await;
    let dir = scratch("kinds");
    let code_of = |err: SettingsError| to_ipc_error(err).code;
    let write = |omp: FakeOmp, key: &'static str, value: Value| {
        let dir = dir.clone();
        async move {
            values::forget();
            curated::forget();
            apply(&omp, &dir, None, false, key, Some(value))
                .await
                .unwrap_err()
        }
    };

    let failed = write(
        FakeOmp::failing("set", OmpConfigErrorCode::OmpFailed),
        "lsp.enabled",
        json!(false),
    )
    .await;
    assert!(failed.to_string().contains("Could not save the setting"));
    assert_eq!(code_of(failed), "omp-probe-failed");

    let slow = write(
        FakeOmp::failing("set", OmpConfigErrorCode::Timeout),
        "lsp.enabled",
        json!(false),
    )
    .await;
    assert_eq!(code_of(slow), "timeout");

    let unreadable = write(
        FakeOmp::failing("list", OmpConfigErrorCode::OmpFailed),
        "lsp.enabled",
        json!(false),
    )
    .await;
    assert_eq!(code_of(unreadable), "omp-probe-failed");

    let guard = write(
        FakeOmp::failing("set", OmpConfigErrorCode::OmpFailed),
        "prewalk.enabled",
        json!(true),
    )
    .await;
    assert_eq!(code_of(guard), "omp-probe-failed");

    let bad = write(FakeOmp::new(), "lsp.enabled", json!("yes")).await;
    assert_eq!(code_of(bad), "invalid-argument");
    values::forget();
    curated::forget();
}

/// An `AppState` whose data dir holds the migration marker; its stores live apart. `repo` is
/// registered as Project `repo-1`.
async fn state_for(data_dir: &Path, stores_dir: &Path, repo: Option<&Path>) -> AppState {
    std::fs::create_dir_all(stores_dir).unwrap();
    let mut registry = RegistryStore::open(stores_dir)
        .await
        .expect("open registry");
    if let Some(path) = repo {
        registry
            .add_repository(Repository {
                id: "repo-1".to_string(),
                path: path.to_string_lossy().into_owned(),
                name: "repo".to_string(),
                default_branch: "main".to_string(),
                added_at: "2026-01-01T00:00:00.000Z".to_string(),
                color: None,
                mcp_policy: None,
                restricted_folders: Vec::new(),
                trusted: false,
            })
            .await
            .expect("add_repository");
    }
    let settings = SettingsStore::open(stores_dir)
        .await
        .expect("open settings");
    let registry = Arc::new(AsyncMutex::new(registry));
    let settings = Arc::new(AsyncMutex::new(settings));
    let app_handle: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: data_dir.to_path_buf(),
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle,
        session_manager,
    }
}

fn project_with_config(name: &str, yaml: &str) -> PathBuf {
    let repo = crate::test_scratch::path(format!("refract-ipc-os-{name}-repo"));
    std::fs::create_dir_all(repo.join(".omp")).unwrap();
    std::fs::write(repo.join(".omp").join("config.yml"), yaml).unwrap();
    repo
}

#[tokio::test]
async fn get_reports_the_open_projects_overrides_in_the_wire_shape() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let data = scratch("get");
    let repo = project_with_config("get", "lsp:\n  enabled: false\nunrelated: 1\n");
    let state = state_for(&data, &scratch("get-stores"), Some(&repo)).await;

    let reply = get(
        &state,
        &[json!({ "repositoryId": "repo-1" })],
        &FakeOmp::new(),
    )
    .await
    .unwrap();

    assert_eq!(
        reply,
        json!({
            "rows": {
                "lsp.enabled": { "value": true, "default": true, "guarded": false },
                "prewalk.enabled": { "value": false, "default": false, "guarded": true },
            },
            "projectOverrides": { "lsp.enabled": "false" },
            "warnings": [],
        })
    );
    curated::forget();
}

#[tokio::test]
async fn get_has_no_overrides_for_an_unknown_or_missing_repository_id() {
    let _serial = SERIAL.lock().await;
    values::forget();
    let repo = project_with_config("get-unknown", "lsp:\n  enabled: false\n");
    let state = state_for(
        &scratch("get-unknown"),
        &scratch("get-unknown-stores"),
        Some(&repo),
    )
    .await;
    for args in [
        vec![json!({ "repositoryId": "no-such-repo" })],
        vec![json!({})],
        Vec::new(),
    ] {
        curated::forget();
        let reply = get(&state, &args, &FakeOmp::new()).await.unwrap();
        assert_eq!(reply["projectOverrides"], json!({}), "{args:?}");
        assert_eq!(reply["rows"].as_object().unwrap().len(), 2);
    }
    curated::forget();
}

#[tokio::test]
async fn get_surfaces_an_omp_failure_under_its_own_error_kind() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let state = state_for(&scratch("get-fails"), &scratch("get-fails-stores"), None).await;
    let omp = FakeOmp::failing("list", OmpConfigErrorCode::Timeout);
    let err = get(&state, &[], &omp).await.unwrap_err();
    assert_eq!(err.code, "timeout");
}

#[tokio::test]
async fn set_writes_and_replies_with_the_refreshed_snapshot() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let repo = project_with_config("set", "lsp:\n  enabled: false\n");
    let state = state_for(&scratch("set"), &scratch("set-stores"), Some(&repo)).await;
    let omp = FakeOmp::new();
    let args = [json!({ "key": "lsp.enabled", "value": false, "repositoryId": "repo-1" })];

    let reply = write(&state, &args, "ompSettings.set", Some(json!(false)), &omp)
        .await
        .unwrap();

    assert_eq!(omp.sets(), vec![set_call("lsp.enabled", "false")]);
    assert_eq!(reply["rows"]["lsp.enabled"]["value"], json!(false));
    assert_eq!(reply["projectOverrides"]["lsp.enabled"], json!("false"));
    assert_eq!(reply["warnings"], json!([]));
    curated::forget();
}

#[tokio::test]
async fn set_and_reset_without_their_arguments_are_invalid_arguments() {
    let no_omp = Forbid::new();
    let state = state_for(&scratch("args"), &scratch("args-stores"), None).await;
    let cases: [(Handler, Vec<Value>); 5] = [
        (omp_settings_set, vec![json!({ "key": "lsp.enabled" })]),
        (omp_settings_set, vec![json!({ "value": true })]),
        (omp_settings_set, Vec::new()),
        (
            omp_settings_reset,
            vec![json!({ "repositoryId": "repo-1" })],
        ),
        (omp_settings_reset, Vec::new()),
    ];
    for (handler, args) in cases {
        let err = handler(state.clone(), args.clone()).await.unwrap_err();
        assert_eq!(err.code, "invalid-argument", "{args:?}");
    }
    assert_eq!(no_omp.refused(), 0, "an argument error must not start omp");
}

use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Mutex as StdMutex;

use super::*;
use crate::omp::config::OmpConfigError;
use crate::omp::curated::SERIAL;

/// Fake `omp`: records argv and lists one plain and one token guard catalogue key.
struct FakeOmp {
    calls: StdMutex<Vec<Vec<String>>>,
}

impl FakeOmp {
    fn new() -> Self {
        Self {
            calls: StdMutex::new(Vec::new()),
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

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("refract-ipc-os-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("token-guard-migration.json"),
        r#"{"cacheRetentionApplied":true}"#,
    )
    .unwrap();
    dir
}

fn set_call(key: &str, json: &str) -> Vec<String> {
    ["config", "set", key, "--json", "--", json]
        .map(String::from)
        .to_vec()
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
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_guarded_key_goes_through_the_token_guard_so_both_pages_agree() {
    let _serial = SERIAL.lock().await;
    values::forget();
    curated::forget();
    let dir = scratch("guarded");
    let omp = FakeOmp::new();
    apply(
        &omp,
        &dir,
        None,
        false,
        "prewalk.enabled",
        Some(json!(true)),
    )
    .await
    .unwrap();
    assert_eq!(omp.sets(), vec![set_call("prewalk.enabled", "true")]);
    let list = curated::cached_list().unwrap();
    assert_eq!(
        curated::snapshot(&list, Vec::new()).rows["prewalk.enabled"].value,
        json!(true)
    );
    values::forget();
    let _ = std::fs::remove_dir_all(&dir);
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
    let _ = std::fs::remove_dir_all(&dir);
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
        assert!(result.is_err(), "{key} was accepted");
    }
    assert!(omp.sets().is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

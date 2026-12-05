// Test suite for `ipc::model_roles`, kept in a sibling file to stay under the 600-line cap.
// Uses `FakeModelRolesExecutor`, so no real `omp` process runs.
use super::*;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex as TokioMutex;

#[test]
fn to_ipc_error_maps_timeout() {
    let err = to_ipc_error(&OmpConfigError::new(
        OmpConfigErrorCode::Timeout,
        "omp config timed out.",
    ));
    assert_eq!(err.code, "timeout");
    assert_eq!(err.message, "omp config timed out.");
}

#[test]
fn to_ipc_error_maps_invalid_value_to_invalid_argument() {
    let err = to_ipc_error(&OmpConfigError::new(
        OmpConfigErrorCode::InvalidValue,
        "Model selector cannot be blank.",
    ));
    assert_eq!(err.code, "invalid-argument");
}

#[test]
fn to_ipc_error_maps_every_other_code_to_omp_probe_failed() {
    for code in [
        OmpConfigErrorCode::OmpNotFound,
        OmpConfigErrorCode::OmpFailed,
        OmpConfigErrorCode::ParseFailed,
    ] {
        assert_eq!(
            to_ipc_error(&OmpConfigError::new(code, "some message")).code,
            "omp-probe-failed"
        );
    }
}

#[test]
fn raw_model_roles_record_empty_for_null() {
    assert_eq!(raw_model_roles_record(&Value::Null).unwrap(), Map::new());
}

#[test]
fn raw_model_roles_record_shallow_copies_and_rejects_non_objects() {
    let mut input = Map::new();
    input.insert(
        "task".into(),
        Value::String("anthropic/claude-sonnet-4-5".into()),
    );
    input.insert("weird".into(), serde_json::json!(["a", "b"]));
    assert_eq!(
        raw_model_roles_record(&Value::Object(input.clone())).unwrap(),
        input
    );
    assert_eq!(
        raw_model_roles_record(&serde_json::json!(["not", "a", "record"]))
            .unwrap_err()
            .code,
        OmpConfigErrorCode::ParseFailed
    );
    assert!(raw_model_roles_record(&serde_json::json!(42)).is_err());
    assert!(raw_model_roles_record(&Value::String("nope".into())).is_err());
}

#[test]
fn raw_model_roles_record_treats_proto_named_key_as_an_ordinary_key() {
    let value: Value = serde_json::from_str(r#"{"__proto__": {"task": "x"}}"#).unwrap();
    let raw = raw_model_roles_record(&value).unwrap();
    assert!(raw.contains_key("__proto__"));
    let merged = merge_model_role(&raw, "task", Some("anthropic/claude-sonnet-4-5")).unwrap();
    assert_eq!(
        merged.get("task").unwrap().as_str().unwrap(),
        "anthropic/claude-sonnet-4-5"
    );
}

#[test]
fn string_entries_only_keeps_non_blank_strings_only() {
    let mut record = Map::new();
    record.insert(
        "task".into(),
        Value::String("anthropic/claude-sonnet-4-5".into()),
    );
    record.insert("weird".into(), serde_json::json!(["a", "b"]));
    record.insert("smol".into(), Value::String("".into()));
    record.insert("slow".into(), Value::String("   ".into()));
    let result = string_entries_only(&record);
    assert_eq!(result.len(), 1);
    assert_eq!(result.get("task").unwrap(), "anthropic/claude-sonnet-4-5");
}

#[test]
fn merge_model_role_sets_overwrites_and_clears() {
    let mut current = Map::new();
    current.insert("task".into(), Value::String("old/value".into()));
    current.insert("smol".into(), Value::String("openai/gpt-4.1-mini".into()));

    let overwritten = merge_model_role(&current, "task", Some("new/value")).unwrap();
    assert_eq!(
        overwritten.get("task").unwrap().as_str().unwrap(),
        "new/value"
    );
    assert_eq!(
        overwritten.get("smol").unwrap().as_str().unwrap(),
        "openai/gpt-4.1-mini"
    );

    let cleared = merge_model_role(&current, "task", None).unwrap();
    assert!(!cleared.contains_key("task"));
    assert!(cleared.contains_key("smol"));

    assert!(
        merge_model_role(&current, "plan", None).is_none(),
        "clearing an absent role is a no-op"
    );

    let snapshot = current.clone();
    merge_model_role(&current, "smol", Some("new/value"));
    assert_eq!(current, snapshot, "merge never mutates its input");
}

#[test]
fn parse_catalog_response_accepts_both_shapes_and_drops_bad_rows() {
    let valid = serde_json::json!({ "provider": "anthropic", "id": "claude-sonnet-4-5", "selector": "anthropic/claude-sonnet-4-5", "name": "Claude Sonnet 4.5" });
    let expected = vec![ModelCatalogEntry {
        provider: "anthropic".into(),
        id: "claude-sonnet-4-5".into(),
        selector: "anthropic/claude-sonnet-4-5".into(),
        name: "Claude Sonnet 4.5".into(),
        // Issue #1069: neither field is present, so both parse to their defaults.
        reasoning: false,
        thinking: None,
        context_window: None,
        cost: None,
    }];
    assert_eq!(
        parse_catalog_response(&serde_json::json!([valid.clone()])).unwrap(),
        expected
    );
    assert_eq!(
        parse_catalog_response(&serde_json::json!({ "models": [valid.clone()] })).unwrap(),
        expected
    );
    assert_eq!(
        parse_catalog_response(&serde_json::json!({ "models": [] })).unwrap(),
        Vec::new()
    );

    let incomplete = serde_json::json!({ "provider": "anthropic", "id": "claude-sonnet-4-5", "name": "Claude Sonnet 4.5" });
    let wrong_types =
        serde_json::json!({ "provider": 1, "id": "x", "selector": "x/x", "name": "X" });
    let dropped = parse_catalog_response(
        &serde_json::json!({ "models": [incomplete, wrong_types, null, "nope", 42, valid] }),
    )
    .unwrap();
    assert_eq!(dropped.len(), 1);

    assert_eq!(
        parse_catalog_response(&serde_json::json!({ "roles": [] }))
            .unwrap_err()
            .code,
        OmpConfigErrorCode::ParseFailed
    );
    assert!(parse_catalog_response(&Value::Null).is_err());
    assert!(parse_catalog_response(&serde_json::json!("garbage")).is_err());
}

#[test]
fn parse_catalog_response_keeps_only_the_seven_needed_fields() {
    let rich = serde_json::json!({
        "provider": "github-copilot", "kind": "chat", "id": "claude-fable-5",
        "selector": "github-copilot/claude-fable-5", "name": "Claude Fable 5",
        "contextWindow": 1_000_000, "reasoning": true, "thinking": ["low", "high"],
    });
    let result = parse_catalog_response(&serde_json::json!({ "models": [rich] })).unwrap();
    assert_eq!(
        result,
        vec![ModelCatalogEntry {
            provider: "github-copilot".into(),
            id: "claude-fable-5".into(),
            selector: "github-copilot/claude-fable-5".into(),
            name: "Claude Fable 5".into(),
            reasoning: true,
            thinking: Some(vec!["low".into(), "high".into()]),
            context_window: Some(1_000_000),
            cost: None,
        }]
    );
}

#[test]
fn parse_catalog_response_carries_cost() {
    let row = |extra: Value| {
        let mut base = serde_json::json!({ "provider": "github-copilot", "id": "m", "selector": "github-copilot/m", "name": "M" });
        base.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        base
    };
    let priced = row(serde_json::json!({
        "cost": { "input": 0.1, "output": 0.5, "cacheRead": 0.01, "cacheWrite": 0.125 },
    }));
    // A cost block missing a price or holding a non-number is not a price at all; a negative one is rejected too.
    let half = row(serde_json::json!({ "cost": { "input": 1.0 } }));
    let text = row(serde_json::json!({ "cost": { "input": "1", "output": "5" } }));
    let negative = row(serde_json::json!({ "cost": { "input": -1.0, "output": 5.0 } }));
    let zero = row(serde_json::json!({ "cost": { "input": 0, "output": 0 } }));
    let parsed = parse_catalog_response(
        &serde_json::json!({ "models": [priced, half, text, negative, zero] }),
    )
    .unwrap();
    assert_eq!(
        parsed[0].cost,
        Some(ModelCost {
            input: 0.1,
            output: 0.5
        })
    );
    for entry in &parsed[1..4] {
        assert_eq!(entry.cost, None);
    }
    // Zero is kept as reported; the renderer treats it as "no price" and falls back.
    assert_eq!(
        parsed[4].cost,
        Some(ModelCost {
            input: 0.0,
            output: 0.0
        })
    );
}

#[test]
fn catalog_entry_serialises_cost_for_the_renderer() {
    let entry = parse_catalog_response(&serde_json::json!([{
        "provider": "p", "id": "i", "selector": "p/i", "name": "N",
        "cost": { "input": 2, "output": 10 },
    }]))
    .unwrap();
    let json = serde_json::to_value(&entry[0]).unwrap();
    assert_eq!(
        json["cost"],
        serde_json::json!({ "input": 2.0, "output": 10.0 })
    );
}

#[test]
fn assert_valid_selector_accepts_ordinary_and_thinking_suffixed_selectors() {
    assert!(assert_valid_selector("anthropic/claude-sonnet-4-5").is_ok());
    assert!(assert_valid_selector("anthropic/claude-sonnet-4-5:high").is_ok());
    assert!(assert_valid_selector(&"a".repeat(512)).is_ok());
}

#[test]
fn assert_valid_selector_rejects_blank_oversized_and_formatting_characters() {
    assert_eq!(
        assert_valid_selector("").unwrap_err().code,
        OmpConfigErrorCode::InvalidValue
    );
    assert_eq!(
        assert_valid_selector("   ").unwrap_err().code,
        OmpConfigErrorCode::InvalidValue
    );
    assert_eq!(
        assert_valid_selector(&"a".repeat(513)).unwrap_err().code,
        OmpConfigErrorCode::InvalidValue
    );
    for selector in [
        "abc\u{0000}def",
        "abc\ndef",
        "abc\u{007f}def",
        "abc\u{0085}def",
        "abc\u{200b}def",
        "abc\u{202e}def",
        "abc\u{feff}def",
    ] {
        assert!(
            assert_valid_selector(selector).is_err(),
            "expected {selector:?} to be rejected"
        );
    }
}

// ---------------------------------------------------------------------------
// Fake `OmpExecutor` simulating `omp config get/set modelRoles` in memory.
struct FakeModelRolesExecutor {
    state: TokioMutex<Map<String, Value>>,
    calls: TokioMutex<Vec<(Vec<String>, Vec<String>)>>,
    set_delay_ms: u64,
    overridden_by: Option<String>,
}

impl FakeModelRolesExecutor {
    fn new(set_delay_ms: u64, overridden_by: Option<&str>) -> Self {
        Self {
            state: TokioMutex::new(Map::new()),
            calls: TokioMutex::new(Vec::new()),
            set_delay_ms,
            overridden_by: overridden_by.map(str::to_string),
        }
    }
}

impl OmpExecutor for FakeModelRolesExecutor {
    fn call<'a>(
        &'a self,
        args: &'a [String],
        _failure_message: &'a str,
        strip_env_vars: &'a [&'a str],
    ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
        Box::pin(async move {
            self.calls.lock().await.push((
                args.to_vec(),
                strip_env_vars.iter().map(|s| s.to_string()).collect(),
            ));
            if args.get(1).map(String::as_str) == Some("set") {
                if self.set_delay_ms > 0 {
                    tokio::time::sleep(Duration::from_millis(self.set_delay_ms)).await;
                }
                let value_json = args.last().expect("set call always carries a value");
                let value: Value = serde_json::from_str(value_json)
                    .expect("fake only ever receives JSON its own caller built");
                *self.state.lock().await = value.as_object().cloned().unwrap_or_default();
                let mut response = serde_json::json!({ "key": args[2], "value": value });
                if let Some(overridden_by) = &self.overridden_by {
                    response["overriddenBy"] = Value::String(overridden_by.clone());
                }
                return Ok(response.to_string());
            }
            let state = self.state.lock().await;
            Ok(serde_json::json!({ "key": args.get(2).cloned().unwrap_or_default(), "value": Value::Object(state.clone()), "type": "record", "description": "" }).to_string())
        })
    }
}

/// Two concurrent role writes: the second read must see the first write (locked read-merge-write).
#[tokio::test]
async fn set_model_role_with_serialises_two_concurrent_calls_and_merges_both_writes() {
    let fake = Arc::new(FakeModelRolesExecutor::new(30, None));

    let fake_a = fake.clone();
    let task_a = tokio::spawn(async move {
        set_model_role_with(fake_a.as_ref(), "task", Some("anthropic/claude-sonnet-4-5")).await
    });
    let fake_b = fake.clone();
    let task_b = tokio::spawn(async move {
        set_model_role_with(fake_b.as_ref(), "smol", Some("openai/gpt-4.1-mini")).await
    });

    let (result_a, result_b) = tokio::join!(task_a, task_b);
    let result_a = result_a.unwrap().unwrap();
    let result_b = result_b.unwrap().unwrap();

    // Both roles must be present in the later write's result.
    let final_roles = if result_a.roles.len() >= result_b.roles.len() {
        result_a.roles
    } else {
        result_b.roles
    };
    assert_eq!(
        final_roles.get("task"),
        Some(&"anthropic/claude-sonnet-4-5".to_string())
    );
    assert_eq!(
        final_roles.get("smol"),
        Some(&"openai/gpt-4.1-mini".to_string())
    );

    let calls = fake.calls.lock().await;
    assert_eq!(calls.len(), 6, "each set_model_role call makes exactly 3 omp calls (stripped-get, stripped-set, full re-read)");
    // Calls 0-2 and 3-5 each belong to one task; interleaving would break this layout.
    assert_eq!(calls[0].0[1], "get");
    assert_eq!(
        calls[1].0[1], "set",
        "no interleaving: the second call in each group of three must be that SAME task's own set"
    );
    assert_eq!(calls[2].0[1], "get");
    assert_eq!(calls[3].0[1], "get");
    assert_eq!(calls[4].0[1], "set");
    assert_eq!(calls[5].0[1], "get");
    // The second SET carries both roles, proving its merge read saw the first write.
    let second_set_value = calls[4].0.last().unwrap();
    assert!(second_set_value.contains("anthropic/claude-sonnet-4-5"));
    assert!(second_set_value.contains("openai/gpt-4.1-mini"));
    // The merge-read and set strip the role-override env vars; the re-read keeps the full env.
    assert_eq!(calls[0].1, ROLE_OVERRIDE_ENV_VARS.to_vec());
    assert_eq!(calls[1].1, ROLE_OVERRIDE_ENV_VARS.to_vec());
    assert!(calls[2].1.is_empty());
}

#[tokio::test]
async fn set_model_role_with_rejects_an_unknown_role_before_ever_calling_omp() {
    let fake = FakeModelRolesExecutor::new(0, None);
    let err = set_model_role_with(&fake, "not-a-real-role", Some("x/y"))
        .await
        .unwrap_err();
    assert_eq!(err.code, OmpConfigErrorCode::InvalidValue);
    assert!(fake.calls.lock().await.is_empty());
}

#[tokio::test]
async fn the_director_manager_and_staff_roles_are_written_like_any_other() {
    for role in ["director", "manager", "staff"] {
        let fake = FakeModelRolesExecutor::new(0, None);
        let result = set_model_role_with(&fake, role, Some("anthropic/claude-sonnet-4-5"))
            .await
            .unwrap();
        assert_eq!(
            result.roles.get(role),
            Some(&"anthropic/claude-sonnet-4-5".to_string()),
            "{role}"
        );
    }
}

#[test]
fn staff_follows_task_unless_it_has_its_own_model() {
    let roles = |pairs: &[(&str, &str)]| -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(role, model)| (role.to_string(), model.to_string()))
            .collect()
    };
    type Pairs<'a> = &'a [(&'a str, &'a str)];
    let cases: [(Pairs, Option<&str>); 6] = [
        (&[("staff", "a/s"), ("task", "a/t")], Some("a/s")),
        (&[("task", "a/t")], Some("a/t")),
        (&[("staff", "  "), ("task", "a/t")], Some("a/t")),
        (&[("staff", "a/s")], Some("a/s")),
        (&[("default", "a/d")], None),
        (&[], None),
    ];
    for (pairs, want) in cases {
        assert_eq!(staff_model(&roles(pairs)), want, "{pairs:?}");
    }
}

#[tokio::test]
async fn list_catalog_models_with_rejects_an_unknown_kind_before_ever_calling_omp() {
    let fake = FakeModelRolesExecutor::new(0, None);
    let err = list_catalog_models_with(&fake, "not-a-real-kind")
        .await
        .unwrap_err();
    assert_eq!(err.code, OmpConfigErrorCode::InvalidValue);
    assert!(fake.calls.lock().await.is_empty());
}

#[tokio::test]
async fn set_model_role_with_passes_overridden_by_through() {
    let fake = FakeModelRolesExecutor::new(0, Some("project"));
    let result = set_model_role_with(&fake, "task", Some("anthropic/claude-sonnet-4-5"))
        .await
        .unwrap();
    assert_eq!(result.overridden_by, Some("project".to_string()));
}

#[tokio::test]
async fn set_model_role_with_carries_a_thinking_suffix_through_merge_and_write() {
    let fake = FakeModelRolesExecutor::new(0, None);
    let result = set_model_role_with(&fake, "task", Some("anthropic/claude-sonnet-4-5:high"))
        .await
        .unwrap();
    assert_eq!(
        result.roles.get("task"),
        Some(&"anthropic/claude-sonnet-4-5:high".to_string())
    );
}

#[tokio::test]
async fn set_model_role_with_clearing_an_already_unset_role_skips_the_set_call() {
    let fake = FakeModelRolesExecutor::new(0, None);
    let result = set_model_role_with(&fake, "task", None).await.unwrap();
    assert!(result.roles.is_empty());
    // Only the stripped-env merge-read runs when nothing changed.
    assert_eq!(fake.calls.lock().await.len(), 1);
}

/// Answers each `get` with the next record in `reads` (the last one repeats), counting the calls.
struct ScriptedReads {
    reads: Vec<Value>,
    served: std::sync::atomic::AtomicUsize,
}

impl OmpExecutor for ScriptedReads {
    fn call<'a>(
        &'a self,
        _args: &'a [String],
        _failure_message: &'a str,
        _strip_env_vars: &'a [&'a str],
    ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
        let n = self
            .served
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let value = self.reads[n.min(self.reads.len() - 1)].clone();
        Box::pin(async move {
            Ok(serde_json::json!({ "key": "modelRoles", "value": value, "type": "record", "description": "" })
                .to_string())
        })
    }
}

fn scripted(reads: Vec<Value>) -> ScriptedReads {
    ScriptedReads {
        reads,
        served: std::sync::atomic::AtomicUsize::new(0),
    }
}

#[tokio::test]
async fn the_reliable_read_retries_once_on_an_empty_record_and_recovers() {
    let exec = scripted(vec![
        serde_json::json!({}),
        serde_json::json!({ "tiny": "a/small" }),
    ]);
    let roles = get_model_roles_reliable_with(&exec).await.unwrap();
    assert_eq!(roles.get("tiny"), Some(&"a/small".to_string()));
    assert_eq!(exec.served.load(std::sync::atomic::Ordering::SeqCst), 2);
}

#[tokio::test]
async fn the_reliable_read_returns_empty_when_the_retry_is_empty_too_and_never_retries_twice() {
    let exec = scripted(vec![serde_json::json!({})]);
    let roles = get_model_roles_reliable_with(&exec).await.unwrap();
    assert!(roles.is_empty());
    assert_eq!(exec.served.load(std::sync::atomic::Ordering::SeqCst), 2);
}

#[tokio::test]
async fn the_reliable_read_makes_one_call_when_the_first_record_has_roles() {
    let exec = scripted(vec![serde_json::json!({ "tiny": "a/small" })]);
    get_model_roles_reliable_with(&exec).await.unwrap();
    assert_eq!(exec.served.load(std::sync::atomic::Ordering::SeqCst), 1);
}

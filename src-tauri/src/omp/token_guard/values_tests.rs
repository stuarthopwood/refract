use std::future::Future;
use std::pin::Pin;

use super::*;
use crate::omp::config::OmpConfigErrorCode;
use crate::omp::curated::SERIAL;

#[test]
fn every_key_has_a_valid_default() {
    for (key, _) in KEYS {
        let value = default_for(key).expect("default");
        // An unset default (the cost caps) is not a value omp holds, so it has nothing to validate.
        if value.is_null() {
            continue;
        }
        assert!(validate(key, &value).is_ok(), "{key}");
    }
}

#[test]
fn a_cost_cap_is_a_positive_usd_amount_that_is_unset_by_default() {
    for key in ["session.maxCost", "session.warnCost"] {
        assert_eq!(default_for(key), Some(Value::Null), "{key}");
        assert!(!defaults().contains_key(key), "{key}");
        for ok in [
            json!(0.01),
            json!(5),
            json!(12.5),
            json!(0.07),
            json!(1_000_000),
        ] {
            assert!(validate(key, &ok).is_ok(), "{key} {ok}");
        }
        for bad in [
            json!(0),
            json!(0.001),
            json!(1.234),
            json!(-1),
            json!(1_000_001),
            json!("5"),
            json!(null),
            json!(true),
        ] {
            assert!(validate(key, &bad).is_err(), "{key} {bad}");
        }
    }
}

#[test]
fn a_listed_cost_cap_is_read_and_an_unset_or_invalid_one_is_absent() {
    let list = json!({
        "session.maxCost": { "value": 7.5 },
        "session.warnCost": { "value": -3 }
    });
    let values = effective_from_list(&list);
    assert_eq!(values["session.maxCost"], json!(7.5));
    assert!(!values.contains_key("session.warnCost"));
    assert!(!effective_from_list(&json!({})).contains_key("session.maxCost"));
}

#[test]
fn list_result_falls_back_per_key_and_reads_the_advisor() {
    let list = json!({
        "task.maxConcurrency": { "value": "many" },
        "task.softRequestBudget": { "value": 40 },
        "compaction.thresholdPercent": { "value": -1 },
        "modelRoles": { "value": { "advisor": "p/m:auto" } }
    });
    let values = effective_from_list(&list);
    assert_eq!(values["task.maxConcurrency"], json!(6));
    assert_eq!(values["task.softRequestBudget"], json!(40));
    assert_eq!(values["compaction.thresholdPercent"], json!(70));
    assert_eq!(values["modelRoles.advisor"], json!("p/m:auto"));
}

#[test]
fn one_list_gives_the_values_and_the_default_model() {
    let list = json!({
        "task.maxConcurrency": { "value": 3 },
        "modelRoles": { "value": { "default": "p/m:high", "advisor": "p/a:auto" } }
    });
    let global = Global::from_list(&list);
    assert_eq!(global.default_model.as_deref(), Some("p/m:high"));
    assert_eq!(global.values["task.maxConcurrency"], json!(3));
    assert_eq!(global.values["modelRoles.advisor"], json!("p/a:auto"));
    assert_eq!(raw_value(&list, "compaction.thresholdPercent"), None);
}

#[test]
fn rejects_unknown_and_negative() {
    assert!(validate("nope", &json!(1)).is_err());
    assert!(validate("task.maxConcurrency", &json!(-1)).is_err());
}

#[test]
fn rejects_out_of_bounds_values() {
    assert!(validate("task.maxConcurrency", &json!(65)).is_err());
    assert!(validate("task.softRequestBudget", &json!(10_001)).is_err());
    assert!(validate("compaction.thresholdPercent", &json!(0)).is_err());
    assert!(validate("compaction.thresholdPercent", &json!(100)).is_err());
    assert!(validate("compaction.thresholdPercent", &json!(99)).is_ok());
    assert!(validate("compaction.modelThresholds", &json!({ "a/b": "70%" })).is_ok());
    assert!(validate("compaction.modelThresholds", &json!({ "a/b": "100%" })).is_err());
    assert!(validate("compaction.modelThresholds", &json!({ "a/b": "0%" })).is_err());
    assert!(validate("compaction.modelThresholds", &json!({ "a/b": 70 })).is_ok());
    // Unknown key: rejected as unknown, not by a range check.
    assert!(validate("compaction.thresholdTokens", &json!(200_000)).is_err());
    assert!(validate("compaction.modelThresholds", &json!({ "a/b": "05%" })).is_err());
    assert!(validate("compaction.methodOrder", &json!(["shake", "rm"])).is_err());
    assert!(validate("advisor.reviewMode", &json!("whatever")).is_err());
    assert!(validate("advisor.reviewMode", &json!("turn")).is_ok());
    assert!(validate("modelRoles.advisor", &json!("x".repeat(201))).is_err());
}

#[test]
fn model_thresholds_accept_tokens_fixed_and_percent() {
    for ok in [json!(120_000), json!("f200000"), json!("80%")] {
        assert!(
            validate("compaction.modelThresholds", &json!({ "a/b": ok })).is_ok(),
            "{ok}"
        );
    }
    for bad in [
        json!(0),
        json!(-5),
        json!("f"),
        json!("f0"),
        json!("200000"),
        json!("x%"),
    ] {
        assert!(
            validate("compaction.modelThresholds", &json!({ "a/b": bad })).is_err(),
            "{bad}"
        );
    }
}
#[test]
fn cache_warming_accepts_known_modes_only() {
    for ok in ["idle", "off", "streaming"] {
        assert!(
            validate("providers.cacheWarming", &json!(ok)).is_ok(),
            "{ok}"
        );
    }
    assert!(validate("providers.cacheWarming", &json!("always")).is_err());
    assert!(validate("providers.cacheWarming", &json!("")).is_err());
}

#[test]
fn cache_retention_accepts_known_modes_only() {
    for ok in ["auto", "short", "long", "none"] {
        assert!(
            validate("providers.cacheRetention", &json!(ok)).is_ok(),
            "{ok}"
        );
    }
    assert!(validate("providers.cacheRetention", &json!("1h")).is_err());
    assert!(validate("providers.cacheRetention", &json!("")).is_err());
}

#[test]
fn prewalk_auto_accepts_omps_four_modes_and_defaults_to_on() {
    for ok in ["off", "suggest", "on", "escalate"] {
        assert!(validate("prewalk.auto", &json!(ok)).is_ok(), "{ok}");
    }
    for bad in [json!("maybe"), json!(""), json!(true), json!(1)] {
        assert!(validate("prewalk.auto", &bad).is_err(), "{bad}");
    }
    assert_eq!(default_for("prewalk.auto"), Some(json!("on")));
    assert_eq!(defaults()["prewalk.auto"], json!("on"));
    let list = json!({ "prewalk.auto": { "value": "suggest" } });
    assert_eq!(effective_from_list(&list)["prewalk.auto"], json!("suggest"));
}

#[test]
fn cache_bridge_keys_default_to_omps_and_bound_their_values() {
    let defaults = defaults();
    assert_eq!(defaults["providers.cacheWarmingStrategy"], json!("auto"));
    assert_eq!(defaults["providers.cacheWarmingCompactPercent"], json!(60));
    assert_eq!(
        defaults["providers.cacheWarmingCompactTokens"],
        json!(150000)
    );
    for ok in ["auto", "keepalive", "compact"] {
        assert!(
            validate("providers.cacheWarmingStrategy", &json!(ok)).is_ok(),
            "{ok}"
        );
    }
    assert!(validate("providers.cacheWarmingStrategy", &json!("idle")).is_err());
    assert!(validate("providers.cacheWarmingCompactPercent", &json!(0)).is_err());
    assert!(validate("providers.cacheWarmingCompactPercent", &json!(100)).is_err());
    assert!(validate("providers.cacheWarmingCompactPercent", &json!(40)).is_ok());
    assert!(validate("providers.cacheWarmingCompactTokens", &json!(999)).is_err());
    assert!(validate("providers.cacheWarmingCompactTokens", &json!(50_000)).is_ok());
    assert!(validate("providers.cacheWarmingCompactTokens", &json!(2_000_001)).is_err());
}

#[test]
fn a_bad_bridge_value_falls_back() {
    let list = json!({
        "providers.cacheWarmingStrategy": { "value": "sometimes" },
        "providers.cacheWarmingCompactPercent": { "value": 80 }
    });
    let values = effective_from_list(&list);
    assert_eq!(values["providers.cacheWarmingStrategy"], json!("auto"));
    assert_eq!(values["providers.cacheWarmingCompactPercent"], json!(80));
}

#[test]
fn cache_retention_defaults_to_long_and_a_bad_listed_value_falls_back() {
    assert_eq!(defaults()["providers.cacheRetention"], json!("long"));
    let short = json!({ "providers.cacheRetention": { "value": "short" } });
    assert_eq!(
        effective_from_list(&short)["providers.cacheRetention"],
        json!("short")
    );
    let bad = json!({ "providers.cacheRetention": { "value": "forever" } });
    assert_eq!(
        effective_from_list(&bad)["providers.cacheRetention"],
        json!("long")
    );
}

#[test]
fn the_rare_tools_key_follows_the_installed_omp_version() {
    for (version, key) in [
        (Some((18, 6, 3)), "tools.xdev"),
        (Some((18, 22, 2)), "tools.xdev"),
        (Some((19, 0, 0)), "tools.commands"),
        (Some((19, 1, 1)), "tools.commands"),
        (None, "tools.commands"),
    ] {
        assert_eq!(rare_tools_omp_key(version), key, "{version:?}");
    }
}

#[test]
fn the_rare_tools_value_is_read_under_whichever_key_omp_lists() {
    let v18 = json!({ "tools.xdev": { "value": false } });
    let v19 = json!({ "tools.commands": { "value": false } });
    assert_eq!(effective_from_list(&v18)["tools.commands"], json!(false));
    assert_eq!(effective_from_list(&v19)["tools.commands"], json!(false));
    assert_eq!(
        effective_from_list(&json!({}))["tools.commands"],
        json!(true)
    );
}

#[test]
fn no_advisor_key_has_a_refract_default() {
    for key in ["modelRoles.advisor", "advisor.reviewMode"] {
        assert_eq!(default_for(key), Some(Value::Null), "{key}");
        assert!(!defaults().contains_key(key), "{key}");
    }
    let none = effective_from_list(&json!({}));
    assert!(!none.contains_key("modelRoles.advisor"));
    assert!(!none.contains_key("advisor.reviewMode"));
}

/// Serves `modelRoles` from `roles` and `config list` from `list`, records every call's argv, and
/// fails the `config set` of `fail_set` when given.
struct RoleOmp {
    roles: Value,
    list: Value,
    fail_set: Option<&'static str>,
    calls: std::sync::Mutex<Vec<Vec<String>>>,
}

impl RoleOmp {
    fn new(roles: Value) -> Self {
        Self {
            roles,
            list: json!({}),
            fail_set: None,
            calls: std::sync::Mutex::new(Vec::new()),
        }
    }

    fn with_list(list: Value) -> Self {
        Self {
            list,
            ..Self::new(json!({}))
        }
    }

    fn failing_set(key: &'static str) -> Self {
        Self {
            fail_set: Some(key),
            ..Self::new(json!({}))
        }
    }

    /// How many `config list` reads happened.
    fn lists(&self) -> usize {
        let calls = self.calls.lock().unwrap();
        calls.iter().filter(|c| c[1] == "list").count()
    }

    /// The `config set` calls as `(key, parsed json)`.
    fn sets(&self) -> Vec<(String, Value)> {
        let calls = self.calls.lock().unwrap();
        calls
            .iter()
            .filter(|c| c[1] == "set")
            .map(|c| (c[2].clone(), serde_json::from_str(&c[5]).unwrap()))
            .collect()
    }

    fn resets(&self) -> Vec<String> {
        let calls = self.calls.lock().unwrap();
        calls
            .iter()
            .filter(|c| c[1] == "reset")
            .map(|c| c[2].clone())
            .collect()
    }
}

impl OmpExecutor for RoleOmp {
    fn call<'a>(
        &'a self,
        args: &'a [String],
        _failure_message: &'a str,
        _strip_env_vars: &'a [&'a str],
    ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
        Box::pin(async move {
            self.calls.lock().unwrap().push(args.to_vec());
            if args[1] == "set" && Some(args[2].as_str()) == self.fail_set {
                return Err(OmpConfigError::new(OmpConfigErrorCode::OmpFailed, "boom"));
            }
            match args[1].as_str() {
                "get" => Ok(json!({ "value": self.roles }).to_string()),
                "list" => Ok(self.list.to_string()),
                _ => Ok("{}".to_string()),
            }
        })
    }
}

fn config_file(name: &str, text: Option<&str>) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("refract-values-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("config.yml");
    if let Some(text) = text {
        std::fs::write(&file, text).unwrap();
    }
    file
}

#[tokio::test]
async fn choosing_an_advisor_with_no_stored_review_mode_turns_review_on() {
    let _serial = SERIAL.lock().await;
    for (name, text) in [
        ("absent", None),
        ("other-keys", Some("advisor:\n  enabled: true\n")),
    ] {
        let file = config_file(&format!("advisor-new-{name}"), text);
        forget();
        remember(&Global {
            values: defaults(),
            default_model: None,
        });
        let omp = RoleOmp::new(json!({ "default": "p/m:high" }));
        let global = set(&omp, "modelRoles.advisor", json!("p/a:auto"), Some(&file))
            .await
            .unwrap();
        assert_eq!(
            omp.sets(),
            vec![
                (
                    "modelRoles".to_string(),
                    json!({ "advisor": "p/a:auto", "default": "p/m:high" })
                ),
                ("advisor.reviewMode".to_string(), json!("agent-end")),
            ],
            "{name}"
        );
        assert_eq!(global.values["advisor.reviewMode"], json!("agent-end"));
        assert_eq!(global.values["modelRoles.advisor"], json!("p/a:auto"));
        assert_eq!(
            omp.lists(),
            0,
            "{name}: the snapshot is patched, not re-read"
        );
        let _ = std::fs::remove_dir_all(file.parent().unwrap());
    }
    forget();
}

#[tokio::test]
async fn choosing_an_advisor_keeps_a_stored_review_mode() {
    let _serial = SERIAL.lock().await;
    let file = config_file(
        "advisor-turn",
        Some("advisor:\n  enabled: true\n  reviewMode: turn\n"),
    );
    forget();
    remember(&Global {
        values: defaults(),
        default_model: None,
    });
    let omp = RoleOmp::new(json!({}));
    let global = set(&omp, "modelRoles.advisor", json!("p/a:auto"), Some(&file))
        .await
        .unwrap();
    let keys: Vec<String> = omp.sets().into_iter().map(|(k, _)| k).collect();
    assert_eq!(keys, vec!["modelRoles".to_string()]);
    assert!(!global.values.contains_key("advisor.reviewMode"));
    forget();
    let _ = std::fs::remove_dir_all(file.parent().unwrap());
}

#[tokio::test]
async fn the_raw_key_write_never_adds_a_review_mode() {
    let file = config_file("advisor-raw", None);
    let omp = RoleOmp::new(json!({}));
    write_key(&omp, "modelRoles.advisor", &json!("p/a:auto"), Some(&file))
        .await
        .unwrap();
    let keys: Vec<String> = omp.sets().into_iter().map(|(k, _)| k).collect();
    assert_eq!(keys, vec!["modelRoles".to_string()]);
    let _ = std::fs::remove_dir_all(file.parent().unwrap());
}

#[tokio::test]
async fn omps_built_in_review_mode_is_absent_unless_the_config_file_stores_one() {
    let _serial = SERIAL.lock().await;
    let list = json!({
        "advisor.reviewMode": { "value": "turn" },
        "task.maxConcurrency": { "value": 3 }
    });
    for (name, text, stored) in [
        ("none", None, false),
        ("other", Some("advisor:\n  enabled: true\n"), false),
        ("stored", Some("advisor:\n  reviewMode: turn\n"), true),
    ] {
        let file = config_file(&format!("list-{name}"), text);
        let omp = RoleOmp::with_list(list.clone());
        let global = load_global_with(&omp, Some(&file)).await.unwrap();
        let expected = stored.then(|| json!("turn"));
        assert_eq!(
            global.values.get("advisor.reviewMode"),
            expected.as_ref(),
            "{name}"
        );
        assert_eq!(global.values["task.maxConcurrency"], json!(3), "{name}");
        let _ = std::fs::remove_dir_all(file.parent().unwrap());
    }
    forget();
}

/// The `config set` keys one advisor choice issues, against a fresh snapshot.
async fn keys_set_by_choosing_an_advisor(config: Option<&std::path::Path>) -> Vec<String> {
    forget();
    remember(&Global {
        values: defaults(),
        default_model: None,
    });
    let omp = RoleOmp::new(json!({}));
    set(&omp, "modelRoles.advisor", json!("p/a:auto"), config)
        .await
        .unwrap();
    forget();
    omp.sets().into_iter().map(|(k, _)| k).collect()
}

#[tokio::test]
async fn a_review_mode_that_cannot_be_read_counts_as_stored() {
    let _serial = SERIAL.lock().await;
    let list = json!({
        "advisor.reviewMode": { "value": "turn" },
        "task.maxConcurrency": { "value": 3 }
    });
    let odd = [
        "advisor:\n  reviewMode: [a]\n",
        "advisor: {reviewMode: turn}\n",
        "advisor:\n  reviewMode: 5\n",
    ];
    for (i, text) in odd.iter().enumerate() {
        let file = config_file(&format!("odd-{i}"), Some(text));
        forget();
        let global = load_global_with(&RoleOmp::with_list(list.clone()), Some(&file))
            .await
            .unwrap();
        assert_eq!(global.values["advisor.reviewMode"], json!("turn"), "{text}");
        assert_eq!(global.values["task.maxConcurrency"], json!(3), "{text}");
        let keys = keys_set_by_choosing_an_advisor(Some(&file)).await;
        assert_eq!(keys, vec!["modelRoles".to_string()], "{text}");
        let _ = std::fs::remove_dir_all(file.parent().unwrap());
    }
    // A config path that is a directory cannot be read, and no path at all says nothing either.
    let file = config_file("unreadable", None);
    for config in [Some(file.parent().unwrap()), None] {
        forget();
        let global = load_global_with(&RoleOmp::with_list(list.clone()), config)
            .await
            .unwrap();
        assert_eq!(global.values["advisor.reviewMode"], json!("turn"));
        let keys = keys_set_by_choosing_an_advisor(config).await;
        assert_eq!(keys, vec!["modelRoles".to_string()]);
    }
    let _ = std::fs::remove_dir_all(file.parent().unwrap());
    forget();
}

#[tokio::test]
async fn a_failed_review_mode_write_reports_the_error_and_forgets_the_snapshot() {
    let _serial = SERIAL.lock().await;
    let file = config_file("review-write-fails", None);
    remember(&Global {
        values: defaults(),
        default_model: None,
    });
    let omp = RoleOmp::failing_set("advisor.reviewMode");
    let err = set(&omp, "modelRoles.advisor", json!("p/a:auto"), Some(&file))
        .await
        .err()
        .expect("the review mode write fails");
    assert!(err.contains("boom"), "{err}");
    assert!(cached().is_none());
    let _ = std::fs::remove_dir_all(file.parent().unwrap());
}

#[tokio::test]
async fn resetting_the_advisor_clears_the_role_and_never_issues_a_config_reset() {
    let _serial = SERIAL.lock().await;
    let mut values = defaults();
    values.insert("modelRoles.advisor".to_string(), json!("p/a:auto"));
    forget();
    remember(&Global {
        values,
        default_model: None,
    });
    let omp = RoleOmp::new(json!({ "advisor": "p/a:auto", "default": "p/m:high" }));
    let global = reset(&omp, "modelRoles.advisor", None).await.unwrap();
    assert_eq!(
        omp.sets(),
        vec![("modelRoles".to_string(), json!({ "default": "p/m:high" }))]
    );
    assert!(omp.resets().is_empty());
    assert!(!global.values.contains_key("modelRoles.advisor"));
    forget();
}

#[tokio::test]
async fn resetting_the_advisor_clears_the_role_and_the_review_mode_resets_on_its_own() {
    let omp = RoleOmp::new(json!({ "advisor": "p/a:auto", "default": "p/m:high" }));
    write_key(&omp, "modelRoles.advisor", &Value::Null, None)
        .await
        .unwrap();
    assert_eq!(
        omp.sets(),
        vec![("modelRoles".to_string(), json!({ "default": "p/m:high" }))]
    );
    assert!(omp.resets().is_empty());

    let omp = RoleOmp::new(json!({}));
    write_key(&omp, "advisor.reviewMode", &Value::Null, None)
        .await
        .unwrap();
    assert_eq!(omp.resets(), vec!["advisor.reviewMode".to_string()]);
    assert!(omp.sets().is_empty());
}

#[test]
fn the_omp_todo_is_off_by_default_and_takes_only_a_boolean() {
    assert_eq!(default_for("todo.enabled"), Some(json!(false)));
    assert_eq!(defaults()["todo.enabled"], json!(false));
    assert!(validate("todo.enabled", &json!(true)).is_ok());
    assert!(validate("todo.enabled", &json!(false)).is_ok());
    for bad in [
        json!("false"),
        json!("true"),
        json!(0),
        json!(1),
        json!(null),
    ] {
        assert!(validate("todo.enabled", &bad).is_err(), "{bad}");
    }
}

#[test]
fn the_retired_eager_todo_key_is_unknown_and_a_config_that_still_holds_it_reads_fine() {
    assert!(!is_key("todo.eager"));
    assert!(validate("todo.eager", &json!("always")).is_err());
    let list = json!({
        "todo.eager": { "value": "always" },
        "task.maxConcurrency": { "value": 3 }
    });
    let values = effective_from_list(&list);
    assert!(!values.contains_key("todo.eager"));
    assert_eq!(values["task.maxConcurrency"], json!(3));
    assert_eq!(values["todo.enabled"], json!(false));
}

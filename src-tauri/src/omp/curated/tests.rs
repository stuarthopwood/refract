use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex as StdMutex;

use serde_json::json;

use super::catalogue::{all, validate, CuratedKey, DefaultValue, Kind};
use super::*;
use crate::omp::config::{get_config_with, OmpConfigError};

/// Fake `omp`: records argv and answers `config list` with a fixed list.
struct FakeOmp {
    calls: StdMutex<Vec<Vec<String>>>,
    list: Value,
}

impl FakeOmp {
    fn new(list: Value) -> Self {
        Self {
            calls: StdMutex::new(Vec::new()),
            list,
        }
    }

    fn calls(&self) -> Vec<Vec<String>> {
        self.calls.lock().unwrap().clone()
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
            match args[1].as_str() {
                "list" => Ok(self.list.to_string()),
                "get" | "set" => Ok("{}".to_string()),
                other => panic!("unexpected omp call: {other}"),
            }
        })
    }
}

fn set_call(key: &str, json: &str) -> Vec<String> {
    ["config", "set", key, "--json", "--", json]
        .map(String::from)
        .to_vec()
}

fn listed(keys: &[(&str, Value)]) -> Value {
    Value::Object(
        keys.iter()
            .map(|(k, v)| ((*k).to_string(), json!({ "value": v, "type": "boolean" })))
            .collect(),
    )
}

#[tokio::test]
async fn every_catalogue_key_is_a_plain_key_and_never_a_credential_or_provider() {
    let omp = FakeOmp::new(json!({}));
    for entry in all() {
        get_config_with(&omp, entry.key, &[])
            .await
            .unwrap_or_else(|_| panic!("{} is not a valid omp key", entry.key));
        assert!(!entry.key.starts_with("auth."), "{}", entry.key);
        assert!(!entry.key.starts_with("providers."), "{}", entry.key);
        assert!(
            entry.check(&entry.default.to_value()).is_ok(),
            "{}",
            entry.key
        );
    }
}

#[test]
fn no_key_is_listed_twice() {
    let mut seen = std::collections::HashSet::new();
    for entry in all() {
        assert!(seen.insert(entry.key), "{} is listed twice", entry.key);
    }
}

#[test]
fn a_value_of_the_wrong_kind_or_out_of_range_is_rejected() {
    let count = CuratedKey {
        key: "task.count",
        kind: Kind::Int { min: 1, max: 8 },
        default: DefaultValue::Int(4),
    };
    assert!(count.check(&json!(8)).is_ok());
    assert!(count.check(&json!(9)).is_err());
    assert!(count.check(&json!(0)).is_err());
    assert!(count.check(&json!(2.5)).is_err());
    assert!(count.check(&json!("3")).is_err());

    let mode = CuratedKey {
        key: "ui.mode",
        kind: Kind::Enum(&["a", "b"]),
        default: DefaultValue::Str("a"),
    };
    assert!(mode.check(&json!("b")).is_ok());
    assert!(mode.check(&json!("c")).is_err());
    assert!(mode.check(&json!(true)).is_err());

    assert!(validate("lsp.enabled", &json!("yes")).is_err());
    assert!(validate("auth.token", &json!("x")).is_err());
}

fn text_key() -> CuratedKey {
    CuratedKey {
        key: "ui.label",
        kind: Kind::Text,
        default: DefaultValue::Str("x"),
    }
}

#[test]
fn a_text_value_must_be_a_non_blank_string_of_at_most_200_characters() {
    let key = text_key();
    for refused in [
        json!(""),
        json!("  "),
        json!("\t\n"),
        json!(5),
        json!(null),
        json!("a".repeat(201)),
        json!("é".repeat(201)),
        json!("😀".repeat(201)),
    ] {
        assert!(key.check(&refused).is_err(), "{refused}");
    }
    for accepted in [
        json!("a"),
        json!("a".repeat(200)),
        json!("é".repeat(200)),
        json!("😀".repeat(200)),
    ] {
        assert!(key.check(&accepted).is_ok(), "{accepted}");
    }
}

#[test]
fn an_int_key_honours_negative_bounds_and_the_i64_extremes() {
    let below_zero = CuratedKey {
        key: "task.offset",
        kind: Kind::Int { min: -10, max: -1 },
        default: DefaultValue::Int(-1),
    };
    assert!(below_zero.check(&json!(-10)).is_ok());
    assert!(below_zero.check(&json!(-1)).is_ok());
    assert!(below_zero.check(&json!(-11)).is_err());
    assert!(below_zero.check(&json!(0)).is_err());

    let widest = CuratedKey {
        key: "task.any",
        kind: Kind::Int {
            min: i64::MIN,
            max: i64::MAX,
        },
        default: DefaultValue::Int(0),
    };
    assert!(widest.check(&json!(i64::MIN)).is_ok());
    assert!(widest.check(&json!(i64::MAX)).is_ok());
    assert!(widest.check(&json!(u64::MAX)).is_err());
    assert!(widest.check(&json!(null)).is_err());
}

#[test]
fn a_bool_key_refuses_null_and_the_numbers_zero_and_one() {
    let flag = CuratedKey {
        key: "ui.flag",
        kind: Kind::Bool,
        default: DefaultValue::Bool(false),
    };
    assert!(flag.check(&json!(true)).is_ok());
    for refused in [json!(null), json!(0), json!(1), json!("true")] {
        assert!(flag.check(&refused).is_err(), "{refused}");
    }
}

#[test]
fn an_unlisted_key_gets_no_row_and_a_bad_value_shows_the_default() {
    let list = listed(&[("lsp.enabled", json!("maybe"))]);
    let snap = snapshot(&list, vec![("lsp.enabled".into(), Some("false".into()))]);
    let row = &snap.rows["lsp.enabled"];
    assert_eq!(row.value, json!(true));
    assert_eq!(row.default, json!(true));
    assert!(!row.guarded);
    assert!(!snap.rows.contains_key("prewalk.enabled"));
    assert_eq!(
        snap.project_overrides["lsp.enabled"].as_deref(),
        Some("false")
    );

    assert!(snapshot(&json!({}), Vec::new()).rows.is_empty());
}

#[test]
fn a_listed_key_with_no_value_shows_the_default_and_a_guarded_key_is_tagged() {
    let list = json!({
        "lsp.enabled": { "type": "boolean" },
        "prewalk.enabled": { "value": true, "type": "boolean" },
    });
    let snap = snapshot(&list, Vec::new());
    assert_eq!(snap.rows["lsp.enabled"].value, json!(true));
    assert!(snap.rows["prewalk.enabled"].guarded);
    assert_eq!(snap.rows["prewalk.enabled"].value, json!(true));
    assert_eq!(snap.rows["prewalk.enabled"].default, json!(false));
}

#[tokio::test]
async fn an_invalid_or_foreign_write_is_refused_before_any_omp_call() {
    let _serial = SERIAL.lock().await;
    forget();
    let omp = FakeOmp::new(listed(&[("lsp.enabled", json!(true))]));
    let err = check_write(&omp, "lsp.enabled", &json!("yes"))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("Invalid value"), "{err}");
    assert!(check_write(&omp, "auth.token", &json!("x")).await.is_err());
    assert!(omp.calls().is_empty());
}

#[tokio::test]
async fn a_key_the_agent_does_not_list_is_refused_without_a_write() {
    let _serial = SERIAL.lock().await;
    forget();
    let omp = FakeOmp::new(json!({}));
    assert!(check_write(&omp, "lsp.enabled", &json!(false))
        .await
        .is_err());
    assert!(omp.calls().iter().all(|c| c[1] == "list"));
}

#[tokio::test]
async fn a_plain_write_reaches_omp_and_the_remembered_list_shows_it() {
    let _serial = SERIAL.lock().await;
    forget();
    let omp = FakeOmp::new(listed(&[("lsp.enabled", json!(true))]));
    check_write(&omp, "lsp.enabled", &json!(false))
        .await
        .unwrap();
    write_plain(&omp, "lsp.enabled", &json!(false))
        .await
        .unwrap();
    assert!(omp.calls().contains(&set_call("lsp.enabled", "false")));
    let list = cached_list().unwrap();
    assert_eq!(
        snapshot(&list, Vec::new()).rows["lsp.enabled"].value,
        json!(false)
    );

    assert_eq!(default_for("lsp.enabled"), Some(json!(true)));
    assert_eq!(default_for("auth.token"), None);
    forget();
}

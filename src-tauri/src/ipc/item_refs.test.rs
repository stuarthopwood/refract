// Tests for `item_refs.rs`: `itemRefs.lookupMany`. `gh` is replaced by a fake GitHub that answers every
// aliased number with an issue titled after the repository it was asked about, so grouping is visible.

use super::*;
use crate::events::EventSink;
use crate::github::gh_fake::{self, FakeGhGuard};
use crate::ipc::AppState;
use crate::session::SessionManager;
use crate::store::registry::{RegistryStore, Repository};
use crate::store::settings::SettingsStore;
use serde_json::json;
use std::cell::RefCell;
use std::rc::Rc;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

async fn make_state(label: &str) -> AppState {
    let dir = crate::test_scratch::path(format!(
        "refract-item-refs-test-{label}-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = RegistryStore::open(&dir).await.expect("open registry");
    let settings = SettingsStore::open(&dir).await.expect("open settings");
    let registry = Arc::new(AsyncMutex::new(registry));
    let settings = Arc::new(AsyncMutex::new(settings));
    let app_handle_slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle_slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle: app_handle_slot,
        session_manager,
    }
}

/// A Project `repo-1` whose clone has `origin` set to `origin_url`, when given.
async fn state_with_project(label: &str, origin_url: Option<&str>) -> AppState {
    let state = make_state(label).await;
    let repo = crate::git::test_support::init_repo().await;
    if let Some(url) = origin_url {
        crate::git::test_support::run_git(&repo, &["remote", "add", "origin", url]).await;
    }
    state
        .registry
        .lock()
        .await
        .add_repository(Repository {
            id: "repo-1".to_string(),
            path: repo.to_string_lossy().into_owned(),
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
    state
}

async fn state_with_origin(label: &str) -> AppState {
    state_with_project(label, Some("https://github.com/acme/app.git")).await
}

/// `(owner/repo, numbers)` of each `gh` call, in call order.
type Calls = Rc<RefCell<Vec<(String, Vec<u64>)>>>;

fn field<'a>(args: &'a [String], key: &str) -> Option<&'a str> {
    let prefix = format!("{key}=");
    args.iter().find_map(|arg| arg.strip_prefix(&prefix))
}

/// Answers every `n{k}` of a call with an issue of the asked repository; `failing` is a repository
/// whose call fails outright.
fn fake_github(failing: Option<&'static str>) -> (FakeGhGuard, Calls) {
    let calls: Calls = Rc::default();
    let seen = calls.clone();
    let guard = gh_fake::install(move |args| {
        let slug = format!(
            "{}/{}",
            field(args, "owner").unwrap_or("?"),
            field(args, "name").unwrap_or("?")
        );
        let numbers: Vec<u64> = (0..)
            .map_while(|k| field(args, &format!("n{k}")))
            .map(|n| n.parse().expect("numeric variable"))
            .collect();
        seen.borrow_mut().push((slug.clone(), numbers.clone()));
        if failing == Some(slug.as_str()) {
            return gh_fake::failure("some unexpected gh error");
        }
        let nodes: serde_json::Map<String, Value> = numbers
            .iter()
            .enumerate()
            .map(|(k, number)| {
                let node = json!({
                    "__typename": "Issue", "number": number, "title": format!("{slug}#{number}"),
                    "state": "OPEN", "url": format!("https://github.com/{slug}/issues/{number}"),
                    "createdAt": "2026-11-01T00:00:00Z", "author": null,
                    "labels": { "nodes": [] }
                });
                (format!("i{k}"), node)
            })
            .collect();
        gh_fake::success(json!({ "data": { "repository": nodes } }).to_string())
    });
    (guard, calls)
}

async fn lookup_many_envelope(state: &AppState, args: Vec<Value>) -> Value {
    let mut dispatcher = Dispatcher::new();
    register(&mut dispatcher);
    dispatcher
        .dispatch("itemRefs.lookupMany", state.clone(), args)
        .await
}

fn refs(entries: &[(Option<&str>, Option<&str>, u64)]) -> Value {
    Value::Array(
        entries
            .iter()
            .map(|(owner, repo, number)| json!({ "owner": owner, "repo": repo, "number": number }))
            .collect(),
    )
}

/// The card titles (`owner/repo#number`) of a successful answer, null for a null entry.
fn titles(envelope: &Value) -> Vec<Option<String>> {
    assert_eq!(envelope["ok"], true, "{envelope}");
    envelope["value"]
        .as_array()
        .expect("one entry per reference")
        .iter()
        .map(|card| card["title"].as_str().map(String::from))
        .collect()
}

fn some_titles(titles: &[&str]) -> Vec<Option<String>> {
    titles.iter().map(|title| Some(title.to_string())).collect()
}

#[tokio::test]
async fn lookup_many_refuses_a_malformed_request_before_calling_gh() {
    let state = state_with_origin("malformed").await;
    let (_gh, calls) = fake_github(None);
    let twenty_one: Vec<Value> = (1..=21).map(|number| json!({ "number": number })).collect();
    let big = i32::MAX as u64 + 1;
    let requests: Vec<(&str, Vec<Value>)> = vec![
        ("no arguments", vec![]),
        ("no references", vec![json!("repo-1")]),
        ("references not a list", vec![json!("repo-1"), json!("#1")]),
        (
            "repository id not a string",
            vec![json!(7), refs(&[(None, None, 1)])],
        ),
        ("an empty list", vec![json!("repo-1"), json!([])]),
        (
            "21 references",
            vec![json!("repo-1"), Value::Array(twenty_one)],
        ),
        (
            "owner without repo",
            vec![json!("repo-1"), refs(&[(Some("acme"), None, 1)])],
        ),
        (
            "repo without owner",
            vec![json!("repo-1"), refs(&[(None, Some("app"), 1)])],
        ),
        (
            "owner not a string",
            vec![
                json!("repo-1"),
                json!([{ "owner": 5, "repo": "app", "number": 1 }]),
            ],
        ),
        (
            "number zero",
            vec![json!("repo-1"), refs(&[(None, None, 0)])],
        ),
        (
            "number beyond i32",
            vec![json!("repo-1"), refs(&[(None, None, big)])],
        ),
        (
            "number negative",
            vec![json!("repo-1"), json!([{ "number": -1 }])],
        ),
        (
            "number fractional",
            vec![json!("repo-1"), json!([{ "number": 1.5 }])],
        ),
        (
            "number a string",
            vec![json!("repo-1"), json!([{ "number": "7" }])],
        ),
        (
            "number missing",
            vec![json!("repo-1"), json!([{ "owner": null, "repo": null }])],
        ),
        ("entry not an object", vec![json!("repo-1"), json!([7])]),
        // One bad entry spoils the request: nothing is looked up for the good ones.
        (
            "one bad among good",
            vec![
                json!("repo-1"),
                json!([{ "number": 1 }, { "number": 0 }, { "number": 3 }]),
            ],
        ),
    ];

    for (what, args) in requests {
        let envelope = lookup_many_envelope(&state, args).await;
        assert_eq!(envelope["ok"], false, "{what}: {envelope}");
        assert_eq!(envelope["error"]["code"], "invalid-argument", "{what}");
    }

    assert!(
        calls.borrow().is_empty(),
        "gh was called: {:?}",
        calls.borrow()
    );
}

#[tokio::test]
async fn lookup_many_takes_one_reference_and_twenty_and_reads_omitted_names_as_the_project_repo() {
    let state = state_with_origin("bounds").await;
    let (_gh, calls) = fake_github(None);

    let one = lookup_many_envelope(&state, vec![json!("repo-1"), json!([{ "number": 4 }])]).await;
    assert_eq!(titles(&one), some_titles(&["acme/app#4"]));

    let twenty: Vec<Value> = (1..=20).map(|number| json!({ "number": number })).collect();
    let all = lookup_many_envelope(&state, vec![json!("repo-1"), Value::Array(twenty)]).await;
    let found = titles(&all);
    assert_eq!(found.len(), 20);
    assert_eq!(found[19], Some("acme/app#20".to_string()));
    assert_eq!(calls.borrow().len(), 2, "one gh call per request");
}

#[tokio::test]
async fn lookup_many_makes_one_call_per_repository_and_keeps_the_input_order() {
    let state = state_with_origin("grouping").await;
    let (_gh, calls) = fake_github(None);
    let request = refs(&[
        (None, None, 1),
        (Some("other"), Some("lib"), 2),
        (None, None, 3),
        (Some("other"), Some("lib"), 4),
        // Naming the Project's own repository joins the bare references' call.
        (Some("acme"), Some("app"), 5),
    ]);

    let envelope = lookup_many_envelope(&state, vec![json!("repo-1"), request]).await;

    assert_eq!(
        titles(&envelope),
        some_titles(&[
            "acme/app#1",
            "other/lib#2",
            "acme/app#3",
            "other/lib#4",
            "acme/app#5"
        ])
    );
    assert_eq!(
        *calls.borrow(),
        [
            ("acme/app".to_string(), vec![1, 3, 5]),
            ("other/lib".to_string(), vec![2, 4]),
        ]
    );
}

#[tokio::test]
async fn lookup_many_nulls_only_the_entries_whose_repository_cannot_be_resolved() {
    // No `origin`, so a bare `#N` has no repository; `..` is a name that must never reach `gh`.
    let state = state_with_project("unresolvable", None).await;
    let (_gh, calls) = fake_github(None);
    let request = refs(&[
        (None, None, 1),
        (Some("other"), Some("lib"), 2),
        (Some(".."), Some("lib"), 3),
        (None, None, 4),
    ]);

    let envelope = lookup_many_envelope(&state, vec![json!("repo-1"), request]).await;

    assert_eq!(
        titles(&envelope),
        [None, Some("other/lib#2".to_string()), None, None]
    );
    assert_eq!(*calls.borrow(), [("other/lib".to_string(), vec![2])]);
}

#[tokio::test]
async fn lookup_many_leaves_a_failed_repositorys_entries_null_when_another_answered() {
    let state = state_with_origin("partial-failure").await;
    let (_gh, _calls) = fake_github(Some("other/lib"));
    let request = refs(&[(None, None, 1), (Some("other"), Some("lib"), 2)]);

    let envelope = lookup_many_envelope(&state, vec![json!("repo-1"), request]).await;

    assert_eq!(titles(&envelope), [Some("acme/app#1".to_string()), None]);
}

#[tokio::test]
async fn lookup_many_is_an_error_when_every_call_fails() {
    let state = state_with_origin("all-fail").await;
    let _gh = gh_fake::install(|_| gh_fake::failure("some unexpected gh error"));
    let request = refs(&[(None, None, 1), (Some("other"), Some("lib"), 2)]);

    let envelope = lookup_many_envelope(&state, vec![json!("repo-1"), request]).await;

    assert_eq!(envelope["ok"], false, "{envelope}");
    assert_eq!(
        envelope["error"]["code"],
        GhErrorCode::GithubFailed.as_str()
    );
}

#[tokio::test]
async fn lookup_many_answers_all_null_not_an_error_when_nothing_could_be_resolved() {
    let state = state_with_project("nothing-to-ask", None).await;
    let (_gh, calls) = fake_github(None);

    let envelope =
        lookup_many_envelope(&state, vec![json!("repo-1"), refs(&[(None, None, 1)])]).await;

    assert_eq!(titles(&envelope), [None]);
    assert!(calls.borrow().is_empty());
}

#[tokio::test]
async fn lookup_many_for_an_unknown_project_is_not_found() {
    let state = make_state("unknown-project").await;
    let (_gh, calls) = fake_github(None);

    let envelope =
        lookup_many_envelope(&state, vec![json!("nope"), refs(&[(None, None, 1)])]).await;

    assert_eq!(envelope["error"]["code"], "not-found", "{envelope}");
    assert!(calls.borrow().is_empty());
}

// `repositories.setTrusted` (FR-605): the argument checks, the unknown-Project refusal and the
// notice that makes the Session list re-read the decision.

use serde_json::json;

use super::*;
use crate::events::list_changed::emitted_for_test;
use crate::ipc::list_test_support::state_with_projects;

const ORIGIN: &str = "https://github.com/acme/app.git";

async fn trusted_in_registry(state: &AppState, id: &str) -> bool {
    state
        .registry
        .lock()
        .await
        .get_repository(id)
        .expect("the Project exists")
        .trusted
}

#[tokio::test]
async fn setting_trust_stores_it_returns_the_project_and_notifies_the_session_list() {
    let state = state_with_projects("set-trusted", &[("r1", ORIGIN)]).await;
    let before = emitted_for_test(&state.app_handle);

    let updated = repositories_set_trusted(state.clone(), vec![json!("r1"), json!(true)])
        .await
        .unwrap();

    assert_eq!(updated["id"], json!("r1"));
    assert_eq!(updated["trusted"], json!(true));
    assert!(trusted_in_registry(&state, "r1").await);
    assert_eq!(emitted_for_test(&state.app_handle), before + 1);
}

#[tokio::test]
async fn withdrawing_trust_is_stored_too() {
    let state = state_with_projects("withdraw-trusted", &[("r1", ORIGIN)]).await;
    repositories_set_trusted(state.clone(), vec![json!("r1"), json!(true)])
        .await
        .unwrap();

    repositories_set_trusted(state.clone(), vec![json!("r1"), json!(false)])
        .await
        .unwrap();

    assert!(!trusted_in_registry(&state, "r1").await);
}

#[tokio::test]
async fn an_unknown_project_is_not_found_and_nothing_is_notified() {
    let state = state_with_projects("unknown-trusted", &[("r1", ORIGIN)]).await;
    let before = emitted_for_test(&state.app_handle);

    let err = repositories_set_trusted(state.clone(), vec![json!("nope"), json!(true)])
        .await
        .unwrap_err();

    assert_eq!(err.code, "not-found");
    assert_eq!(emitted_for_test(&state.app_handle), before);
    assert!(!trusted_in_registry(&state, "r1").await);
}

#[tokio::test]
async fn a_missing_or_mistyped_argument_is_refused_before_the_registry_is_touched() {
    let state = state_with_projects("bad-args-trusted", &[("r1", ORIGIN)]).await;
    let before = emitted_for_test(&state.app_handle);

    for args in [
        vec![],
        vec![json!("r1")],
        vec![json!(1), json!(true)],
        vec![json!("r1"), json!("yes")],
        vec![json!("r1"), json!(1)],
    ] {
        let err = repositories_set_trusted(state.clone(), args.clone())
            .await
            .unwrap_err();

        assert_eq!(err.code, "invalid-argument", "{args:?}");
    }
    assert!(!trusted_in_registry(&state, "r1").await);
    assert_eq!(emitted_for_test(&state.app_handle), before);
}

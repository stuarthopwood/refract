use super::*;
use crate::avatar::test_support::{make_state, personal_id, project_id};
use serde_json::json;

#[tokio::test]
async fn get_characters_lists_the_six_bundled_characters_and_the_default() {
    let state = make_state().await;
    let view = avatar_get_characters(state, vec![])
        .await
        .expect("characters");
    assert_eq!(view["defaultCharacterId"], "bot-1");
    let ids: Vec<_> = view["characters"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        ["bot-1", "bot-2", "bot-3", "bot-4", "girl-1", "holo-1"]
    );
    assert_eq!(view["characters"][0]["frames"]["idle"], "idle.png");
}

#[tokio::test]
async fn get_manifest_follows_the_selected_character_and_defaults_to_bolt() {
    let state = make_state().await;
    let view = avatar_get_manifest(state.clone(), vec![])
        .await
        .expect("manifest");
    assert_eq!(view["id"], "bot-1");
    assert_eq!(view["canvasResolution"], 512);
    assert_eq!(view["emotionToFrame"]["sleepy"], "idle");

    state
        .settings
        .lock()
        .await
        .set_personal_agent_character_id("holo-1")
        .await
        .unwrap();
    let view = avatar_get_manifest(state, vec![]).await.expect("manifest");
    assert_eq!(view["id"], "holo-1");
    assert_eq!(view["shortName"], "Halo");
}

#[tokio::test]
async fn get_state_is_null_before_a_signal_and_the_last_snapshot_after() {
    let state = make_state().await;
    let id = personal_id(&state).await;
    let before = avatar_get_state(state.clone(), vec![json!(id)])
        .await
        .unwrap();
    assert!(before.is_null());

    avatar_user_active(state.clone(), vec![json!(id), json!(true)])
        .await
        .unwrap();
    let after = avatar_get_state(state.clone(), vec![json!(id)])
        .await
        .unwrap();
    assert_eq!(after["agentId"], json!(id));
    assert_eq!(after["restEmotion"], "listening");
    assert_eq!(after["frameKey"], "idle");
}

#[tokio::test]
async fn get_state_rejects_an_empty_id_and_is_null_for_a_project_or_unknown_id() {
    let state = make_state().await;
    let personal = personal_id(&state).await;
    let project = project_id(&state, &personal).await;
    for args in [vec![], vec![json!("")], vec![json!(3)]] {
        let err = avatar_get_state(state.clone(), args).await.unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
    for id in [json!(project), json!("nope")] {
        let found = avatar_get_state(state.clone(), vec![id]).await.unwrap();
        assert!(found.is_null());
    }
}

#[tokio::test]
async fn user_active_false_returns_the_character_to_the_session_rest() {
    let state = make_state().await;
    let id = personal_id(&state).await;
    for active in [true, false] {
        avatar_user_active(state.clone(), vec![json!(id), json!(active)])
            .await
            .unwrap();
    }
    let after = avatar_get_state(state, vec![json!(id)]).await.unwrap();
    assert_eq!(after["restEmotion"], "idle");
    assert_eq!(after["seq"], 2);
}

#[tokio::test]
async fn user_active_validates_arguments_and_refuses_a_project_session() {
    let state = make_state().await;
    let personal = personal_id(&state).await;
    let project = project_id(&state, &personal).await;

    for args in [
        vec![],
        vec![json!("")],
        vec![json!(personal)],
        vec![json!(personal), json!("true")],
    ] {
        let err = avatar_user_active(state.clone(), args).await.unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
    for id in [json!(project), json!("unknown")] {
        let err = avatar_user_active(state.clone(), vec![id, json!(true)])
            .await
            .unwrap_err();
        assert_eq!(err.code, "not-personal-agent");
    }
    assert!(state.session_manager.avatar().state(&project).is_none());
}

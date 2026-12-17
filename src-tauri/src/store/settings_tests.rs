// Test suite for `store::settings`, split out to keep `settings.rs` under the size cap.
use super::settings_parse::{SESSION_LIST_COLLAPSE_MAX_IDS, SESSION_LIST_COLLAPSE_MAX_ID_BYTES};
use super::*;

/// A fresh, uniquely-named scratch directory under the `test_scratch` TempDir, removed when the test thread ends.
async fn open_scratch_store(initial_json: Option<Value>) -> SettingsStore {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir)
        .await
        .expect("create scratch dir");
    if let Some(json) = initial_json {
        tokio::fs::write(
            dir.join("settings.json"),
            serde_json::to_vec(&json).unwrap(),
        )
        .await
        .expect("write scratch settings.json");
    }
    SettingsStore::open(&dir).await.expect("open scratch store")
}

#[tokio::test]
async fn transcript_display_defaults_on_a_brand_new_settings_json() {
    let store = open_scratch_store(None).await;
    assert!(store.get().transcript_display.thinking);
    assert!(store.get().transcript_display.tool_calls);
}

#[tokio::test]
async fn transcript_display_fills_in_default_when_key_is_missing() {
    let store = open_scratch_store(Some(json!({
        "version": 1, "approvalMode": "ask", "sessionReadout": {}, "split": null,
        "theme": "dark", "watermarkEnabled": true
    })))
    .await;
    assert!(store.get().transcript_display.thinking);
    assert!(store.get().transcript_display.tool_calls);
}

#[tokio::test]
async fn transcript_display_falls_back_to_default_on_malformed_shapes() {
    for malformed in [
        json!(5),
        json!("yes"),
        json!([]),
        json!({ "thinking": "yes" }),
        json!({ "thinking": true }),
        Value::Null,
    ] {
        let store = open_scratch_store(Some(json!({
            "version": 1, "approvalMode": "ask", "sessionReadout": {}, "split": null,
            "theme": "dark", "watermarkEnabled": true, "transcriptDisplay": malformed
        })))
        .await;
        assert!(store.get().transcript_display.thinking);
        assert!(store.get().transcript_display.tool_calls);
    }
}

#[tokio::test]
async fn set_transcript_display_merges_one_field_without_touching_the_other() {
    let mut store = open_scratch_store(None).await;
    store
        .set_transcript_display("thinking", false)
        .await
        .unwrap();
    let after = store
        .set_transcript_display("toolCalls", false)
        .await
        .unwrap();
    assert!(!after.transcript_display.thinking);
    assert!(!after.transcript_display.tool_calls);
}

#[tokio::test]
async fn set_transcript_display_is_idempotent_and_never_affects_the_other_field() {
    let mut store = open_scratch_store(None).await;
    store
        .set_transcript_display("toolCalls", false)
        .await
        .unwrap();
    let result = store
        .set_transcript_display("toolCalls", false)
        .await
        .unwrap();
    assert!(result.transcript_display.thinking);
    assert!(!result.transcript_display.tool_calls);
}

#[tokio::test]
async fn set_transcript_display_persists_across_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut first = SettingsStore::open(&dir).await.unwrap();
    first
        .set_transcript_display("thinking", false)
        .await
        .unwrap();
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert!(!reopened.get().transcript_display.thinking);
    assert!(reopened.get().transcript_display.tool_calls);
}

#[tokio::test]
async fn tool_targets_defaults_to_hover_and_corrects_unknown_values() {
    let fresh = open_scratch_store(None).await;
    assert_eq!(
        fresh.get().transcript_display.tool_targets,
        ToolTargets::Hover
    );
    for bad in [json!("sideways"), json!(3), Value::Null] {
        let store = open_scratch_store(Some(json!({
            "version": 1, "approvalMode": "ask", "sessionReadout": {}, "split": null,
            "theme": "dark", "watermarkEnabled": true,
            "transcriptDisplay": { "thinking": true, "toolCalls": true, "toolTargets": bad }
        })))
        .await;
        assert_eq!(
            store.get().transcript_display.tool_targets,
            ToolTargets::Hover
        );
    }
}

#[tokio::test]
async fn set_tool_targets_persists_across_a_reopen_and_leaves_the_flags_alone() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut first = SettingsStore::open(&dir).await.unwrap();
    first
        .set_transcript_display("thinking", false)
        .await
        .unwrap();
    let after = first.set_tool_targets(ToolTargets::Hide).await.unwrap();
    assert_eq!(after.transcript_display.tool_targets, ToolTargets::Hide);
    assert!(!after.transcript_display.thinking);
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(
        reopened.get().transcript_display.tool_targets,
        ToolTargets::Hide
    );
}

#[tokio::test]
async fn expand_answered_asks_defaults_on_and_survives_a_partial_transcript_display() {
    let store = open_scratch_store(None).await;
    assert!(store.get().transcript_display.expand_answered_asks);
    let older = open_scratch_store(Some(json!({
        "version": 1, "approvalMode": "ask", "sessionReadout": {}, "split": null,
        "theme": "dark", "watermarkEnabled": true,
        "transcriptDisplay": { "thinking": false, "toolCalls": true }
    })))
    .await;
    assert!(older.get().transcript_display.expand_answered_asks);
    assert!(!older.get().transcript_display.thinking);
}

#[tokio::test]
async fn set_expand_answered_asks_persists_across_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut first = SettingsStore::open(&dir).await.unwrap();
    let after = first
        .set_transcript_display("expandAnsweredAsks", false)
        .await
        .unwrap();
    assert!(!after.transcript_display.expand_answered_asks);
    assert!(after.transcript_display.thinking);
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert!(!reopened.get().transcript_display.expand_answered_asks);
}

/// Unknown keys round-trip untouched so renderer features can add fields later (#791).
#[tokio::test]
async fn unknown_keys_round_trip_untouched_across_an_unrelated_setter_and_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    tokio::fs::write(
        dir.join("settings.json"),
        serde_json::to_vec(&json!({
            "version": 1, "approvalMode": "ask", "sessionReadout": {}, "split": null,
            "theme": "dark", "watermarkEnabled": true, "aFutureFeature": { "enabled": true }
        }))
        .unwrap(),
    )
    .await
    .unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store.set_show_sample_data(true).await.unwrap();

    let on_disk: Value =
        serde_json::from_slice(&tokio::fs::read(dir.join("settings.json")).await.unwrap()).unwrap();
    assert_eq!(
        on_disk.get("aFutureFeature"),
        Some(&json!({ "enabled": true }))
    );
    // Known fields are still written correctly alongside the unknown key.
    assert_eq!(on_disk.get("showSampleData"), Some(&json!(true)));
    assert_eq!(on_disk.get("approvalMode"), Some(&json!("ask")));

    // The wire shape (`serde_json::to_value`) must also carry the unknown key, via
    // `#[serde(flatten)]` on `Settings::extra`.
    let wire = serde_json::to_value(store.get()).unwrap();
    assert_eq!(
        wire.get("aFutureFeature"),
        Some(&json!({ "enabled": true }))
    );

    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert!(reopened.get().show_sample_data);
}

/// Gemini voice keys and character placements are each owned by a flattened struct, so neither may
/// leak into `extra` (written twice) or be dropped by an unrelated write.
#[tokio::test]
async fn flattened_voice_and_character_placement_keys_survive_a_write_once_each() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let owned = json!({
        "voiceLiveProvider": "local", "voicePersona": "Calm",
        "personalAgentCharacterRow": true, "personalAgentCharacterRowSize": "large"
    });
    let mut file = owned.clone();
    file["version"] = json!(1);
    file["aFutureFeature"] = json!(1);
    let bytes = serde_json::to_vec(&file).unwrap();
    std::fs::write(dir.join("settings.json"), bytes).unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store.set_show_sample_data(true).await.unwrap();

    let extra = &store.get().extra;
    assert_eq!(extra.keys().collect::<Vec<_>>(), ["aFutureFeature"]);
    let wire = serde_json::to_value(store.get()).unwrap();
    let on_disk: Value =
        serde_json::from_slice(&tokio::fs::read(dir.join("settings.json")).await.unwrap()).unwrap();
    for (key, value) in owned.as_object().unwrap() {
        assert_eq!(wire.get(key), Some(value), "wire {key}");
        assert_eq!(on_disk.get(key), Some(value), "disk {key}");
    }
}

#[tokio::test]
async fn set_approval_mode_persists_across_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    let next = store.set_approval_mode(ApprovalMode::Auto).await.unwrap();
    assert_eq!(next.approval_mode, ApprovalMode::Auto);
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(reopened.get().approval_mode, ApprovalMode::Auto);
}

#[tokio::test]
async fn set_readout_visibility_persists_across_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    let next = store
        .set_readout_visibility("subagents", false)
        .await
        .unwrap();
    assert!(!next.session_readout.subagents);
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert!(!reopened.get().session_readout.subagents);
}

#[tokio::test]
async fn a_stored_todo_progress_readout_is_dropped_and_the_other_readouts_survive() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let stored = json!({
        "version": 1, "approvalMode": "ask", "split": null, "theme": "dark", "watermarkEnabled": true,
        "sessionReadout": { "todo-progress": false, "subagents": false, "current-time": true }
    });
    tokio::fs::write(dir.join("settings.json"), serde_json::to_vec(&stored).unwrap())
        .await
        .unwrap();

    let mut store = SettingsStore::open(&dir).await.unwrap();
    let readout = store.get().session_readout.clone();
    assert!(!readout.subagents);
    assert!(readout.current_time);
    assert!(readout.current_work, "an unstored kind keeps its default");
    assert!(store.set_readout_visibility("todo-progress", true).await.is_ok());

    store.set_readout_visibility("changes", false).await.unwrap();
    let written: Value =
        serde_json::from_slice(&tokio::fs::read(dir.join("settings.json")).await.unwrap()).unwrap();
    assert!(written["sessionReadout"].get("todo-progress").is_none());
    assert_eq!(written["sessionReadout"]["subagents"], json!(false));
    assert_eq!(written["sessionReadout"]["changes"], json!(false));
}

#[tokio::test]
async fn set_split_persists_across_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    let layout = SplitLayout {
        session_ids: ["a".to_string(), "b".to_string()],
        divider_percent: 60.0,
        focused_index: 1,
    };
    let next = store.set_split(Some(layout)).await.unwrap();
    assert!(next.split.is_some());
    let reopened = SettingsStore::open(&dir).await.unwrap();
    let persisted = reopened.get().split.unwrap();
    assert_eq!(persisted.session_ids, ["a".to_string(), "b".to_string()]);
    assert_eq!(persisted.divider_percent, 60.0);
    assert_eq!(persisted.focused_index, 1);
}

#[tokio::test]
async fn set_watermark_enabled_persists_across_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    let next = store.set_watermark_enabled(false).await.unwrap();
    assert!(!next.watermark_enabled);
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert!(!reopened.get().watermark_enabled);
}

#[tokio::test]
async fn set_detect_image_paths_on_paste_persists_across_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    let next = store.set_detect_image_paths_on_paste(false).await.unwrap();
    assert!(!next.detect_image_paths_on_paste);
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert!(!reopened.get().detect_image_paths_on_paste);
}

fn collapse_file(collapse: Value) -> Value {
    json!({
        "version": 1, "approvalMode": "ask", "sessionReadout": {}, "split": null,
        "theme": "dark", "watermarkEnabled": true, "sessionListCollapse": collapse
    })
}

#[tokio::test]
async fn collapsed_parent_ids_default_empty_on_a_pre_1862_file_and_keep_the_other_fields() {
    let store = open_scratch_store(Some(collapse_file(json!({
        "collapsedRepositoryIds": ["r1"], "archivedOpen": true, "showHidden": true
    }))))
    .await;
    let collapse = &store.get().session_list_collapse;
    assert!(collapse.collapsed_parent_ids.is_empty());
    assert_eq!(collapse.collapsed_repository_ids, ["r1".to_string()]);
    assert!(collapse.archived_open);
    assert!(collapse.show_hidden);
}

#[tokio::test]
async fn malformed_collapsed_parent_ids_reset_to_empty_without_dropping_the_other_fields() {
    let too_many: Vec<String> = (0..=SESSION_LIST_COLLAPSE_MAX_IDS)
        .map(|n| format!("p{n}"))
        .collect();
    for malformed in [
        json!("p1"),
        json!([1, 2]),
        json!(null),
        json!(too_many),
        json!(["x".repeat(SESSION_LIST_COLLAPSE_MAX_ID_BYTES + 1)]),
    ] {
        let store = open_scratch_store(Some(collapse_file(json!({
            "collapsedRepositoryIds": ["r1"], "archivedOpen": true,
            "collapsedParentIds": malformed
        }))))
        .await;
        let collapse = &store.get().session_list_collapse;
        assert!(collapse.collapsed_parent_ids.is_empty());
        assert_eq!(collapse.collapsed_repository_ids, ["r1".to_string()]);
        assert!(collapse.archived_open);
    }
}

#[tokio::test]
async fn collapsed_parent_ids_are_de_duplicated_on_read() {
    let store = open_scratch_store(Some(collapse_file(json!({
        "collapsedRepositoryIds": [], "archivedOpen": false,
        "collapsedParentIds": ["a", "b", "a"]
    }))))
    .await;
    assert_eq!(
        store.get().session_list_collapse.collapsed_parent_ids,
        ["a".to_string(), "b".to_string()]
    );
}

#[tokio::test]
async fn collapsed_parent_ids_round_trip_through_the_setter_and_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    let mut value = store.get().session_list_collapse.clone();
    value.collapsed_parent_ids = vec!["p1".to_string(), "p2".to_string()];
    let next = store.set_session_list_collapse(value).await.unwrap();
    assert_eq!(next.session_list_collapse.collapsed_parent_ids.len(), 2);
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(
        reopened.get().session_list_collapse.collapsed_parent_ids,
        ["p1".to_string(), "p2".to_string()]
    );
}

#[tokio::test]
async fn expanded_conversation_session_ids_default_empty_on_an_older_file_and_keep_the_other_fields(
) {
    let store = open_scratch_store(Some(collapse_file(json!({
        "collapsedRepositoryIds": ["r1"], "archivedOpen": true, "showHidden": true,
        "collapsedParentIds": ["p1"]
    }))))
    .await;
    let collapse = &store.get().session_list_collapse;
    assert!(collapse.expanded_conversation_session_ids.is_empty());
    assert_eq!(collapse.collapsed_repository_ids, ["r1".to_string()]);
    assert_eq!(collapse.collapsed_parent_ids, ["p1".to_string()]);
    assert!(collapse.archived_open);
    assert!(collapse.show_hidden);
}

#[tokio::test]
async fn sort_defaults_to_recent_on_a_file_saved_before_the_key_and_keeps_the_other_fields() {
    let store = open_scratch_store(Some(collapse_file(json!({
        "collapsedRepositoryIds": ["r1"], "archivedOpen": true, "collapsedParentIds": ["p1"]
    }))))
    .await;
    let collapse = &store.get().session_list_collapse;
    assert_eq!(collapse.sort, SessionSort::Recent);
    assert_eq!(collapse.collapsed_repository_ids, ["r1".to_string()]);
    assert_eq!(collapse.collapsed_parent_ids, ["p1".to_string()]);
}

#[tokio::test]
async fn an_unknown_or_mistyped_sort_reads_as_recent_without_dropping_the_other_fields() {
    for bad in [json!("oldest"), json!(2), json!(null)] {
        let store = open_scratch_store(Some(collapse_file(json!({
            "collapsedRepositoryIds": ["r1"], "archivedOpen": true, "sort": bad
        }))))
        .await;
        let collapse = &store.get().session_list_collapse;
        assert_eq!(collapse.sort, SessionSort::Recent);
        assert_eq!(collapse.collapsed_repository_ids, ["r1".to_string()]);
    }
}

#[tokio::test]
async fn sort_round_trips_through_the_setter_and_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    let mut value = store.get().session_list_collapse.clone();
    value.sort = SessionSort::Status;
    store.set_session_list_collapse(value).await.unwrap();
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(
        reopened.get().session_list_collapse.sort,
        SessionSort::Status
    );
}

#[tokio::test]
async fn name_sort_round_trips_through_the_setter_and_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    let mut value = store.get().session_list_collapse.clone();
    value.sort = SessionSort::Name;
    store.set_session_list_collapse(value).await.unwrap();
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(reopened.get().session_list_collapse.sort, SessionSort::Name);
}

#[tokio::test]
async fn malformed_expanded_conversation_session_ids_reset_to_empty_without_dropping_the_other_fields(
) {
    let too_many: Vec<String> = (0..=SESSION_LIST_COLLAPSE_MAX_IDS)
        .map(|n| format!("s{n}"))
        .collect();
    for malformed in [
        json!("s1"),
        json!([1, 2]),
        json!(null),
        json!(too_many),
        json!(["x".repeat(SESSION_LIST_COLLAPSE_MAX_ID_BYTES + 1)]),
    ] {
        let store = open_scratch_store(Some(collapse_file(json!({
            "collapsedRepositoryIds": ["r1"], "archivedOpen": true,
            "collapsedParentIds": ["p1"], "expandedConversationSessionIds": malformed
        }))))
        .await;
        let collapse = &store.get().session_list_collapse;
        assert!(collapse.expanded_conversation_session_ids.is_empty());
        assert_eq!(collapse.collapsed_repository_ids, ["r1".to_string()]);
        assert_eq!(collapse.collapsed_parent_ids, ["p1".to_string()]);
        assert!(collapse.archived_open);
    }
}

#[tokio::test]
async fn expanded_conversation_session_ids_are_de_duplicated_on_read() {
    let store = open_scratch_store(Some(collapse_file(json!({
        "collapsedRepositoryIds": [], "archivedOpen": false,
        "expandedConversationSessionIds": ["a", "b", "a"]
    }))))
    .await;
    assert_eq!(
        store
            .get()
            .session_list_collapse
            .expanded_conversation_session_ids,
        ["a".to_string(), "b".to_string()]
    );
}

#[tokio::test]
async fn expanded_conversation_session_ids_round_trip_through_the_setter_and_a_reopen() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    let mut value = store.get().session_list_collapse.clone();
    value.expanded_conversation_session_ids = vec!["s1".to_string(), "s2".to_string()];
    let next = store.set_session_list_collapse(value).await.unwrap();
    assert_eq!(
        next.session_list_collapse
            .expanded_conversation_session_ids
            .len(),
        2
    );
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(
        reopened
            .get()
            .session_list_collapse
            .expanded_conversation_session_ids,
        ["s1".to_string(), "s2".to_string()]
    );
}

fn idle_stop_file(value: Option<Value>) -> Value {
    let mut file = json!({ "version": 1, "approvalMode": "ask", "theme": "dark" });
    if let Some(value) = value {
        file["idleStopMinutes"] = value;
    }
    file
}

#[tokio::test]
async fn idle_stop_is_an_hour_when_the_key_is_missing_so_a_pre_846_file_is_not_never() {
    let store = open_scratch_store(Some(idle_stop_file(None))).await;
    assert_eq!(store.get().idle_stop_minutes, Some(60));
}

#[tokio::test]
async fn idle_stop_reads_an_explicit_null_as_never() {
    let store = open_scratch_store(Some(idle_stop_file(Some(Value::Null)))).await;
    assert_eq!(store.get().idle_stop_minutes, None);
}

#[tokio::test]
async fn idle_stop_keeps_both_ends_of_the_allowed_range() {
    for minutes in [5, 6, 10_079, 10_080] {
        let store = open_scratch_store(Some(idle_stop_file(Some(json!(minutes))))).await;
        assert_eq!(store.get().idle_stop_minutes, Some(minutes));
    }
}

#[tokio::test]
async fn idle_stop_falls_back_to_the_default_just_outside_the_range_or_when_malformed() {
    for malformed in [
        json!(0),
        json!(4),
        json!(10_081),
        json!(-5),
        json!(30.5),
        json!(u64::MAX),
        json!("30"),
        json!(true),
        json!([30]),
    ] {
        let store = open_scratch_store(Some(idle_stop_file(Some(malformed.clone())))).await;
        assert_eq!(
            store.get().idle_stop_minutes,
            Some(60),
            "{malformed} must read as the default, not Never"
        );
    }
}

#[test]
fn idle_stop_validation_accepts_never_and_the_inclusive_bounds_only() {
    use super::idle_stop::valid_idle_stop_minutes;
    assert!(valid_idle_stop_minutes(None));
    assert!(valid_idle_stop_minutes(Some(5)));
    assert!(valid_idle_stop_minutes(Some(10_080)));
    assert!(!valid_idle_stop_minutes(Some(0)));
    assert!(!valid_idle_stop_minutes(Some(4)));
    assert!(!valid_idle_stop_minutes(Some(10_081)));
}

#[tokio::test]
async fn idle_stop_never_survives_a_reopen_rather_than_reverting_to_the_default() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store.set_idle_stop_minutes(None).await.unwrap();
    assert_eq!(
        SettingsStore::open(&dir)
            .await
            .unwrap()
            .get()
            .idle_stop_minutes,
        None
    );
    store.set_idle_stop_minutes(Some(15)).await.unwrap();
    assert_eq!(
        SettingsStore::open(&dir)
            .await
            .unwrap()
            .get()
            .idle_stop_minutes,
        Some(15)
    );
}

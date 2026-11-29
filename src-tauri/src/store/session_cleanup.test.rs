use super::*;

fn object(value: Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap()
}

async fn scratch_dir() -> std::path::PathBuf {
    let dir =
        crate::test_scratch::path(format!("refract-session-cleanup-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    dir
}

#[test]
fn should_default_to_archive_after_seven_days_and_never_delete() {
    let defaults = SessionCleanup::default();
    assert_eq!(defaults.archive_after_days, Some(7));
    assert_eq!(defaults.delete_after_days, None);
    assert!(!defaults.delete_listed);
    assert_eq!(parse(&object(json!({}))), defaults);
    assert_eq!(parse(&object(json!({ KEY: "yes" }))), defaults);
}

#[test]
fn should_read_a_missing_key_as_its_own_default() {
    let read = parse(&object(json!({ KEY: { "deleteAfterDays": 30 } })));
    assert_eq!(read.archive_after_days, Some(7));
    assert_eq!(read.delete_after_days, Some(30));
}

#[test]
fn should_read_null_as_never() {
    let read = parse(&object(
        json!({ KEY: { "archiveAfterDays": null, "deleteAfterDays": null } }),
    ));
    assert_eq!(read.archive_after_days, None);
    assert_eq!(read.delete_after_days, None);
}

#[test]
fn should_read_an_out_of_range_stored_value_as_its_default() {
    let read = parse(&object(json!({ KEY: {
        "archiveAfterDays": 5, "deleteAfterDays": 8, "deleteListed": "yes"
    } })));
    assert_eq!(read, SessionCleanup::default());
    let read = parse(&object(json!({ KEY: {
        "archiveAfterDays": "7", "deleteAfterDays": -1
    } })));
    assert_eq!(read, SessionCleanup::default());
}

#[test]
fn should_accept_exactly_the_documented_choices() {
    for days in [None, Some(1), Some(3), Some(7), Some(14), Some(30)] {
        assert!(valid_archive_days(days), "{days:?}");
    }
    for days in [None, Some(7), Some(14), Some(30), Some(60), Some(90)] {
        assert!(valid_delete_days(days), "{days:?}");
    }
    for days in [Some(0), Some(2), Some(60), Some(31)] {
        assert!(!valid_archive_days(days), "{days:?}");
    }
    for days in [Some(0), Some(1), Some(3), Some(45), Some(91)] {
        assert!(!valid_delete_days(days), "{days:?}");
    }
}

#[tokio::test]
async fn should_round_trip_and_keep_the_known_key_out_of_extra() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(store.get().session_cleanup, SessionCleanup::default());

    let saved = store.set_session_cleanup(Some(14), Some(60)).await.unwrap();
    assert_eq!(saved.session_cleanup.archive_after_days, Some(14));

    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(reopened.get().session_cleanup, saved.session_cleanup);
    assert_eq!(
        reopened.serialize_for_disk()[KEY],
        json!({ "archiveAfterDays": 14, "deleteAfterDays": 60, "deleteListed": false })
    );
    assert!(!reopened.get().extra.contains_key(KEY));
}

#[tokio::test]
async fn should_clear_delete_listed_only_when_the_delete_period_changes() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store.set_session_cleanup(Some(7), Some(30)).await.unwrap();
    let listed = store
        .mark_delete_listed(Some(30))
        .await
        .unwrap()
        .expect("written");
    assert!(listed.session_cleanup.delete_listed);

    let same_delete = store.set_session_cleanup(Some(3), Some(30)).await.unwrap();
    assert!(same_delete.session_cleanup.delete_listed);

    let changed = store.set_session_cleanup(Some(3), Some(60)).await.unwrap();
    assert!(!changed.session_cleanup.delete_listed);
}

#[tokio::test]
async fn should_mark_listed_only_for_the_period_the_plan_used() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store.set_session_cleanup(Some(7), Some(60)).await.unwrap();

    assert!(store.mark_delete_listed(Some(30)).await.unwrap().is_none());
    assert!(store.mark_delete_listed(None).await.unwrap().is_none());
    assert!(!store.get().session_cleanup.delete_listed);

    assert!(store.mark_delete_listed(Some(60)).await.unwrap().is_some());
    assert!(store.get().session_cleanup.delete_listed);
    assert!(store.mark_delete_listed(Some(60)).await.unwrap().is_none());
}

#[tokio::test]
async fn should_persist_the_last_run_across_reopen_and_later_saves() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    assert!(store.session_cleanup_last().is_none());
    store
        .set_session_cleanup_last(json!({ "archived": 2 }))
        .await
        .unwrap();
    store.set_session_cleanup(Some(1), None).await.unwrap();

    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(
        reopened.session_cleanup_last(),
        Some(json!({ "archived": 2 }))
    );
}

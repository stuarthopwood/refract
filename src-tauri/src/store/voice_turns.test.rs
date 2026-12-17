use super::*;
use std::sync::Arc;

async fn scratch_dir() -> std::path::PathBuf {
    let dir = crate::test_scratch::path(format!("refract-voice-turns-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    dir
}

#[tokio::test]
async fn turns_read_back_in_arrival_order_with_their_fields() {
    let dir = scratch_dir().await;
    let store = VoiceTurnStore::new(&dir);
    store
        .append("s1", VoiceRole::User, "open the settings", 30)
        .await
        .unwrap();
    // An older `at` arriving later keeps its arrival position: the reader merges by `at`.
    store
        .append("s1", VoiceRole::Model, "Opening them now.", 10)
        .await
        .unwrap();
    store
        .append("s1", VoiceRole::User, "thanks", 40)
        .await
        .unwrap();

    let turns = store.read("s1").await.unwrap();
    let texts: Vec<_> = turns.iter().map(|t| t.text.as_str()).collect();
    assert_eq!(texts, ["open the settings", "Opening them now.", "thanks"]);
    assert_eq!(turns[1].role, VoiceRole::Model);
    assert_eq!(turns[1].at, 10);
    assert!(turns.iter().all(|t| t.live_session_id == "s1"));
    let mut ids: Vec<_> = turns.iter().map(|t| t.id.clone()).collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), 3, "every turn has its own id");
}

#[tokio::test]
async fn append_returns_the_stored_turn() {
    let dir = scratch_dir().await;
    let store = VoiceTurnStore::new(&dir);
    let added = store
        .append("s1", VoiceRole::Model, "hello", 5)
        .await
        .unwrap();
    assert_eq!(store.read("s1").await.unwrap(), vec![added]);
}

#[tokio::test]
async fn turns_survive_a_restart_and_appending_continues_after_them() {
    let dir = scratch_dir().await;
    {
        let store = VoiceTurnStore::new(&dir);
        store.append("s1", VoiceRole::User, "one", 1).await.unwrap();
        store
            .append("s1", VoiceRole::Model, "two", 2)
            .await
            .unwrap();
    }

    let reopened = VoiceTurnStore::new(&dir);
    reopened
        .append("s1", VoiceRole::User, "three", 3)
        .await
        .unwrap();
    let texts: Vec<_> = reopened
        .read("s1")
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.text)
        .collect();
    assert_eq!(texts, ["one", "two", "three"]);
}

#[tokio::test]
async fn sessions_keep_separate_histories() {
    let dir = scratch_dir().await;
    let store = VoiceTurnStore::new(&dir);
    store
        .append("a", VoiceRole::User, "for a", 1)
        .await
        .unwrap();
    store
        .append("b", VoiceRole::User, "for b", 2)
        .await
        .unwrap();

    assert_eq!(store.read("a").await.unwrap().len(), 1);
    assert_eq!(store.read("b").await.unwrap()[0].text, "for b");
    assert!(store.read("never-spoke").await.unwrap().is_empty());
}

#[tokio::test]
async fn the_omp_session_file_and_every_other_file_stay_untouched() {
    let dir = scratch_dir().await;
    let omp_file = dir.join("sessions").join("s1.jsonl");
    tokio::fs::create_dir_all(omp_file.parent().unwrap())
        .await
        .unwrap();
    let before = b"{\"type\":\"message\",\"text\":\"hi\"}\n".to_vec();
    tokio::fs::write(&omp_file, &before).await.unwrap();
    let settings = dir.join("settings.json");
    tokio::fs::write(&settings, b"{}").await.unwrap();

    let store = VoiceTurnStore::new(&dir);
    store.append("s1", VoiceRole::User, "hi", 1).await.unwrap();
    store.record_delegate("s1", "m-1", 2).await.unwrap();

    assert_eq!(tokio::fs::read(&omp_file).await.unwrap(), before);
    assert_eq!(tokio::fs::read(&settings).await.unwrap(), b"{}");
    let mut top: Vec<_> = Vec::new();
    let mut entries = tokio::fs::read_dir(&dir).await.unwrap();
    while let Some(entry) = entries.next_entry().await.unwrap() {
        top.push(entry.file_name().to_string_lossy().into_owned());
    }
    top.sort();
    assert_eq!(top, ["sessions", "settings.json", "voice-turns"]);
}

#[tokio::test]
async fn a_delegated_message_id_is_kept_beside_the_turns_not_as_one() {
    let dir = scratch_dir().await;
    let store = VoiceTurnStore::new(&dir);
    store
        .append("s1", VoiceRole::User, "ask the agent", 1)
        .await
        .unwrap();
    store.record_delegate("s1", "msg-7", 2).await.unwrap();
    store.record_delegate("s1", "msg-9", 3).await.unwrap();

    assert_eq!(store.read("s1").await.unwrap().len(), 1);
    assert_eq!(
        store.delegated_message_ids("s1").await.unwrap(),
        ["msg-7", "msg-9"]
    );
    let reopened = VoiceTurnStore::new(&dir);
    assert_eq!(
        reopened.delegated_message_ids("s1").await.unwrap(),
        ["msg-7", "msg-9"]
    );
}

#[tokio::test]
async fn a_session_id_that_could_leave_the_folder_is_refused_before_any_write() {
    let dir = scratch_dir().await;
    let store = VoiceTurnStore::new(&dir);
    for bad in ["", "..", ".", "../x", "a/b", "a\\b", "C:evil", "has space"] {
        let err = store
            .append(bad, VoiceRole::User, "x", 1)
            .await
            .expect_err(bad);
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput, "{bad:?}");
        assert!(store.read(bad).await.is_err(), "{bad:?}");
    }
    assert!(!dir.join("voice-turns").exists());
}

#[tokio::test]
async fn windows_device_names_are_refused_but_lookalikes_are_kept() {
    let dir = scratch_dir().await;
    let store = VoiceTurnStore::new(&dir);
    for bad in [
        "CON",
        "con",
        "Nul.txt",
        "aux.v1.log",
        "COM1",
        "lpt9.x",
        "PRN.",
    ] {
        let err = store
            .append(bad, VoiceRole::User, "x", 1)
            .await
            .expect_err(bad);
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput, "{bad:?}");
    }
    for fine in ["COM0", "COM10", "LPT", "console", "my-con", "a.con"] {
        store
            .append(fine, VoiceRole::User, "x", 1)
            .await
            .unwrap_or_else(|err| panic!("{fine:?} refused: {err}"));
    }
}

#[tokio::test]
async fn a_damaged_line_is_skipped_and_the_rest_still_reads() {
    let dir = scratch_dir().await;
    let store = VoiceTurnStore::new(&dir);
    store
        .append("s1", VoiceRole::User, "kept", 1)
        .await
        .unwrap();
    let file = dir.join("voice-turns").join("s1.jsonl");
    let mut text = tokio::fs::read_to_string(&file).await.unwrap();
    text.push_str("{\"kind\":\"turn\",\"id\":\n\nnot json\n");
    tokio::fs::write(&file, text).await.unwrap();
    store
        .append("s1", VoiceRole::Model, "after", 2)
        .await
        .unwrap();

    let texts: Vec<_> = store
        .read("s1")
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.text)
        .collect();
    assert_eq!(texts, ["kept", "after"]);
}

#[tokio::test]
async fn concurrent_appends_each_land_as_one_whole_turn() {
    let dir = scratch_dir().await;
    let store = Arc::new(VoiceTurnStore::new(&dir));
    let long = "é".repeat(2000);
    let tasks: Vec<_> = (0..24)
        .map(|n| {
            let store = store.clone();
            let text = format!("{n}-{long}");
            tokio::spawn(async move {
                store.append("s1", VoiceRole::User, &text, n).await.unwrap();
            })
        })
        .collect();
    for task in tasks {
        task.await.unwrap();
    }

    let turns = store.read("s1").await.unwrap();
    assert_eq!(turns.len(), 24);
    let mut seen: Vec<i64> = turns.iter().map(|t| t.at).collect();
    seen.sort();
    assert_eq!(seen, (0..24).collect::<Vec<i64>>());
    assert!(turns.iter().all(|t| t.text == format!("{}-{long}", t.at)));
}

#[test]
fn a_turn_serialises_with_the_event_field_names() {
    let turn = VoiceTurn {
        id: "t1".into(),
        live_session_id: "s1".into(),
        role: VoiceRole::Model,
        text: "hello".into(),
        at: 7,
    };
    assert_eq!(
        serde_json::to_value(&turn).unwrap(),
        serde_json::json!({
            "id": "t1", "liveSessionId": "s1", "role": "model", "text": "hello", "at": 7
        })
    );
}

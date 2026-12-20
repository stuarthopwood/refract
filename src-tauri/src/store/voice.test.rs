use super::*;
use serde_json::json;

fn object(value: Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap()
}

async fn scratch_dir() -> std::path::PathBuf {
    let dir = crate::test_scratch::path(format!("refract-voice-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    dir
}

#[tokio::test]
async fn an_empty_file_reads_as_off_with_the_default_chord() {
    let dir = scratch_dir().await;
    let store = SettingsStore::open(&dir).await.unwrap();
    let voice = &store.get().voice;
    assert!(!voice.input_enabled);
    assert_eq!(voice.push_to_talk_key, "Ctrl+Shift+Space");
    assert!(!voice.send_on_release);
}

#[tokio::test]
async fn the_three_values_survive_a_reopen_and_a_sibling_setter() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store.set_voice_input_enabled(true).await.unwrap();
    store
        .set_voice_push_to_talk_key("Alt+F9".to_string())
        .await
        .unwrap();
    store.set_voice_send_on_release(true).await.unwrap();
    store.set_agent_personas(false).await.unwrap();

    let reopened = SettingsStore::open(&dir).await.unwrap();
    let voice = &reopened.get().voice;
    assert!(voice.input_enabled);
    assert_eq!(voice.push_to_talk_key, "Alt+F9");
    assert!(voice.send_on_release);
    let disk: Value =
        serde_json::from_slice(&tokio::fs::read(dir.join("settings.json")).await.unwrap()).unwrap();
    assert_eq!(disk[ENABLED_KEY], json!(true));
    assert_eq!(disk[CHORD_KEY], json!("Alt+F9"));
    assert_eq!(disk[SEND_KEY], json!(true));
}

#[tokio::test]
async fn unknown_keys_next_to_the_voice_keys_are_preserved() {
    let dir = scratch_dir().await;
    tokio::fs::write(
        dir.join("settings.json"),
        json!({ "futureThing": 7, ENABLED_KEY: true }).to_string(),
    )
    .await
    .unwrap();
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store.set_voice_send_on_release(true).await.unwrap();

    let disk: Value =
        serde_json::from_slice(&tokio::fs::read(dir.join("settings.json")).await.unwrap()).unwrap();
    assert_eq!(disk["futureThing"], json!(7));
    assert_eq!(disk[ENABLED_KEY], json!(true));
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert!(!reopened.get().extra.contains_key(ENABLED_KEY));
}

#[test]
fn wrong_types_and_an_invalid_stored_chord_fall_back_to_the_defaults() {
    let read = parse(&object(json!({
        ENABLED_KEY: "yes",
        CHORD_KEY: 12,
        SEND_KEY: 1,
    })));
    assert_eq!(read, VoiceSettings::default());

    let read = parse(&object(json!({ CHORD_KEY: "Escape" })));
    assert_eq!(read.push_to_talk_key, DEFAULT_CHORD);
}

#[test]
fn the_chord_validator_wants_ordered_modifiers_then_one_ordinary_key() {
    for good in [
        "Ctrl+Shift+Space",
        "Ctrl+Alt+Shift+Meta+KeyD",
        "Alt+F9",
        "Meta+Digit1",
        "Shift+Space",
    ] {
        assert!(validate_chord(good).is_ok(), "{good}");
    }
    for bad in [
        "",
        "Space",
        "KeyD",
        "Escape",
        "Ctrl+Escape",
        "Ctrl+Enter",
        "Ctrl+Tab",
        "Ctrl",
        "Ctrl+Shift",
        "Shift+Ctrl+Space",
        "Ctrl+Ctrl+Space",
        "Hyper+Space",
        "Ctrl+",
        "+Space",
        "Ctrl+ShiftLeft",
        "Ctrl+Space+KeyD",
    ] {
        assert!(validate_chord(bad).is_err(), "{bad:?}");
    }
}

#[tokio::test]
async fn an_empty_file_reads_replies_off_with_no_clip() {
    let dir = scratch_dir().await;
    let store = SettingsStore::open(&dir).await.unwrap();
    assert!(!store.get().voice.replies_enabled);
    assert_eq!(store.get().voice.reply_clip, None);
}

#[tokio::test]
async fn the_reply_values_round_trip_and_leave_the_input_values_alone() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store.set_voice_input_enabled(true).await.unwrap();
    store
        .set_voice_reply_clip(Some("my voice.wav".into()))
        .await
        .unwrap();
    store.set_voice_replies_enabled(true).await.unwrap();

    let reopened = SettingsStore::open(&dir).await.unwrap();
    let voice = &reopened.get().voice;
    assert!(voice.replies_enabled && voice.input_enabled);
    assert_eq!(voice.reply_clip.as_deref(), Some("my voice.wav"));
    let disk: Value =
        serde_json::from_slice(&tokio::fs::read(dir.join("settings.json")).await.unwrap()).unwrap();
    assert_eq!(disk[REPLIES_KEY], json!(true));
    assert_eq!(disk[CLIP_KEY], json!("my voice.wav"));
    assert!(!reopened.get().extra.contains_key(REPLIES_KEY));
    assert!(!reopened.get().extra.contains_key(CLIP_KEY));
}

#[test]
fn wrong_typed_reply_values_fall_back_to_the_defaults() {
    let read = parse(&object(json!({ REPLIES_KEY: "yes", CLIP_KEY: 4 })));
    assert_eq!(read, VoiceSettings::default());
}

#[test]
fn a_stored_clip_name_that_is_empty_long_or_a_path_reads_as_none() {
    for bad in [
        String::new(),
        "x".repeat(256),
        "dir/voice.wav".to_string(),
        "dir\\voice.wav".to_string(),
    ] {
        let read = parse(&object(json!({ CLIP_KEY: bad })));
        assert_eq!(read.reply_clip, None, "{bad:?}");
    }
    let longest = "x".repeat(255);
    let read = parse(&object(json!({ CLIP_KEY: longest })));
    assert_eq!(read.reply_clip.as_deref(), Some(longest.as_str()));
}

#[tokio::test]
async fn dropping_the_clip_keeps_replies_on_for_the_default_voice() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_voice_reply_clip(Some("a.wav".into()))
        .await
        .unwrap();
    store.set_voice_replies_enabled(true).await.unwrap();

    for _ in 0..2 {
        let saved = store.set_voice_reply_clip(None).await.unwrap();
        assert!(saved.voice.replies_enabled);
        assert_eq!(saved.voice.reply_clip, None);
    }
}

#[tokio::test]
async fn switching_replies_off_keeps_the_clip() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_voice_reply_clip(Some("a.wav".into()))
        .await
        .unwrap();
    store.set_voice_replies_enabled(true).await.unwrap();

    let saved = store.set_voice_replies_enabled(false).await.unwrap();

    assert!(!saved.voice.replies_enabled);
    assert_eq!(saved.voice.reply_clip.as_deref(), Some("a.wav"));
}

#[tokio::test]
async fn an_empty_file_reads_the_click_recording_style() {
    let dir = scratch_dir().await;
    let store = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(store.get().voice.recording_style, RecordingStyle::Click);
}

#[tokio::test]
async fn both_recording_styles_round_trip_under_their_lowercase_names() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    for (style, name) in [
        (RecordingStyle::Hold, "hold"),
        (RecordingStyle::Click, "click"),
    ] {
        let saved = store.set_voice_recording_style(style).await.unwrap();
        assert_eq!(saved.voice.recording_style, style);
        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert_eq!(reopened.get().voice.recording_style, style);
        let disk: Value =
            serde_json::from_slice(&tokio::fs::read(dir.join("settings.json")).await.unwrap())
                .unwrap();
        assert_eq!(disk[RECORDING_STYLE_KEY], json!(name));
        assert!(!reopened.get().extra.contains_key(RECORDING_STYLE_KEY));
    }
}

#[tokio::test]
async fn the_recording_style_leaves_send_on_release_alone() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store.set_voice_send_on_release(true).await.unwrap();
    let saved = store
        .set_voice_recording_style(RecordingStyle::Hold)
        .await
        .unwrap();
    assert!(saved.voice.send_on_release);
}

#[test]
fn an_unknown_or_wrong_typed_stored_recording_style_reads_as_click() {
    for stored in [
        json!("toggle"),
        json!("Hold"),
        json!(""),
        json!(1),
        json!(null),
    ] {
        let read = parse(&object(json!({ RECORDING_STYLE_KEY: stored })));
        assert_eq!(read.recording_style, RecordingStyle::Click, "{stored}");
    }
    let read = parse(&object(json!({ RECORDING_STYLE_KEY: "hold" })));
    assert_eq!(read.recording_style, RecordingStyle::Hold);
}

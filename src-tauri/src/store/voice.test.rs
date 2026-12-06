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

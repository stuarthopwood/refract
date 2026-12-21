use super::*;
use serde_json::json;

fn object(value: Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap()
}

async fn scratch_dir() -> std::path::PathBuf {
    let dir = crate::test_scratch::path(format!("refract-voice-gemini-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    dir
}

async fn disk(dir: &std::path::Path) -> Value {
    serde_json::from_slice(&tokio::fs::read(dir.join("settings.json")).await.unwrap()).unwrap()
}

#[tokio::test]
async fn an_empty_file_reads_every_mode_unset_with_minimal_thinking_and_no_persona() {
    let dir = scratch_dir().await;
    let store = SettingsStore::open(&dir).await.unwrap();
    let gemini = &store.get().voice.gemini;
    for mode in [VoiceMode::Live, VoiceMode::Dictation, VoiceMode::Replies] {
        assert_eq!(gemini.provider(mode), None);
    }
    assert_eq!(gemini.live_model, None);
    assert_eq!(gemini.live_thinking_level, ThinkingLevel::Minimal);
    assert_eq!(gemini.persona, "");
}

#[tokio::test]
async fn the_setters_survive_a_reopen_and_a_sibling_setter() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_voice_provider(VoiceMode::Dictation, Some(VoiceProvider::Gemini))
        .await
        .unwrap();
    store
        .set_voice_model(VoiceMode::Dictation, Some("gemini-2.5-flash".into()))
        .await
        .unwrap();
    store
        .set_voice_thinking_level(ThinkingLevel::High)
        .await
        .unwrap();
    store
        .set_voice_persona("Speak plainly.".into())
        .await
        .unwrap();
    store.set_voice_send_on_release(true).await.unwrap();

    let reopened = SettingsStore::open(&dir).await.unwrap();
    let voice = &reopened.get().voice;
    assert!(voice.send_on_release);
    assert_eq!(
        voice.gemini.provider(VoiceMode::Dictation),
        Some(VoiceProvider::Gemini)
    );
    assert_eq!(voice.gemini.provider(VoiceMode::Live), None);
    assert_eq!(
        voice.gemini.dictation_model.as_deref(),
        Some("gemini-2.5-flash")
    );
    assert_eq!(voice.gemini.live_thinking_level, ThinkingLevel::High);
    assert_eq!(voice.gemini.persona, "Speak plainly.");

    let on_disk = disk(&dir).await;
    assert_eq!(on_disk[DICTATION_PROVIDER_KEY], json!("gemini"));
    assert_eq!(on_disk[DICTATION_MODEL_KEY], json!("gemini-2.5-flash"));
    assert_eq!(on_disk[THINKING_KEY], json!("high"));
    assert_eq!(on_disk[PERSONA_KEY], json!("Speak plainly."));
    assert!(!reopened.get().extra.contains_key(DICTATION_PROVIDER_KEY));
}

#[tokio::test]
async fn clearing_a_provider_or_model_removes_its_key_from_the_file() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_voice_provider(VoiceMode::Live, Some(VoiceProvider::Local))
        .await
        .unwrap();
    store
        .set_voice_model(VoiceMode::Live, Some("gemini-live".into()))
        .await
        .unwrap();
    assert!(disk(&dir).await.get(LIVE_PROVIDER_KEY).is_some());

    store
        .set_voice_provider(VoiceMode::Live, None)
        .await
        .unwrap();
    store.set_voice_model(VoiceMode::Live, None).await.unwrap();

    let on_disk = disk(&dir).await;
    assert!(on_disk.get(LIVE_PROVIDER_KEY).is_none());
    assert!(on_disk.get(LIVE_MODEL_KEY).is_none());
    assert_eq!(on_disk[THINKING_KEY], json!("minimal"));
    assert_eq!(on_disk[PERSONA_KEY], json!(""));
}

#[tokio::test]
async fn the_settings_file_has_no_key_field_whatever_is_saved() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_voice_provider(VoiceMode::Replies, Some(VoiceProvider::Gemini))
        .await
        .unwrap();
    store.set_voice_persona("A persona".into()).await.unwrap();

    let text = tokio::fs::read_to_string(dir.join("settings.json"))
        .await
        .unwrap()
        .to_lowercase();
    assert!(!text.contains("apikey") && !text.contains("api-key") && !text.contains("secret"));
}

#[test]
fn wrong_types_bad_ids_and_unknown_values_read_as_their_defaults() {
    let read = parse(&object(json!({
        LIVE_PROVIDER_KEY: "openai",
        DICTATION_PROVIDER_KEY: 3,
        LIVE_MODEL_KEY: "models/gemini-live",
        DICTATION_MODEL_KEY: "bad id",
        REPLIES_MODEL_KEY: 9,
        THINKING_KEY: "extreme",
        PERSONA_KEY: ["x"],
    })));
    assert_eq!(read, VoiceGeminiSettings::default());
}

#[test]
fn a_stored_persona_that_is_too_long_or_holds_nul_reads_as_empty() {
    for bad in ["x".repeat(MAX_PERSONA_CHARS + 1), "a\0b".to_owned()] {
        let read = parse(&object(json!({ PERSONA_KEY: bad })));
        assert_eq!(read.persona, "");
    }
}

#[test]
fn the_persona_validator_trims_and_enforces_its_limits() {
    assert_eq!(validate_persona("  hello \n").unwrap(), "hello");
    assert_eq!(validate_persona("   ").unwrap(), "");
    let longest = "é".repeat(MAX_PERSONA_CHARS);
    assert_eq!(validate_persona(&longest).unwrap(), longest);
    assert!(validate_persona(&"x".repeat(MAX_PERSONA_CHARS + 1)).is_err());
    assert!(validate_persona("a\0b").is_err());
}

#[test]
fn the_model_validator_wants_a_bare_id() {
    for good in ["gemini-2.5-flash", "a", "m_1.v2-x"] {
        assert!(validate_model(good).is_ok(), "{good}");
    }
    for bad in ["", "models/gemini", "has space", "a/b", &"x".repeat(129)] {
        assert!(validate_model(bad).is_err(), "{bad:?}");
    }
}

/// A hand-written settings file, as an older build or the user would leave it.
async fn open_with(file: Value) -> (std::path::PathBuf, SettingsStore) {
    let dir = scratch_dir().await;
    tokio::fs::write(dir.join("settings.json"), file.to_string())
        .await
        .unwrap();
    let store = SettingsStore::open(&dir).await.unwrap();
    (dir, store)
}

fn stored_custom(id: &str) -> CustomVoice {
    CustomVoice {
        id: id.to_owned(),
        display_name: "Mine".to_owned(),
        status: voices::CustomVoiceStatus::NotChecked,
    }
}

#[tokio::test]
async fn the_live_voice_defaults_to_orus_and_survives_a_reopen() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(store.get().voice.gemini.live_voice, "Orus");

    store.set_voice_live_voice("Kore".into()).await.unwrap();
    assert_eq!(disk(&dir).await[VOICE_KEY], json!("Kore"));
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(reopened.get().voice.gemini.live_voice, "Kore");
    assert!(!reopened.get().extra.contains_key(VOICE_KEY));
}

#[tokio::test]
async fn the_fallback_voice_defaults_to_orus_and_survives_a_reopen() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(store.get().voice.gemini.live_fallback_voice, "Orus");

    store
        .set_voice_live_fallback_voice("Puck".into())
        .await
        .unwrap();
    assert_eq!(disk(&dir).await[FALLBACK_KEY], json!("Puck"));
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(reopened.get().voice.gemini.live_fallback_voice, "Puck");
    assert!(!reopened.get().extra.contains_key(FALLBACK_KEY));
}

#[test]
fn a_prebuilt_main_voice_is_used_as_is_and_a_custom_one_falls_back() {
    let mut gemini = VoiceGeminiSettings {
        live_voice: "Kore".to_owned(),
        live_fallback_voice: "Puck".to_owned(),
        ..VoiceGeminiSettings::default()
    };
    assert_eq!(gemini.effective_live_voice(), "Kore");

    gemini.live_voice = "voice_abc".to_owned();
    assert_eq!(gemini.effective_live_voice(), "Puck");
}

#[tokio::test]
async fn the_main_voice_setter_takes_a_prebuilt_name_or_a_stored_custom_id_only() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .add_custom_voice(stored_custom("voice_abc"))
        .await
        .unwrap();

    for bad in ["voice_unsaved", "voicekey_x", "has space", ""] {
        let err = store.set_voice_live_voice(bad.into()).await.unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput, "{bad:?}");
        assert_eq!(store.get().voice.gemini.live_voice, "Orus", "{bad:?}");
    }
    store
        .set_voice_live_voice("voice_abc".into())
        .await
        .unwrap();
    assert_eq!(store.get().voice.gemini.live_voice, "voice_abc");
}

#[tokio::test]
async fn the_fallback_setter_refuses_custom_ids_and_voice_keys_with_the_rejected_code() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .add_custom_voice(stored_custom("voice_abc"))
        .await
        .unwrap();

    for bad in ["voice_abc", "voice_x", "voicekey_x"] {
        let err = store
            .set_voice_live_fallback_voice(bad.into())
            .await
            .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput, "{bad}");
        assert!(err.to_string().contains("gemini_voice_rejected"), "{bad}");
    }
    let malformed = store
        .set_voice_live_fallback_voice("has space".into())
        .await
        .unwrap_err();
    assert!(!malformed.to_string().contains("gemini_voice_rejected"));
    assert_eq!(store.get().voice.gemini.live_fallback_voice, "Orus");
}

#[test]
fn the_fallback_guard_is_shape_only_and_refuses_custom_ids_and_voice_keys() {
    for name in ["Kore", "Orus", "orus", "Some_New-Voice2", &"x".repeat(64)] {
        assert!(validate_live_voice(name).is_ok(), "{name}");
    }
    for custom in ["voice_x", "voice_1tonhl8ik79n", "voicekey_x"] {
        let err = validate_live_voice(custom).unwrap_err();
        assert!(err.contains("gemini_voice_rejected"), "{custom}");
        assert!(!err.contains(custom), "{custom}");
    }
    for bad in ["", "has space", "a/b", &"x".repeat(65)] {
        assert!(validate_live_voice(bad).is_err(), "{bad:?}");
    }
}

#[tokio::test]
async fn with_no_voice_list_a_saved_custom_main_voice_and_fallback_read_back_as_saved() {
    let (dir, mut store) = open_with(json!({
        "voiceGeminiCustomVoices": [
            { "id": "voice_abc", "displayName": "Mine", "status": "notChecked" }
        ],
        VOICE_KEY: "voice_abc",
        FALLBACK_KEY: "Kore",
    }))
    .await;
    assert_eq!(store.get().voice.gemini.live_voice, "voice_abc");
    assert_eq!(store.get().voice.gemini.live_fallback_voice, "Kore");

    store.set_voice_persona("x".into()).await.unwrap();
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(reopened.get().voice.gemini.live_voice, "voice_abc");
    assert_eq!(reopened.get().voice.gemini.live_fallback_voice, "Kore");
}

#[test]
fn startup_reads_return_stored_voices_unchanged_even_a_hand_edited_voice_key() {
    for stored in [
        "Kore",
        "SomeFutureVoice",
        "voice_abc",
        "voice_not_saved",
        "voicekey_x",
    ] {
        let read = parse(&object(json!({ VOICE_KEY: stored, FALLBACK_KEY: "Puck" })));
        assert_eq!(read.live_voice, stored);
        assert_eq!(read.live_fallback_voice, "Puck");
    }
}

#[test]
fn a_malformed_stored_voice_reads_as_orus() {
    for bad in [
        json!("Not a name"),
        json!(4),
        json!(""),
        json!("x".repeat(65)),
    ] {
        let read = parse(&object(json!({ VOICE_KEY: bad, FALLBACK_KEY: bad })));
        assert_eq!(read.live_voice, "Orus", "{bad}");
        assert_eq!(read.live_fallback_voice, "Orus", "{bad}");
    }
}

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
async fn an_empty_file_has_no_provider_or_model_minimal_thinking_and_no_persona() {
    let dir = scratch_dir().await;
    let store = SettingsStore::open(&dir).await.unwrap();
    let gemini = &store.get().voice.gemini;

    for mode in [VoiceMode::Live, VoiceMode::Dictation, VoiceMode::Replies] {
        assert_eq!(gemini.provider(mode), None);
    }
    assert_eq!(gemini.live_model, None);
    assert_eq!(gemini.dictation_model, None);
    assert_eq!(gemini.replies_model, None);
    assert_eq!(gemini.live_thinking_level, ThinkingLevel::Minimal);
    assert_eq!(gemini.persona, "");
}

#[tokio::test]
async fn the_default_serialised_settings_carry_no_provider_model_or_persona_text() {
    let dir = scratch_dir().await;
    let store = SettingsStore::open(&dir).await.unwrap();
    let wire = serde_json::to_value(store.get()).unwrap();

    assert_eq!(wire["voiceLiveThinkingLevel"], json!("minimal"));
    assert_eq!(wire["voicePersona"], json!(""));
    for absent in [
        "voiceLiveProvider",
        "voiceDictationProvider",
        "voiceRepliesProvider",
        "voiceLiveModel",
        "voiceDictationModel",
        "voiceRepliesModel",
    ] {
        assert!(wire.get(absent).is_none(), "{absent}");
    }
}

#[tokio::test]
async fn every_value_survives_a_reopen_and_lands_under_its_own_flat_key() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_voice_provider(VoiceMode::Live, Some(VoiceProvider::Gemini))
        .await
        .unwrap();
    store
        .set_voice_provider(VoiceMode::Dictation, Some(VoiceProvider::Local))
        .await
        .unwrap();
    store
        .set_voice_model(VoiceMode::Replies, Some("gemini-4-tts".into()))
        .await
        .unwrap();
    store
        .set_voice_thinking_level(ThinkingLevel::High)
        .await
        .unwrap();
    store.set_voice_persona("Dry and brief.".into()).await.unwrap();

    let reopened = SettingsStore::open(&dir).await.unwrap();
    let gemini = &reopened.get().voice.gemini;
    assert_eq!(gemini.live_provider, Some(VoiceProvider::Gemini));
    assert_eq!(gemini.dictation_provider, Some(VoiceProvider::Local));
    assert_eq!(gemini.replies_provider, None);
    assert_eq!(gemini.replies_model.as_deref(), Some("gemini-4-tts"));
    assert_eq!(gemini.live_thinking_level, ThinkingLevel::High);
    assert_eq!(gemini.persona, "Dry and brief.");

    let written = disk(&dir).await;
    assert_eq!(written["voiceLiveProvider"], json!("gemini"));
    assert_eq!(written["voiceDictationProvider"], json!("local"));
    assert_eq!(written["voiceRepliesModel"], json!("gemini-4-tts"));
    assert_eq!(written["voiceLiveThinkingLevel"], json!("high"));
    assert_eq!(written["voicePersona"], json!("Dry and brief."));
    for key in [
        "voiceLiveProvider",
        "voiceDictationProvider",
        "voiceRepliesModel",
        "voiceLiveThinkingLevel",
        "voicePersona",
    ] {
        assert!(!reopened.get().extra.contains_key(key), "{key}");
    }
}

#[tokio::test]
async fn clearing_a_provider_or_model_removes_its_key_from_the_file() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_voice_provider(VoiceMode::Live, Some(VoiceProvider::Gemini))
        .await
        .unwrap();
    store
        .set_voice_model(VoiceMode::Live, Some("gemini-4-live".into()))
        .await
        .unwrap();

    store.set_voice_provider(VoiceMode::Live, None).await.unwrap();
    store.set_voice_model(VoiceMode::Live, None).await.unwrap();

    let written = disk(&dir).await;
    assert!(written.get("voiceLiveProvider").is_none());
    assert!(written.get("voiceLiveModel").is_none());
}

#[tokio::test]
async fn a_sibling_setter_leaves_the_gemini_values_alone() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store.set_voice_persona("Calm.".into()).await.unwrap();

    let saved = store.set_voice_send_on_release(true).await.unwrap();

    assert_eq!(saved.voice.gemini.persona, "Calm.");
}

#[test]
fn unknown_provider_level_and_model_strings_read_as_their_defaults() {
    let read = parse(&object(json!({
        "voiceLiveProvider": "openai",
        "voiceDictationProvider": 3,
        "voiceLiveThinkingLevel": "extreme",
        "voiceLiveModel": "models/gemini-4-live",
        "voiceRepliesModel": "bad model!",
        "voiceDictationModel": 9,
    })));

    assert_eq!(read, VoiceGeminiSettings::default());
}

#[test]
fn a_stored_persona_that_is_too_long_or_not_text_reads_as_empty() {
    let too_long = "x".repeat(MAX_PERSONA_CHARS + 1);
    assert_eq!(
        parse(&object(json!({ "voicePersona": too_long }))).persona,
        ""
    );
    assert_eq!(parse(&object(json!({ "voicePersona": 4 }))).persona, "");
}

#[test]
fn the_model_validator_wants_a_bare_id_of_safe_characters() {
    for good in ["gemini-4-live", "gemini_2.5-flash", "A.b-c_9"] {
        assert!(validate_model(good).is_ok(), "{good}");
    }
    let too_long = "a".repeat(129);
    for bad in [
        "",
        "models/gemini-4-live",
        "has space",
        "slash/inside",
        "semi;colon",
        "naïve",
        too_long.as_str(),
    ] {
        assert!(validate_model(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn the_persona_validator_trims_allows_empty_and_refuses_nul_or_over_4000_characters() {
    assert_eq!(validate_persona("  hello \n").unwrap(), "hello");
    assert_eq!(validate_persona("   ").unwrap(), "");
    assert!(validate_persona("a\0b").is_err());

    let limit = "é".repeat(MAX_PERSONA_CHARS);
    assert_eq!(validate_persona(&limit).unwrap().chars().count(), MAX_PERSONA_CHARS);
    assert!(validate_persona(&format!("{limit}x")).is_err());
}

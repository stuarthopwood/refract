use serde::Deserialize;

use super::*;

fn raw(name: &str, methods: &[&str]) -> RawModel {
    RawModel {
        name: name.to_owned(),
        display_name: Some(format!("Name of {name}")),
        supported_generation_methods: methods.iter().map(|m| (*m).to_owned()).collect(),
    }
}

fn sample() -> Vec<RawModel> {
    vec![
        raw("models/gemini-2.5-flash", &["generateContent"]),
        raw("models/gemini-4-live", &["bidiGenerateContent"]),
        raw("models/gemini-5-live-new", &["bidiGenerateContent"]),
        raw("models/gemini-2.5-flash-tts", &["generateContent"]),
        raw("models/text-embedding-9", &["embedContent"]),
        raw("models/imagen-9", &["generateContent"]),
        raw("models/gemini-transcribe-1", &["generateContent"]),
    ]
}

fn ids(list: &GeminiModelList) -> Vec<&str> {
    list.models.iter().map(|m| m.id.as_str()).collect()
}

#[test]
fn live_keeps_only_bidi_models_and_prefers_the_flagship() {
    let list = models_for_mode(VoiceMode::Live, &sample());
    assert_eq!(ids(&list), ["gemini-4-live", "gemini-5-live-new"]);
    assert_eq!(list.default_model_id.as_deref(), Some("gemini-4-live"));
    assert_eq!(list.models[0].display_name, "Name of models/gemini-4-live");
}

#[test]
fn live_falls_back_to_the_first_model_without_the_flagship() {
    let only = [raw("models/gemini-5-live-new", &["bidiGenerateContent"])];
    let list = models_for_mode(VoiceMode::Live, &only);
    assert_eq!(list.default_model_id.as_deref(), Some("gemini-5-live-new"));
}

#[test]
fn a_newer_model_appears_with_no_code_change() {
    let mut models = sample();
    models.push(raw("models/gemini-9-live", &["bidiGenerateContent"]));
    assert!(ids(&models_for_mode(VoiceMode::Live, &models)).contains(&"gemini-9-live"));
}

#[test]
fn replies_keep_tts_models_and_dictation_drops_non_text_ones() {
    assert_eq!(
        ids(&models_for_mode(VoiceMode::Replies, &sample())),
        ["gemini-2.5-flash-tts"]
    );
    assert_eq!(
        ids(&models_for_mode(VoiceMode::Dictation, &sample())),
        ["gemini-transcribe-1"]
    );
}

#[test]
fn unsafe_ids_are_dropped_and_an_empty_list_has_no_default() {
    let models = [
        raw("models/bad id!", &["bidiGenerateContent"]),
        raw(
            &format!("models/{}", "a".repeat(129)),
            &["bidiGenerateContent"],
        ),
    ];
    let list = models_for_mode(VoiceMode::Live, &models);
    assert!(list.models.is_empty());
    assert_eq!(list.default_model_id, None);
}

#[test]
fn a_missing_display_name_falls_back_to_the_id() {
    let mut model = raw("models/x-live", &["bidiGenerateContent"]);
    model.display_name = None;
    let list = models_for_mode(VoiceMode::Live, &[model]);
    assert_eq!(list.models[0].display_name, "x-live");
}

#[test]
fn dictation_and_replies_prefer_their_flagship_even_when_it_is_not_first() {
    let models = [
        raw("models/gemini-2.5-flash", &["generateContent"]),
        raw("models/gemini-transcribe-1", &["generateContent"]),
        raw("models/gemini-2.5-flash-tts", &["generateContent"]),
        raw("models/gemini-3.8-flash-tts", &["generateContent"]),
    ];
    let dictation = models_for_mode(VoiceMode::Dictation, &models);
    assert_eq!(
        dictation.default_model_id.as_deref(),
        Some("gemini-transcribe-1")
    );
    let replies = models_for_mode(VoiceMode::Replies, &models);
    assert_eq!(
        replies.default_model_id.as_deref(),
        Some("gemini-3.8-flash-tts")
    );
}

#[test]
fn dictation_and_replies_fall_back_to_the_first_listed_model_without_the_flagship() {
    let dictation = models_for_mode(
        VoiceMode::Dictation,
        &[raw("models/gemini-3.5-transcribe", &["generateContent"])],
    );
    assert_eq!(
        dictation.default_model_id.as_deref(),
        Some("gemini-3.5-transcribe")
    );
    let replies = models_for_mode(VoiceMode::Replies, &sample());
    assert_eq!(
        replies.default_model_id.as_deref(),
        Some("gemini-2.5-flash-tts")
    );
}

#[derive(Deserialize)]
struct Recorded {
    models: Vec<RawModel>,
}

/// One real `models.list` answer: ids and methods only.
fn recorded() -> Vec<RawModel> {
    serde_json::from_str::<Recorded>(include_str!("fixtures/models_list_real.json"))
        .unwrap()
        .models
}

fn latest_ids(list: &GeminiModelList) -> Vec<&str> {
    list.models
        .iter()
        .filter(|model| model.latest)
        .map(|model| model.id.as_str())
        .collect()
}

#[test]
fn recorded_dictation_lists_only_transcribe_models_and_marks_the_newest() {
    let list = models_for_mode(VoiceMode::Dictation, &recorded());
    assert_eq!(ids(&list), ["gemini-3.5-transcribe", "gemini-transcribe-1"]);
    assert_eq!(latest_ids(&list), ["gemini-transcribe-1"]);
}

#[test]
fn recorded_live_lists_only_current_conversation_models() {
    let list = models_for_mode(VoiceMode::Live, &recorded());
    assert_eq!(ids(&list), ["gemini-4-live"]);
    assert!(latest_ids(&list).is_empty());
}

#[test]
fn recorded_general_models_are_in_neither_dictation_nor_live() {
    for mode in [VoiceMode::Dictation, VoiceMode::Live] {
        let list = models_for_mode(mode, &recorded());
        for general in ["gemini-4-neon", "gemini-3.8-flash", "gemini-2.5-flash"] {
            assert!(!ids(&list).contains(&general), "{mode:?} lists {general}");
        }
    }
}

#[test]
fn recorded_replies_list_exactly_the_tts_models() {
    let list = models_for_mode(VoiceMode::Replies, &recorded());
    assert_eq!(
        ids(&list),
        [
            "gemini-2.5-flash-preview-tts",
            "gemini-2.5-pro-preview-tts",
            "gemini-3.1-flash-tts-preview",
            "gemini-3.8-flash-tts",
            "gemini-3.8-flash-lite-tts",
        ]
    );
    assert!(latest_ids(&list).is_empty());
}

#[test]
fn live_drops_legacy_translate_and_transcribe_models_that_report_bidi() {
    let models: Vec<RawModel> = [
        "gemini-4-live",
        "gemini-3.8-live",
        "gemini-3.8-live-extended-thinking",
        "gemini-3.1-flash-live-preview",
        "gemini-2.5-flash-native-audio-preview-12-2025",
        "gemini-4-live-translate",
        "gemini-transcribe-live-1",
    ]
    .iter()
    .map(|id| raw(&format!("models/{id}"), &["bidiGenerateContent"]))
    .collect();
    assert_eq!(
        ids(&models_for_mode(VoiceMode::Live, &models)),
        ["gemini-4-live"]
    );
}

#[test]
fn the_latest_transcribe_model_is_the_newest_regardless_of_list_order() {
    let older = raw("models/gemini-3.5-transcribe", &["generateContent"]);
    let newer = raw("models/gemini-transcribe-1", &["generateContent"]);
    for models in [[older.clone(), newer.clone()], [newer, older]] {
        let list = models_for_mode(VoiceMode::Dictation, &models);
        assert_eq!(latest_ids(&list), ["gemini-transcribe-1"]);
    }
}

#[test]
fn a_key_with_no_speech_models_yields_an_empty_list_without_a_default() {
    let list = models_for_mode(
        VoiceMode::Dictation,
        &[raw("models/gemini-4-neon", &["generateContent"])],
    );
    assert!(list.models.is_empty());
    assert_eq!(list.default_model_id, None);
}

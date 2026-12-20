use super::*;
use VoiceProvider::{Gemini, Local};

#[test]
fn every_row_of_the_resolution_table() {
    let rows = [
        (Some(Gemini), true, true, Ok(Local)),
        (Some(Local), false, true, Ok(Local)),
        (None, true, true, Ok(Local)),
        (Some(Gemini), false, true, Ok(Local)),
        (Some(Local), true, false, Ok(Local)),
        (Some(Local), false, false, Ok(Local)),
        (Some(Gemini), true, false, Ok(Gemini)),
        (Some(Gemini), false, false, Err(GeminiError::MissingKey)),
        (None, true, false, Ok(Gemini)),
        (None, false, false, Ok(Local)),
    ];
    for (saved, key_set, local_once, expected) in rows {
        assert_eq!(
            resolve_provider(saved, key_set, local_once),
            expected,
            "{saved:?} key={key_set} once={local_once}"
        );
    }
}

#[test]
fn gemini_with_a_key_is_ready_whether_or_not_a_local_model_exists() {
    for model in [false, true] {
        assert_eq!(voice_readiness(Some(Gemini), true, model), Readiness::Ready);
        assert_eq!(voice_readiness(None, true, model), Readiness::Ready);
    }
}

#[test]
fn the_local_provider_is_ready_only_with_its_verified_model() {
    for (saved, key_set) in [(Some(Local), false), (Some(Local), true), (None, false)] {
        assert_eq!(
            voice_readiness(saved, key_set, false),
            Readiness::LocalModelMissing,
            "{saved:?} key={key_set}"
        );
        assert_eq!(
            voice_readiness(saved, key_set, true),
            Readiness::Ready,
            "{saved:?} key={key_set}"
        );
    }
}

#[test]
fn a_gemini_choice_without_a_key_has_its_own_reason_even_with_a_local_model() {
    for model in [false, true] {
        assert_eq!(
            voice_readiness(Some(Gemini), false, model),
            Readiness::GeminiKeyMissing
        );
    }
}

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

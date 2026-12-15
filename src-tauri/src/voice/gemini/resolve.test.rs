use std::cell::Cell;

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
fn a_client_is_built_only_for_a_gemini_result() {
    let built = Cell::new(0);
    let make = || built.set(built.get() + 1);
    assert!(client_if_gemini(None, false, false, make).unwrap().is_none());
    assert!(client_if_gemini(Some(Local), true, false, make).unwrap().is_none());
    assert!(client_if_gemini(Some(Gemini), true, true, make).unwrap().is_none());
    assert_eq!(
        client_if_gemini(Some(Gemini), false, false, make).unwrap_err(),
        GeminiError::MissingKey
    );
    assert_eq!(built.get(), 0);
    assert!(client_if_gemini(Some(Gemini), true, false, make).unwrap().is_some());
    assert_eq!(built.get(), 1);
}

use std::path::Path;

use super::*;

fn params<'a>(persona: &'a str, thinking: ThinkingLevel) -> SetupParams<'a> {
    SetupParams {
        model: "gemini-4-live",
        voice: "Orus",
        thinking,
        persona,
        resume_handle: None,
    }
}

#[test]
fn the_builder_matches_the_recorded_fixture() {
    let expected: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/setup.json")).unwrap();
    let built = serde_json::to_value(build_setup(&params("", ThinkingLevel::Minimal))).unwrap();
    assert_eq!(built, expected);
}

#[test]
fn the_persona_comes_first_then_the_tool_description() {
    let built = build_setup(&params("Be a pirate.", ThinkingLevel::Low));
    let parts = built.setup.system_instruction.parts;
    assert_eq!(parts.len(), 2);
    assert_eq!(parts[0].text, "Be a pirate.");
    assert_eq!(parts[1].text, TOOL_DESCRIPTION);
}

#[test]
fn a_blank_persona_sends_the_default() {
    for blank in ["", "   \n"] {
        let built = build_setup(&params(blank, ThinkingLevel::Minimal));
        assert_eq!(
            built.setup.system_instruction.parts[0].text,
            DEFAULT_PERSONA
        );
    }
}

#[test]
fn a_reconnect_carries_the_handle_and_a_prefixed_model_is_kept() {
    let mut reconnect = params("", ThinkingLevel::Minimal);
    reconnect.resume_handle = Some("h-1");
    reconnect.model = "models/gemini-4-live";
    let built = build_setup(&reconnect).setup;
    assert_eq!(built.session_resumption.handle.as_deref(), Some("h-1"));
    assert_eq!(built.model, "models/gemini-4-live");
}

#[test]
fn the_thinking_level_is_spelled_for_the_wire() {
    let level = |l| {
        build_setup(&params("", l))
            .setup
            .generation_config
            .thinking_config
            .thinking_level
    };
    assert_eq!(level(ThinkingLevel::Medium), "MEDIUM");
    assert_eq!(level(ThinkingLevel::High), "HIGH");
}

#[test]
fn the_tool_is_non_blocking_and_scheduling_is_minimal_only() {
    let declaration =
        &build_setup(&params("", ThinkingLevel::High)).setup.tools[0].function_declarations[0];
    assert_eq!(declaration.name, "ask_personal_agent");
    assert_eq!(declaration.behavior.as_deref(), Some("NON_BLOCKING"));
    assert_eq!(scheduling_for(ThinkingLevel::Minimal), Some("WHEN_IDLE"));
    for level in [
        ThinkingLevel::Low,
        ThinkingLevel::Medium,
        ThinkingLevel::High,
    ] {
        assert_eq!(scheduling_for(level), None);
    }
}

fn rust_files(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            rust_files(&path, out);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            out.push(path);
        }
    }
}

#[test]
fn the_default_persona_text_exists_in_one_source_file_only() {
    // Split so this file does not contain the text it hunts for.
    let needle = concat!("warm, helpful", ", gender-neutral");
    let mut files = Vec::new();
    rust_files(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut files,
    );
    let holders: Vec<_> = files
        .iter()
        .filter(|path| std::fs::read_to_string(path).is_ok_and(|text| text.contains(needle)))
        .collect();
    assert_eq!(holders.len(), 1, "{holders:?}");
    assert!(holders[0].ends_with("setup.rs"));
}

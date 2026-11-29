// Unit tests for `preinstalled::commands`.

use super::*;
use crate::preinstalled::bundled;
use crate::session::agent::NATIVE_RESERVED_COMMANDS;

fn no_claims() -> HashSet<&'static str> {
    HashSet::new()
}

/// Only the bundled commands: these tests count and index commands, and the bundled skill is not one.
fn default_manifest() -> Manifest {
    Manifest {
        version: super::super::manifest::VERSION,
        items: bundled::items()
            .into_iter()
            .filter(|i| i.kind == Kind::Command)
            .collect(),
    }
}

fn user_command(manifest: &mut Manifest, name: &str) {
    save_command(manifest, name, "Mine", "Do it.", &no_claims()).unwrap();
}

#[test]
fn a_name_must_be_lowercase_letters_digits_and_hyphens_starting_with_a_letter() {
    for good in ["readme", "a", "fix-2", "a1-b2"] {
        assert_eq!(validate_name(good, &no_claims()), Ok(()), "{good}");
    }
    for bad in ["", "Readme", "2fast", "-x", "a b", "a_b", "a/b", "é"] {
        assert!(validate_name(bad, &no_claims()).is_err(), "{bad:?}");
    }
}

#[test]
fn a_refract_reserved_name_and_switch_are_refused_with_a_reason() {
    for name in NATIVE_RESERVED_COMMANDS.iter().copied().chain(["switch"]) {
        let reason = validate_name(name, &no_claims()).unwrap_err();
        assert!(reason.contains("Refract command"), "{name}: {reason}");
    }
}

#[test]
fn a_name_the_agent_reported_as_a_builtin_is_refused() {
    let claimed = HashSet::from(["compact", "c"]);

    let reason = validate_name("compact", &claimed).unwrap_err();
    assert!(reason.contains("built-in agent command"), "{reason}");
    assert!(validate_name("c", &claimed).is_err(), "an alias counts");
    assert_eq!(validate_name("compactor", &claimed), Ok(()));
}

#[test]
fn a_prompt_may_be_exactly_4000_characters_but_not_4001() {
    assert_eq!(validate_prompt(&"a".repeat(4000)), Ok(()));
    let reason = validate_prompt(&"a".repeat(4001)).unwrap_err();
    assert!(reason.contains("4000"), "{reason}");
}

#[test]
fn the_prompt_limit_counts_characters_not_bytes() {
    assert_eq!(validate_prompt(&"é".repeat(4000)), Ok(()));
    assert!(validate_prompt(&"é".repeat(4001)).is_err());
}

#[test]
fn a_blank_prompt_is_refused() {
    assert!(validate_prompt("").is_err());
    assert!(validate_prompt("  \n\t ").is_err());
}

#[test]
fn compose_prompt_appends_text_after_one_blank_line_only_when_given() {
    assert_eq!(compose_prompt("Do it.", ""), "Do it.");
    assert_eq!(compose_prompt("Do it.", "   "), "Do it.");
    assert_eq!(compose_prompt("Do it.", "PORT-12"), "Do it.\n\nPORT-12");
}

#[test]
fn effective_marks_an_edited_default_and_not_a_user_command() {
    let mut manifest = default_manifest();
    user_command(&mut manifest, "mine");

    let fresh = effective(&manifest, &no_claims());
    assert!(fresh.iter().all(|c| !c.edited));

    save_command(
        &mut manifest,
        "readme",
        "Changed",
        "New text.",
        &no_claims(),
    )
    .unwrap();
    let edited = effective(&manifest, &no_claims());
    assert!(edited.iter().find(|c| c.name == "readme").unwrap().edited);
    assert!(!edited.iter().find(|c| c.name == "mine").unwrap().edited);
}

#[test]
fn a_name_a_builtin_later_claims_is_hidden_and_not_offered() {
    let manifest = default_manifest();
    let claimed = HashSet::from(["readme"]);

    let list = effective(&manifest, &claimed);

    let readme = list.iter().find(|c| c.name == "readme").unwrap();
    assert!(readme
        .hidden_reason
        .as_deref()
        .unwrap()
        .contains("built-in"));
    assert!(!readme.is_offered());
    assert_eq!(resolve_macro("readme", "", &list), None);
}

#[test]
fn a_hand_edited_manifest_cannot_smuggle_in_a_reserved_name() {
    let mut manifest = default_manifest();
    manifest.items[0].name = "new".to_string();

    let list = effective(&manifest, &no_claims());

    assert!(!list[0].is_offered());
}

#[test]
fn resolve_macro_sends_the_prompt_with_any_text_after_it() {
    let list = effective(&default_manifest(), &no_claims());

    let bare = resolve_macro("readme", "", &list).unwrap();
    assert!(bare.starts_with("Read the latest handoff"));
    assert_eq!(
        resolve_macro("readme", "PORT-12", &list),
        Some(format!("{bare}\n\nPORT-12"))
    );
    assert_eq!(resolve_macro("unknown", "", &list), None);
}

#[test]
fn a_disabled_command_does_not_resolve_and_enabling_restores_it() {
    let mut manifest = default_manifest();
    set_enabled(&mut manifest, "readme", false).unwrap();
    assert_eq!(
        resolve_macro("readme", "", &effective(&manifest, &no_claims())),
        None
    );

    set_enabled(&mut manifest, "readme", true).unwrap();
    assert!(resolve_macro("readme", "", &effective(&manifest, &no_claims())).is_some());
}

#[test]
fn set_enabled_refuses_an_unknown_command() {
    assert!(set_enabled(&mut default_manifest(), "nope", false).is_err());
}

#[test]
fn saving_an_existing_default_edits_it_and_keeps_its_origin() {
    let mut manifest = default_manifest();

    save_command(
        &mut manifest,
        "readme",
        " Short ",
        "My prompt.",
        &no_claims(),
    )
    .unwrap();

    assert_eq!(manifest.items.len(), 1);
    assert_eq!(manifest.items[0].origin, Origin::Default);
    assert_eq!(manifest.items[0].description, "Short");
    assert_eq!(manifest.items[0].prompt.as_deref(), Some("My prompt."));
}

#[test]
fn saving_a_new_name_adds_an_enabled_user_command() {
    let mut manifest = default_manifest();

    user_command(&mut manifest, "mine");

    let added = manifest.items.iter().find(|i| i.name == "mine").unwrap();
    assert_eq!(added.origin, Origin::User);
    assert!(added.enabled);
    assert_eq!(added.bundled_hash, "");
}

#[test]
fn saving_refuses_a_bad_name_or_prompt_and_changes_nothing() {
    let mut manifest = default_manifest();
    let before = manifest.clone();

    assert!(save_command(&mut manifest, "new", "d", "p", &no_claims()).is_err());
    assert!(save_command(&mut manifest, "Upper", "d", "p", &no_claims()).is_err());
    assert!(save_command(&mut manifest, "ok", "d", &"a".repeat(4001), &no_claims()).is_err());
    assert!(save_command(&mut manifest, "readme", "d", " ", &no_claims()).is_err());

    assert_eq!(manifest, before);
}

#[test]
fn a_default_a_builtin_later_claimed_can_still_be_edited() {
    let mut manifest = default_manifest();
    let claimed = HashSet::from(["readme"]);

    assert_eq!(
        save_command(&mut manifest, "readme", "d", "p", &claimed),
        Ok(())
    );
}

#[test]
fn reset_restores_the_bundled_prompt_and_description() {
    let mut manifest = default_manifest();
    save_command(
        &mut manifest,
        "readme",
        "Changed",
        "New text.",
        &no_claims(),
    )
    .unwrap();

    reset(&mut manifest, "readme", &bundled::items()).unwrap();

    assert_eq!(manifest, default_manifest());
    assert!(!effective(&manifest, &no_claims())[0].edited);
}

#[test]
fn reset_refuses_a_user_command_and_an_unknown_one() {
    let mut manifest = default_manifest();
    user_command(&mut manifest, "mine");

    assert!(reset(&mut manifest, "mine", &bundled::items()).is_err());
    assert!(reset(&mut manifest, "nope", &bundled::items()).is_err());
}

#[test]
fn remove_deletes_a_user_command_but_refuses_a_default() {
    let mut manifest = default_manifest();
    user_command(&mut manifest, "mine");

    remove(&mut manifest, "mine").unwrap();
    assert!(manifest.items.iter().all(|i| i.name != "mine"));

    let reason = remove(&mut manifest, "readme").unwrap_err();
    assert!(reason.contains("can't be deleted"), "{reason}");
    assert_eq!(manifest.items.len(), 1);
    assert!(remove(&mut manifest, "mine").is_err());
}

#[test]
fn a_name_may_be_64_characters_but_not_65() {
    assert_eq!(validate_name(&"a".repeat(64), &no_claims()), Ok(()));
    let reason = validate_name(&"a".repeat(65), &no_claims()).unwrap_err();
    assert!(reason.contains("64"), "{reason}");
}

#[test]
fn a_description_may_be_200_characters_but_not_201() {
    let mut manifest = default_manifest();

    assert_eq!(
        save_command(&mut manifest, "ok", &"d".repeat(200), "p", &no_claims()),
        Ok(())
    );
    let reason =
        save_command(&mut manifest, "two", &"d".repeat(201), "p", &no_claims()).unwrap_err();
    assert!(reason.contains("200"), "{reason}");
    assert!(manifest.items.iter().all(|i| i.name != "two"));
}

#[test]
fn a_manifest_holds_at_most_200_commands() {
    let mut manifest = default_manifest();
    for i in manifest.items.len()..MAX_COMMANDS {
        user_command(&mut manifest, &format!("c{i}"));
    }
    assert_eq!(manifest.items.len(), MAX_COMMANDS);

    let reason = save_command(&mut manifest, "one-more", "d", "p", &no_claims()).unwrap_err();

    assert!(reason.contains("200"), "{reason}");
    assert_eq!(manifest.items.len(), MAX_COMMANDS);
    assert_eq!(
        save_command(&mut manifest, "c5", "edited", "p", &no_claims()),
        Ok(()),
        "editing an existing command is not adding one"
    );
}

#[test]
fn a_prompt_that_opens_with_a_slash_is_refused_even_after_whitespace() {
    for prompt in ["/compact", "  /compact", "\n\t/new hello"] {
        let reason = validate_prompt(prompt).unwrap_err();
        assert!(reason.contains("start with /"), "{prompt:?}: {reason}");
    }
    assert_eq!(validate_prompt("see src/main.rs"), Ok(()));
}

#[test]
fn saving_a_slash_prompt_changes_nothing() {
    let mut manifest = default_manifest();
    let before = manifest.clone();

    assert!(save_command(&mut manifest, "readme", "d", "/compact", &no_claims()).is_err());
    assert!(save_command(&mut manifest, "fresh", "d", " /compact", &no_claims()).is_err());

    assert_eq!(manifest, before);
}

#[test]
fn a_stored_prompt_that_opens_with_a_slash_is_never_sent() {
    let mut manifest = default_manifest();
    manifest.items[0].prompt = Some("  /compact".to_string());

    let list = effective(&manifest, &no_claims());

    assert_eq!(resolve_macro("readme", "", &list), None);
}

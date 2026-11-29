// Unit tests for `preinstalled::bundled`.

use super::*;
use crate::preinstalled::commands::{validate_name, validate_prompt};
use std::collections::HashSet;

#[test]
fn readme_is_bundled_as_an_enabled_default_command() {
    let items = items();
    let readme = items
        .iter()
        .find(|i| i.name == "readme")
        .expect("readme is bundled");

    assert_eq!(readme.kind, Kind::Command);
    assert_eq!(readme.origin, Origin::Default);
    assert!(readme.enabled);
    assert_eq!(readme.description, "Read the latest handoff and continue");
    assert_eq!(
        readme.prompt.as_deref(),
        Some("Read the latest handoff and continue the work, confirming the current branch and repo state first.")
    );
    assert_eq!(readme.bundled_hash, readme.content_hash());
}

#[test]
fn every_bundled_command_passes_the_rules_a_user_command_must_meet() {
    for item in items().iter().filter(|i| i.kind == Kind::Command) {
        assert_eq!(
            validate_name(&item.name, &HashSet::new()),
            Ok(()),
            "{}",
            item.name
        );
        assert_eq!(
            validate_prompt(item.prompt.as_deref().unwrap()),
            Ok(()),
            "{}",
            item.name
        );
    }
}

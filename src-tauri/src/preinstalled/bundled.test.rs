// Unit tests for `preinstalled::bundled`.

use super::*;
use crate::preinstalled::commands::{validate_name, validate_prompt};
use crate::preinstalled::describe::{frontmatter_value, leading_block_comment};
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

#[test]
fn every_bundled_skill_has_frontmatter_naming_its_folder_and_a_description() {
    let skills: Vec<_> = BUNDLED.iter().filter(|b| b.kind == Kind::Skill).collect();
    assert!(!skills.is_empty());
    for skill in skills {
        assert_eq!(
            frontmatter_value(skill.content, "name"),
            Some(skill.name),
            "{}",
            skill.name
        );
        let description = frontmatter_value(skill.content, "description").unwrap_or_default();
        assert!(!description.is_empty(), "{}", skill.name);
    }
}

#[test]
fn the_handoff_skill_names_the_four_headings() {
    let handoff = BUNDLED
        .iter()
        .find(|b| b.name == "refract-handoff")
        .expect("refract-handoff is bundled");

    for heading in [
        "### Goal",
        "### Current state",
        "### Next step",
        "### Gotchas",
    ] {
        assert!(handoff.content.contains(heading), "{heading}");
    }
    assert!(handoff.content.contains("HANDOFF.md"));
}

#[test]
fn a_bundled_skill_is_listed_as_an_enabled_default_carrying_its_content_hash() {
    let item = items()
        .into_iter()
        .find(|i| i.kind == Kind::Skill && i.name == "refract-handoff")
        .expect("the skill is in the bundle list");

    assert!(item.enabled);
    assert_eq!(item.origin, Origin::Default);
    assert_eq!(
        item.path.as_deref(),
        Some("skills/refract-handoff/SKILL.md")
    );
    let bundled = BUNDLED
        .iter()
        .find(|b| b.name == "refract-handoff")
        .unwrap();
    assert_eq!(item.bundled_hash, file_hash(bundled.content.as_bytes()));
    assert!(!item.description.is_empty());
}

#[test]
fn every_bundled_hook_has_a_header_comment_to_describe_it() {
    let hooks: Vec<_> = BUNDLED.iter().filter(|b| b.kind == Kind::Hook).collect();
    assert!(!hooks.is_empty());
    for hook in hooks {
        assert!(
            leading_block_comment(hook.content).is_some(),
            "{} has no leading block comment",
            hook.name
        );
    }
}

#[test]
fn the_safe_delete_hook_is_an_enabled_default_described_by_its_header() {
    let hook = BUNDLED
        .iter()
        .find(|b| b.name == "refract-safe-delete")
        .expect("refract-safe-delete is bundled");
    let item = hook.to_item();

    assert_eq!(hook.kind, Kind::Hook);
    assert!(item.enabled);
    assert_eq!(item.origin, Origin::Default);
    assert_eq!(item.path.as_deref(), Some("hooks/refract-safe-delete.js"));
    assert_eq!(
        Some(item.description.clone()),
        leading_block_comment(hook.content)
    );
    assert!(
        item.description.starts_with("Blocks a bash delete"),
        "{}",
        item.description
    );
    let expected = format!(
        "{}\n{}",
        include_str!("../../resources/preinstalled/hooks/refract-safe-delete.js"),
        include_str!("../../resources/preinstalled/hooks/refract-safe-delete-git.js")
    );
    assert_eq!(hook.content, expected);
}

#[tokio::test]
async fn the_safe_delete_hook_is_enabled_in_a_fresh_manifest() {
    let dir = crate::test_scratch::path(format!("bundled-hook-{}", uuid::Uuid::new_v4()));

    let saved = crate::preinstalled::manifest::reconcile_in(&dir, &items())
        .await
        .unwrap();

    let row = saved
        .items
        .iter()
        .find(|i| i.kind == Kind::Hook && i.name == "refract-safe-delete")
        .expect("the hook is in the manifest");
    assert!(row.enabled);
    let bundled = BUNDLED
        .iter()
        .find(|b| b.name == "refract-safe-delete")
        .expect("refract-safe-delete is bundled");
    assert_eq!(
        Some(row.description.clone()),
        leading_block_comment(bundled.content)
    );
}

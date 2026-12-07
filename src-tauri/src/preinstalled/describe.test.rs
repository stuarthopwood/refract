// Unit tests for `preinstalled::describe`.

use super::*;

#[test]
fn a_hook_description_is_its_header_text_without_the_comment_gutter() {
    let hook = "/*\n * Blocks a delete.\n * Runs nothing.\n */\n\nconst x = 1\n";

    assert_eq!(describe(Kind::Hook, hook), "Blocks a delete. Runs nothing.");
}

#[test]
fn a_hook_without_a_leading_block_comment_has_no_description() {
    assert_eq!(describe(Kind::Hook, "const x = 1\n/* later */\n"), "");
    assert_eq!(describe(Kind::Hook, "// line comment\n"), "");
    assert_eq!(describe(Kind::Hook, "/* unterminated\n"), "");
    assert_eq!(describe(Kind::Hook, "/**/\ncode\n"), "");
}

#[test]
fn a_skill_description_is_its_frontmatter_value() {
    let skill = "---\nname: a\ndescription: \"Does a thing\"\n---\n/* not this */\n";

    assert_eq!(describe(Kind::Skill, skill), "Does a thing");
    assert_eq!(describe(Kind::Skill, "no frontmatter\n"), "");
}

#[test]
fn a_command_has_no_file_to_describe() {
    assert_eq!(describe(Kind::Command, "/* header */"), "");
}

#[test]
fn frontmatter_value_ignores_a_key_outside_the_leading_block() {
    let text = "---\nname: a\n---\ndescription: later\n";
    assert_eq!(frontmatter_value(text, "name"), Some("a"));
    assert_eq!(frontmatter_value(text, "description"), None);
    assert_eq!(frontmatter_value("name: a\n", "name"), None);
}

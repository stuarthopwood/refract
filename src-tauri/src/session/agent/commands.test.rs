// Unit tests for `session::agent::commands`.

use super::*;

#[test]
fn parse_slash_command_bare_name() {
    assert_eq!(
        parse_slash_command("/new"),
        Some(("new".to_string(), String::new()))
    );
}

#[test]
fn parse_slash_command_with_arguments() {
    assert_eq!(
        parse_slash_command("/rename foo bar"),
        Some(("rename".to_string(), "foo bar".to_string()))
    );
}

#[test]
fn parse_slash_command_trims_leading_whitespace_and_trailing_rest() {
    assert_eq!(
        parse_slash_command("   /foo   bar  "),
        Some(("foo".to_string(), "bar".to_string()))
    );
}

#[test]
fn parse_slash_command_none_for_ordinary_text() {
    assert_eq!(parse_slash_command("not a command"), None);
}

#[test]
fn parse_slash_command_none_for_a_bare_slash() {
    assert_eq!(parse_slash_command("/"), None);
    assert_eq!(parse_slash_command("/   "), None);
}

#[test]
fn is_builtin_source_table() {
    assert!(
        is_builtin_source(None),
        "missing source fails closed to builtin-restricted"
    );
    assert!(is_builtin_source(Some("builtin")));
    assert!(is_builtin_source(Some("native")));
    assert!(
        is_builtin_source(Some("some-future-value")),
        "unprobed values fail closed too"
    );
    assert!(!is_builtin_source(Some("file")));
    assert!(!is_builtin_source(Some("skill")));
    assert!(!is_builtin_source(Some("extension")));
    assert!(!is_builtin_source(Some("custom")));
}

#[test]
fn filter_supported_commands_always_prepends_native_built_commands() {
    let out = filter_supported_commands(&[], &[]);
    let names: Vec<&str> = out
        .iter()
        .filter_map(|c| c.get("name").and_then(Value::as_str))
        .collect();
    assert!(names.contains(&"new"));
    assert!(names.contains(&"btw"));
    assert_eq!(out[0].get("source").and_then(Value::as_str), Some("native"));
}

#[test]
fn the_new_command_stays_reserved_and_says_a_first_message_may_follow() {
    assert!(NATIVE_RESERVED_COMMANDS.contains(&"new"));
    let out = filter_supported_commands(&[], &[]);
    let new = out
        .iter()
        .find(|c| c.get("name").and_then(Value::as_str) == Some("new"))
        .expect("new is in the menu");
    let description = new.get("description").and_then(Value::as_str).unwrap();
    assert!(description.contains("message after /new"), "{description}");
}

#[test]
fn goal_is_a_native_reserved_command_listed_in_the_menu() {
    assert!(NATIVE_RESERVED_COMMANDS.contains(&"goal"));
    let out = filter_supported_commands(&[], &[]);
    let goal = out
        .iter()
        .find(|c| c.get("name").and_then(Value::as_str) == Some("goal"))
        .expect("goal is in the menu");
    assert_eq!(goal.get("source").and_then(Value::as_str), Some("native"));
}

#[test]
fn director_is_a_native_reserved_command_with_its_menu_description() {
    assert!(NATIVE_RESERVED_COMMANDS.contains(&"director"));
    let out = filter_supported_commands(&[], &[]);
    let director = out
        .iter()
        .find(|c| c.get("name").and_then(Value::as_str) == Some("director"))
        .expect("director is in the menu");
    assert_eq!(
        director.get("source").and_then(Value::as_str),
        Some("native")
    );
    assert_eq!(
        director.get("description").and_then(Value::as_str),
        Some("Switch to a read-only Director that delegates to Staff")
    );
}

#[test]
fn filter_supported_commands_drops_an_unverified_builtin() {
    let raw = vec![json!({ "name": "ratchet", "source": "builtin" })];
    let out = filter_supported_commands(&raw, &[]);
    assert!(out
        .iter()
        .all(|c| c.get("name").and_then(Value::as_str) != Some("ratchet")));
}

#[test]
fn filter_supported_commands_prunes_a_verified_builtins_subcommands() {
    let raw = vec![json!({
        "name": "session",
        "source": "builtin",
        "subcommands": [
            { "name": "info" },
            { "name": "copy" }, // not in the verified table
        ]
    })];
    let out = filter_supported_commands(&raw, &[]);
    let session = out
        .iter()
        .find(|c| c.get("name").and_then(Value::as_str) == Some("session"))
        .expect("session listed");
    let subs: Vec<&str> = session
        .get("subcommands")
        .and_then(Value::as_array)
        .unwrap()
        .iter()
        .filter_map(|s| s.get("name").and_then(Value::as_str))
        .collect();
    assert_eq!(subs, vec!["info"]);
}

#[test]
fn filter_supported_commands_passes_through_a_file_sourced_command_unpruned() {
    let raw = vec![json!({
        "name": "check-build",
        "source": "file",
        "description": "Run the project build check",
        "subcommands": [{ "name": "whatever-unverified" }]
    })];
    let out = filter_supported_commands(&raw, &[]);
    let found = out
        .iter()
        .find(|c| c.get("name").and_then(Value::as_str) == Some("check-build"))
        .expect("file command listed");
    let subs = found.get("subcommands").and_then(Value::as_array).unwrap();
    assert_eq!(subs.len(), 1, "a file-sourced command is never pruned");
}

#[test]
fn filter_supported_commands_passes_through_a_skill_sourced_command() {
    let raw = vec![json!({ "name": "skill:my-skill", "source": "skill" })];
    let out = filter_supported_commands(&raw, &[]);
    assert!(out
        .iter()
        .any(|c| c.get("name").and_then(Value::as_str) == Some("skill:my-skill")));
}

#[test]
fn filter_supported_commands_passes_through_extension_and_custom_commands_unchanged() {
    for source in ["extension", "custom"] {
        let command = json!({
            "name": "skippy-banter",
            "source": source,
            "description": "Trade insults",
            "aliases": ["banter"],
        });
        let out = filter_supported_commands(std::slice::from_ref(&command), &[]);
        let found = out
            .iter()
            .find(|c| c.get("name").and_then(Value::as_str) == Some("skippy-banter"))
            .unwrap_or_else(|| panic!("{source} command listed"));
        assert_eq!(
            found, &command,
            "{source} descriptor must pass through unchanged"
        );
    }
}

#[test]
fn filter_supported_commands_drops_an_extension_command_shadowing_a_builtin_name() {
    let raw = vec![
        json!({ "name": "model", "source": "builtin" }),
        json!({ "name": "model", "source": "extension" }),
        json!({ "name": "skippy-banter", "source": "extension" }),
    ];
    let out = filter_supported_commands(&raw, &[]);
    assert!(
        !out.iter().any(|c| {
            c.get("name").and_then(Value::as_str) == Some("model")
                && c.get("source").and_then(Value::as_str) == Some("extension")
        }),
        "an extension command shadowing a builtin must not survive: {out:?}"
    );
    assert!(
        out.iter()
            .any(|c| c.get("name").and_then(Value::as_str) == Some("skippy-banter")),
        "a non-colliding extension command must survive: {out:?}"
    );
}

#[test]
fn filter_supported_commands_drops_an_extension_command_whose_alias_is_a_builtin_name() {
    let raw = vec![
        json!({ "name": "model", "source": "builtin" }),
        json!({ "name": "skippy-banter", "source": "extension", "aliases": ["model"] }),
    ];
    let out = filter_supported_commands(&raw, &[]);
    assert!(
        !out.iter()
            .any(|c| c.get("name").and_then(Value::as_str) == Some("skippy-banter")),
        "an extension command aliasing a builtin name must be dropped: {out:?}"
    );
}

fn builtin(name: &str, subcommands: &[&str]) -> Value {
    json!({
        "name": name,
        "source": "builtin",
        "subcommands": subcommands.iter().map(|s| json!({ "name": s })).collect::<Vec<_>>(),
    })
}

fn file_command(name: &str) -> Value {
    json!({ "name": name, "source": "file" })
}

#[test]
fn classify_unknown_name() {
    let commands = vec![builtin("usage", &["show"])];
    assert!(matches!(
        classify_slash_invocation("nonexistent", "", &commands),
        SlashInvocationClassification::UnknownCommand
    ));
}

#[test]
fn classify_builtin_bare_name_is_supported() {
    let commands = vec![builtin("usage", &["show"])];
    assert!(matches!(
        classify_slash_invocation("usage", "", &commands),
        SlashInvocationClassification::Supported
    ));
}

#[test]
fn classify_builtin_verified_subcommand_is_supported() {
    let commands = vec![builtin("usage", &["show"])];
    assert!(matches!(
        classify_slash_invocation("usage", "show", &commands),
        SlashInvocationClassification::Supported
    ));
}

#[test]
fn classify_builtin_unverified_subcommand_is_refused() {
    let commands = vec![builtin("usage", &["show"])];
    assert!(matches!(
        classify_slash_invocation("usage", "nonsense", &commands),
        SlashInvocationClassification::UnsupportedArguments
    ));
}

#[test]
fn classify_builtin_trailing_extra_text_is_refused() {
    let commands = vec![builtin("usage", &["show"])];
    assert!(matches!(
        classify_slash_invocation("usage", "show extra", &commands),
        SlashInvocationClassification::UnsupportedArguments
    ));
}

#[test]
fn classify_file_sourced_command_runs_with_free_form_arguments() {
    let commands = vec![file_command("check-build")];
    assert!(matches!(
        classify_slash_invocation("check-build", "any free text at all", &commands),
        SlashInvocationClassification::Supported
    ));
}

#[test]
fn classify_matches_an_alias() {
    let mut command = builtin("model", &[]);
    command["aliases"] = json!(["models"]);
    let commands = vec![command];
    assert!(matches!(
        classify_slash_invocation("models", "", &commands),
        SlashInvocationClassification::Supported
    ));
}

/// A file command sharing a builtin's name keeps the builtin's argument rules.
#[test]
fn classify_a_file_command_shadowing_a_builtin_name_stays_builtin_restricted() {
    let commands = vec![
        file_command("session"), // listed first: a naive `.find()` would pick this one
        builtin("session", &["info"]),
    ];
    // Bare name: still supported either way.
    assert!(matches!(
        classify_slash_invocation("session", "", &commands),
        SlashInvocationClassification::Supported
    ));
    // The builtin's own verified subcommand: still supported.
    assert!(matches!(
        classify_slash_invocation("session", "info", &commands),
        SlashInvocationClassification::Supported
    ));
    // Free-form text that is not the builtin's verified subcommand must be refused.
    assert!(matches!(
        classify_slash_invocation("session", "delete", &commands),
        SlashInvocationClassification::UnsupportedArguments
    ));
}

#[test]
fn classify_a_file_command_shadowing_a_builtin_via_alias_stays_builtin_restricted() {
    let mut builtin_cmd = builtin("model", &[]);
    builtin_cmd["aliases"] = json!(["models"]);
    let commands = vec![file_command("models"), builtin_cmd];
    assert!(matches!(
        classify_slash_invocation("models", "unexpected argument", &commands),
        SlashInvocationClassification::UnsupportedArguments
    ));
}

#[test]
fn classify_a_skill_sourced_command_runs_with_free_form_arguments() {
    let commands = vec![json!({ "name": "skill:my-skill", "source": "skill" })];
    assert!(matches!(
        classify_slash_invocation("skill:my-skill", "arg1 arg2", &commands),
        SlashInvocationClassification::Supported
    ));
}

#[test]
fn classify_an_extension_sourced_command_runs_with_free_form_arguments() {
    let commands = vec![json!({ "name": "skippy-banter", "source": "extension" })];
    assert!(matches!(
        classify_slash_invocation("skippy-banter", "status", &commands),
        SlashInvocationClassification::Supported
    ));
}

#[test]
fn classify_a_custom_sourced_command_runs_with_free_form_arguments() {
    let commands = vec![json!({ "name": "my-custom", "source": "custom" })];
    assert!(matches!(
        classify_slash_invocation("my-custom", "any free text", &commands),
        SlashInvocationClassification::Supported
    ));
}

#[test]
fn classify_an_extension_command_absent_from_the_list_is_unknown() {
    let commands = vec![builtin("usage", &["show"])];
    assert!(matches!(
        classify_slash_invocation("skippy-banter", "status", &commands),
        SlashInvocationClassification::UnknownCommand
    ));
}

#[test]
fn classify_a_descriptor_with_no_source_field_fails_closed_to_builtin_restricted() {
    // No `source` key at all is treated like `source:"builtin"` with no verified subcommands.
    let commands = vec![json!({ "name": "mystery" })];
    assert!(matches!(
        classify_slash_invocation("mystery", "", &commands),
        SlashInvocationClassification::Supported
    ));
    assert!(matches!(
        classify_slash_invocation("mystery", "anything", &commands),
        SlashInvocationClassification::UnsupportedArguments
    ));
}

/// A builtin dropped by the allow-list filter must still shadow a same-named file command.
#[test]
fn raw_to_filter_to_classify_a_file_command_cannot_assume_a_hidden_builtins_name() {
    let raw = vec![
        json!({ "name": "model", "source": "builtin" }), // never allow-listed (not in SUPPORTED_OMP_COMMANDS)
        json!({ "name": "model", "source": "file", "description": "a user command named model" }),
    ];
    let filtered = filter_supported_commands(&raw, &[]);
    // The file command sharing a hidden builtin's name must also stay absent.
    assert!(
        !filtered
            .iter()
            .any(|c| c.get("name").and_then(Value::as_str) == Some("model")),
        "a file command sharing a hidden builtin's name must never survive filtering: {filtered:?}"
    );
    assert!(matches!(
        classify_slash_invocation("model", "anything", &filtered),
        SlashInvocationClassification::UnknownCommand
    ));
}

#[test]
fn raw_to_filter_to_classify_a_file_command_cannot_assume_a_hidden_builtins_alias() {
    let raw = vec![
        json!({ "name": "ratchet", "aliases": ["rt"], "source": "builtin" }), // hidden (starts-agent-turn class, never allow-listed)
        json!({ "name": "rt", "source": "file", "description": "a user command aliased to rt" }),
    ];
    let filtered = filter_supported_commands(&raw, &[]);
    assert!(
        !filtered.iter().any(|c| c.get("name").and_then(Value::as_str) == Some("rt")),
        "a file command colliding with a hidden builtin's ALIAS must never survive filtering: {filtered:?}"
    );
    assert!(matches!(
        classify_slash_invocation("rt", "anything", &filtered),
        SlashInvocationClassification::UnknownCommand
    ));
}

#[test]
fn filter_supported_commands_keeps_a_file_command_with_no_real_collision() {
    let raw = vec![
        json!({ "name": "model", "source": "builtin" }),
        json!({ "name": "check-build", "source": "file" }), // a genuinely different name
    ];
    let filtered = filter_supported_commands(&raw, &[]);
    assert!(filtered
        .iter()
        .any(|c| c.get("name").and_then(Value::as_str) == Some("check-build")));
}

/// Native reserved commands (`plan`, `resume`, ...) must never be listed as file commands.
#[test]
fn filter_supported_commands_drops_a_file_command_named_after_a_reserved_native_command() {
    let raw = vec![
        json!({ "name": "plan", "source": "file", "description": "a user command named plan" }),
        json!({ "name": "resume", "aliases": ["res"], "source": "skill" }),
    ];
    let filtered = filter_supported_commands(&raw, &[]);
    assert!(
        !filtered
            .iter()
            .any(|c| c.get("name").and_then(Value::as_str) == Some("plan")),
        "a file command named `plan` must never be listed: {filtered:?}"
    );
    assert!(
        !filtered
            .iter()
            .any(|c| c.get("name").and_then(Value::as_str) == Some("resume")),
        "a skill command named `resume` must never be listed: {filtered:?}"
    );
}

const REMOTE_ACCESS_COMMANDS: [&str; 3] = ["collab", "join", "leave"];

/// Remote access (#1639): never listed, even when omp advertises the command or a file claims the name.
#[test]
fn the_remote_access_commands_are_never_listed_when_omp_advertises_them() {
    let mut raw: Vec<Value> = REMOTE_ACCESS_COMMANDS
        .iter()
        .flat_map(|name| [builtin(name, &["view"]), file_command(name)])
        .collect();
    raw.push(json!({ "name": "elsewhere", "aliases": ["collab"], "source": "skill" }));
    let macros: Vec<EffectiveCommand> = REMOTE_ACCESS_COMMANDS
        .iter()
        .map(|name| macro_command(name, true))
        .collect();
    let filtered = filter_supported_commands(&raw, &macros);
    for name in REMOTE_ACCESS_COMMANDS {
        assert!(is_refract_reserved(name), "{name} must be reserved");
        assert!(named(&filtered, name).is_empty(), "{name} was listed");
    }
    assert!(named(&filtered, "elsewhere").is_empty());
}

#[test]
fn a_macro_named_after_a_remote_access_command_is_refused_on_save() {
    for name in REMOTE_ACCESS_COMMANDS {
        let refusal =
            crate::preinstalled::commands::validate_name(name, &std::collections::HashSet::new());
        assert!(refusal.is_err(), "/{name} must not be savable as a macro");
    }
}

fn macro_command(name: &str, enabled: bool) -> EffectiveCommand {
    EffectiveCommand {
        name: name.to_string(),
        description: format!("{name} macro"),
        prompt: "Do it.".to_string(),
        enabled,
        edited: false,
        origin: crate::preinstalled::manifest::Origin::Default,
        hidden_reason: None,
    }
}

fn named<'a>(list: &'a [Value], name: &str) -> Vec<&'a Value> {
    list.iter()
        .filter(|c| c.get("name").and_then(Value::as_str) == Some(name))
        .collect()
}

#[test]
fn a_pre_installed_command_is_listed_with_its_source_and_description() {
    let out = filter_supported_commands(&[], &[macro_command("readme", true)]);

    let listed = named(&out, "readme");
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0]["source"], "preinstalled");
    assert_eq!(listed[0]["description"], "readme macro");
    assert_eq!(
        out.last().unwrap()["name"],
        "readme",
        "after the native entries"
    );
}

#[test]
fn a_disabled_pre_installed_command_is_not_listed() {
    let out = filter_supported_commands(&[], &[macro_command("readme", false)]);

    assert!(named(&out, "readme").is_empty());
}

#[test]
fn a_pre_installed_command_is_not_listed_under_a_name_a_builtin_holds() {
    let raw = vec![
        json!({ "name": "ratchet", "aliases": ["rt"], "source": "builtin" }),
        json!({ "name": "session", "source": "builtin" }),
    ];
    let macros = [
        macro_command("ratchet", true),
        macro_command("rt", true),
        macro_command("session", true),
        macro_command("switch", true),
        macro_command("new", true),
    ];

    let out = filter_supported_commands(&raw, &macros);

    for name in ["ratchet", "rt", "switch", "new"] {
        assert!(
            named(&out, name)
                .iter()
                .all(|c| c["source"] != "preinstalled"),
            "{name}"
        );
    }
    let session = named(&out, "session");
    assert_eq!(session.len(), 1, "the builtin stays");
    assert_ne!(session[0]["source"], "preinstalled");
}

#[test]
fn a_pre_installed_command_replaces_a_file_or_skill_command_of_the_same_name() {
    let raw = vec![
        json!({ "name": "readme", "source": "file", "description": "from a file" }),
        json!({ "name": "readme", "source": "skill", "description": "from a skill" }),
        json!({ "name": "other", "source": "file" }),
    ];

    let out = filter_supported_commands(&raw, &[macro_command("readme", true)]);

    let readme = named(&out, "readme");
    assert_eq!(readme.len(), 1);
    assert_eq!(readme[0]["source"], "preinstalled");
    assert_eq!(named(&out, "other").len(), 1);
}

#[test]
fn a_disabled_pre_installed_command_leaves_a_file_command_of_its_name_alone() {
    let raw = vec![json!({ "name": "readme", "source": "file" })];

    let out = filter_supported_commands(&raw, &[macro_command("readme", false)]);

    assert_eq!(named(&out, "readme")[0]["source"], "file");
}

#[test]
fn no_pre_installed_commands_leaves_the_list_as_it_was() {
    let raw = vec![
        json!({ "name": "readme", "source": "file" }),
        json!({ "name": "session", "source": "builtin", "subcommands": [{ "name": "info" }] }),
    ];

    let out = filter_supported_commands(&raw, &[]);

    assert_eq!(
        out.iter().filter(|c| c["source"] == "preinstalled").count(),
        0
    );
    assert_eq!(named(&out, "readme").len(), 1);
    assert_eq!(named(&out, "session").len(), 1);
}

#[test]
fn builtin_claimed_names_collects_names_and_aliases_of_builtins_only() {
    let raw = vec![
        json!({ "name": "ratchet", "aliases": ["rt"], "source": "builtin" }),
        json!({ "name": "check-build", "aliases": ["cb"], "source": "file" }),
    ];

    let claimed = builtin_claimed_names(&raw);

    assert_eq!(claimed, std::collections::HashSet::from(["ratchet", "rt"]));
}

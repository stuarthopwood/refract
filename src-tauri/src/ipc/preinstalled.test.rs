// Tests for `preinstalled.rs`: the five channels, their refusals, and the re-filter of open agents.

use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

async fn make_state(label: &str) -> AppState {
    let dir = crate::test_scratch::path(format!(
        "refract-ipc-preinstalled-{label}-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = RegistryStore::open(&dir).await.expect("open registry");
    let settings = SettingsStore::open(&dir).await.expect("open settings");
    let registry = Arc::new(AsyncMutex::new(registry));
    let settings = Arc::new(AsyncMutex::new(settings));
    let app_handle: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle,
        session_manager,
    }
}

async fn call(state: &AppState, channel: &str, args: Vec<Value>) -> Value {
    let mut dispatcher = Dispatcher::new();
    register(&mut dispatcher);
    dispatcher.dispatch(channel, state.clone(), args).await
}

fn names(envelope: &Value) -> Vec<String> {
    envelope["value"]
        .as_array()
        .expect("a list")
        .iter()
        .map(|c| c["name"].as_str().unwrap().to_string())
        .collect()
}

/// The row called `name`, so a test does not depend on where it sits in the list.
fn row<'a>(envelope: &'a Value, name: &str) -> &'a Value {
    envelope["value"]
        .as_array()
        .expect("a list")
        .iter()
        .find(|c| c["name"] == name)
        .unwrap_or_else(|| panic!("no row named {name}"))
}

fn save_args(name: &str, prompt: &str) -> Vec<Value> {
    vec![json!({ "name": name, "description": "A macro", "prompt": prompt })]
}

#[tokio::test]
async fn list_offers_the_bundled_readme_marked_as_a_default() {
    let state = make_state("list").await;

    let envelope = call(&state, "preinstalled.commands.list", vec![]).await;

    assert_eq!(envelope["ok"], true);
    let readme = row(&envelope, "readme");
    assert_eq!(readme["origin"], "default");
    assert_eq!(readme["enabled"], true);
    assert_eq!(readme["edited"], false);
}

#[tokio::test]
async fn save_adds_a_user_command_and_returns_the_whole_list() {
    let state = make_state("save").await;

    let envelope = call(
        &state,
        "preinstalled.commands.save",
        save_args("standup", "Go."),
    )
    .await;

    assert_eq!(names(&envelope), ["readme", "standup"]);
    assert_eq!(row(&envelope, "standup")["origin"], "user");
}

#[tokio::test]
async fn save_of_a_default_marks_it_edited_and_reset_restores_it() {
    let state = make_state("edit-reset").await;

    let saved = call(
        &state,
        "preinstalled.commands.save",
        save_args("readme", "Mine."),
    )
    .await;
    assert_eq!(row(&saved, "readme")["edited"], true);
    let reset = call(&state, "preinstalled.commands.reset", vec![json!("readme")]).await;

    assert_eq!(row(&reset, "readme")["edited"], false);
}

#[tokio::test]
async fn save_refusals_carry_the_reason_and_write_nothing() {
    let long_name = "a".repeat(65);
    let long_prompt = "p".repeat(4001);
    let cases = [
        ("new", "Go.", "is a Refract command"),
        ("switch", "Go.", "is a Refract command"),
        ("Standup", "Go.", "lowercase letter"),
        (long_name.as_str(), "Go.", "at most 64 characters"),
        ("standup", long_prompt.as_str(), "longer than 4000"),
        ("standup", "/compact", "can't start with /"),
        ("standup", "  ", "can't be empty"),
    ];

    for (name, prompt, reason) in cases {
        let state = make_state("refused").await;

        let envelope = call(
            &state,
            "preinstalled.commands.save",
            save_args(name, prompt),
        )
        .await;

        assert_eq!(envelope["ok"], false, "{name}");
        assert_eq!(envelope["error"]["code"], "invalid-argument", "{name}");
        let message = envelope["error"]["message"].as_str().unwrap();
        assert!(message.contains(reason), "{name}: {message}");
        let list = call(&state, "preinstalled.commands.list", vec![]).await;
        assert_eq!(names(&list), ["readme"], "{name}");
    }
}

#[tokio::test]
async fn malformed_arguments_are_invalid_arguments() {
    let state = make_state("malformed").await;
    let cases: [(&str, Vec<Value>); 6] = [
        ("preinstalled.commands.save", vec![]),
        ("preinstalled.commands.save", vec![json!("standup")]),
        (
            "preinstalled.commands.setEnabled",
            vec![json!("readme"), json!("false")],
        ),
        ("preinstalled.commands.setEnabled", vec![json!("readme")]),
        ("preinstalled.commands.reset", vec![]),
        ("preinstalled.commands.remove", vec![json!(7)]),
    ];

    for (channel, args) in cases {
        let envelope = call(&state, channel, args.clone()).await;

        assert_eq!(envelope["ok"], false, "{channel} {args:?}");
        assert_eq!(
            envelope["error"]["code"], "invalid-argument",
            "{channel} {args:?}"
        );
    }
    let list = call(&state, "preinstalled.commands.list", vec![]).await;
    assert_eq!(envelope_enabled(&list), [true]);
}

fn envelope_enabled(envelope: &Value) -> Vec<bool> {
    envelope["value"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["enabled"].as_bool().unwrap())
        .collect()
}

#[tokio::test]
async fn list_reports_why_a_builtin_hides_a_command() {
    let state = make_state("hidden").await;
    state
        .session_manager
        .get_or_create_agent("s1")
        .report_commands_for_test(vec![json!({ "name": "readme", "source": "builtin" })])
        .await;

    let envelope = call(&state, "preinstalled.commands.list", vec![]).await;

    let reason = row(&envelope, "readme")["hiddenReason"].as_str().unwrap();
    assert!(reason.contains("built-in"), "{reason}");
}

#[tokio::test]
async fn save_with_a_missing_field_is_an_invalid_argument() {
    let state = make_state("missing-field").await;

    let envelope = call(
        &state,
        "preinstalled.commands.save",
        vec![json!({ "name": "standup" })],
    )
    .await;

    assert_eq!(envelope["error"]["code"], "invalid-argument");
}

#[tokio::test]
async fn set_enabled_turns_a_command_off_and_on() {
    let state = make_state("toggle").await;

    let off = call(
        &state,
        "preinstalled.commands.setEnabled",
        vec![json!("readme"), json!(false)],
    )
    .await;
    let on = call(
        &state,
        "preinstalled.commands.setEnabled",
        vec![json!("readme"), json!(true)],
    )
    .await;

    assert_eq!(row(&off, "readme")["enabled"], false);
    assert_eq!(row(&on, "readme")["enabled"], true);
}

#[tokio::test]
async fn remove_deletes_a_user_command_but_refuses_a_default() {
    let state = make_state("remove").await;
    call(
        &state,
        "preinstalled.commands.save",
        save_args("standup", "Go."),
    )
    .await;

    let refused = call(
        &state,
        "preinstalled.commands.remove",
        vec![json!("readme")],
    )
    .await;
    let removed = call(
        &state,
        "preinstalled.commands.remove",
        vec![json!("standup")],
    )
    .await;

    assert_eq!(refused["error"]["code"], "invalid-argument");
    assert_eq!(names(&removed), ["readme"]);
}

#[tokio::test]
async fn an_unreadable_manifest_is_reported_and_left_unchanged() {
    let state = make_state("unreadable").await;
    let file = state.data_dir.join("preinstalled").join("manifest.json");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, b"{ not json").unwrap();

    let listed = call(&state, "preinstalled.commands.list", vec![]).await;
    let saved = call(
        &state,
        "preinstalled.commands.save",
        save_args("standup", "Go."),
    )
    .await;

    assert_eq!(listed["error"]["code"], "preinstalled-unavailable");
    assert_eq!(saved["error"]["code"], "preinstalled-unavailable");
    assert_eq!(std::fs::read(&file).unwrap(), b"{ not json");
}

#[tokio::test]
async fn a_name_an_open_agent_reports_as_a_builtin_is_refused() {
    let state = make_state("claimed").await;
    state
        .session_manager
        .get_or_create_agent("s1")
        .report_commands_for_test(vec![json!({ "name": "standup", "source": "builtin" })])
        .await;

    let envelope = call(
        &state,
        "preinstalled.commands.save",
        save_args("standup", "Go."),
    )
    .await;

    assert_eq!(envelope["error"]["code"], "invalid-argument");
}

#[tokio::test]
async fn a_mutation_re_filters_the_list_of_an_open_agent() {
    let state = make_state("refresh").await;
    let agent = state.session_manager.get_or_create_agent("s1");
    agent
        .report_commands_for_test(vec![json!({ "name": "review", "source": "file" })])
        .await;

    call(
        &state,
        "preinstalled.commands.save",
        save_args("standup", "Go."),
    )
    .await;

    let offered = agent.available_commands().await;
    let macro_entry = offered.iter().find(|c| c["name"] == "standup").unwrap();
    assert_eq!(macro_entry["source"], "preinstalled");
    call(
        &state,
        "preinstalled.commands.setEnabled",
        vec![json!("standup"), json!(false)],
    )
    .await;
    let offered = agent.available_commands().await;
    assert!(!offered.iter().any(|c| c["name"] == "standup"));
}

#[tokio::test]
async fn items_list_installs_and_offers_the_bundled_handoff_skill() {
    let state = make_state("items-list").await;

    let envelope = call(&state, "preinstalled.items.list", vec![]).await;

    assert_eq!(envelope["ok"], true);
    let skill = envelope["value"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["name"] == "refract-handoff")
        .expect("the bundled skill is listed");
    assert_eq!(skill["kind"], "skill");
    assert_eq!(skill["enabled"], true);
    assert_eq!(skill["edited"], false);
    assert!(std::path::Path::new(skill["path"].as_str().unwrap()).is_file());
}

#[tokio::test]
async fn items_set_enabled_flips_the_flag_and_leaves_the_file_alone() {
    let state = make_state("items-toggle").await;
    let listed = call(&state, "preinstalled.items.list", vec![]).await;
    let path = row(&listed, "refract-handoff")["path"]
        .as_str()
        .unwrap()
        .to_string();
    let before = std::fs::read(&path).unwrap();

    let off = call(
        &state,
        "preinstalled.items.setEnabled",
        vec![json!("skill"), json!("refract-handoff"), json!(false)],
    )
    .await;

    assert_eq!(row(&off, "refract-handoff")["enabled"], false);
    assert_eq!(std::fs::read(&path).unwrap(), before);
}

#[tokio::test]
async fn items_set_enabled_refuses_a_command_an_unknown_name_and_missing_arguments() {
    let state = make_state("items-refuse").await;

    for args in [
        vec![json!("command"), json!("readme"), json!(false)],
        vec![json!("skill"), json!("absent"), json!(false)],
        vec![json!("skill")],
    ] {
        let envelope = call(&state, "preinstalled.items.setEnabled", args).await;
        assert_eq!(envelope["ok"], false, "{envelope}");
    }
}

#[tokio::test]
async fn items_reset_restores_an_edited_skill_and_clears_edited() {
    let state = make_state("items-reset").await;
    let listed = call(&state, "preinstalled.items.list", vec![]).await;
    let path = std::path::PathBuf::from(row(&listed, "refract-handoff")["path"].as_str().unwrap());
    let bundle = std::fs::read(&path).unwrap();
    std::fs::write(&path, b"my own handoff skill\n").unwrap();
    let edited = call(&state, "preinstalled.items.list", vec![]).await;
    assert_eq!(row(&edited, "refract-handoff")["edited"], true);

    let reset = call(
        &state,
        "preinstalled.items.reset",
        vec![json!("skill"), json!("refract-handoff")],
    )
    .await;

    assert_eq!(reset["ok"], true, "{reset}");
    assert_eq!(row(&reset, "refract-handoff")["edited"], false);
    assert_eq!(std::fs::read(&path).unwrap(), bundle);
}

#[tokio::test]
async fn items_reset_refuses_a_command_an_unknown_name_and_missing_arguments() {
    let state = make_state("items-reset-refuse").await;

    for args in [
        vec![json!("command"), json!("readme")],
        vec![json!("skill"), json!("absent")],
        vec![json!("hook"), json!("../escape")],
        vec![json!("skill")],
    ] {
        let envelope = call(&state, "preinstalled.items.reset", args).await;
        assert_eq!(envelope["ok"], false, "{envelope}");
    }
}

#[tokio::test]
async fn items_list_adds_the_developers_own_skills_and_hooks_without_an_enabled_flag() {
    let state = make_state("items-user").await;
    let agent = crate::test_scratch::path("refract-ipc-agent");
    let skill = agent.join("skills").join("mine").join("SKILL.md");
    std::fs::create_dir_all(skill.parent().unwrap()).unwrap();
    std::fs::write(&skill, "---\nname: mine\ndescription: My own\n---\n").unwrap();
    std::fs::create_dir_all(agent.join("hooks")).unwrap();
    std::fs::write(agent.join("hooks").join("mine.js"), "// My hook.\n").unwrap();

    let value = items_wire_in(&state, Some(&agent)).await.expect("listed");
    let envelope = json!({ "value": value });

    let mine = row(&envelope, "mine");
    assert_eq!(mine["origin"], "user");
    assert_eq!(mine["kind"], "skill");
    assert_eq!(mine["description"], "My own");
    assert_eq!(mine["path"], skill.to_string_lossy().as_ref());
    assert_eq!(mine["edited"], false);
    assert!(mine["clash"].is_null());
    assert!(mine.get("enabled").is_none());
    assert_eq!(row(&envelope, "refract-handoff")["origin"], "default");
    let kinds: Vec<_> = envelope["value"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| (r["kind"].as_str().unwrap(), r["origin"].as_str().unwrap()))
        .collect();
    assert_eq!(
        kinds,
        [
            ("skill", "default"),
            ("hook", "default"),
            ("skill", "user"),
            ("hook", "user")
        ]
    );
}

#[tokio::test]
async fn an_item_path_is_found_by_kind_origin_and_name_and_unknowns_are_not_found() {
    let state = make_state("items-open").await;
    let agent = crate::test_scratch::path("refract-ipc-open-agent");
    let hook = agent.join("hooks").join("mine.js");
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    std::fs::write(&hook, "// My hook.\n").unwrap();
    let find = |kind, origin, name: &'static str| {
        let (state, agent) = (state.clone(), agent.clone());
        async move { item_path_in(&state, Some(&agent), kind, origin, name).await }
    };

    let own = find(Kind::Hook, Origin::User, "mine").await;
    let default = find(Kind::Skill, Origin::Default, "refract-handoff").await;
    let wrong_origin = find(Kind::Hook, Origin::Default, "mine").await;
    let unknown = find(Kind::Skill, Origin::User, "mine").await;

    assert_eq!(own.unwrap(), hook.to_string_lossy().as_ref());
    assert!(default.unwrap().ends_with("SKILL.md"));
    assert_eq!(wrong_origin.unwrap_err().code, "not-found");
    assert_eq!(unknown.unwrap_err().code, "not-found");
}

#[tokio::test]
async fn a_user_skill_and_a_default_skill_sharing_a_name_open_their_own_files() {
    let state = make_state("items-open-clash").await;
    let agent = crate::test_scratch::path("refract-ipc-clash-agent");
    let own = agent
        .join("skills")
        .join("refract-handoff")
        .join("SKILL.md");
    std::fs::create_dir_all(own.parent().unwrap()).unwrap();
    std::fs::write(&own, "---\nname: refract-handoff\n---\n").unwrap();

    let user = item_path_in(
        &state,
        Some(&agent),
        Kind::Skill,
        Origin::User,
        "refract-handoff",
    )
    .await
    .unwrap();
    let default = item_path_in(
        &state,
        Some(&agent),
        Kind::Skill,
        Origin::Default,
        "refract-handoff",
    )
    .await
    .unwrap();

    assert_eq!(user, own.to_string_lossy().as_ref());
    assert_ne!(default, user);
    assert!(default.starts_with(state.data_dir.to_string_lossy().as_ref()));
}

#[tokio::test]
async fn resolving_an_item_path_installs_nothing_and_writes_no_manifest() {
    let state = make_state("items-open-pure").await;

    item_path_in(
        &state,
        None,
        Kind::Skill,
        Origin::Default,
        "refract-handoff",
    )
    .await
    .unwrap();

    assert!(!state.data_dir.join("preinstalled").exists());
}

#[test]
fn a_hook_is_revealed_and_never_opened_while_a_skill_opens() {
    assert_eq!(open_action(Kind::Hook), OpenAction::Reveal);
    assert_eq!(open_action(Kind::Skill), OpenAction::Open);
}

#[tokio::test]
async fn items_open_refuses_a_bad_kind_a_bad_origin_and_missing_arguments_before_opening_anything()
{
    let state = make_state("items-open-refuse").await;

    for args in [
        vec![json!("command"), json!("default"), json!("readme")],
        vec![json!("skill"), json!("system"), json!("refract-handoff")],
        vec![json!("skill"), json!("refract-handoff")],
        vec![json!("skill")],
        vec![],
    ] {
        let envelope = call(&state, "preinstalled.items.open", args).await;
        assert_eq!(envelope["ok"], false, "{envelope}");
        assert_eq!(envelope["error"]["code"], "invalid-argument", "{envelope}");
    }
}

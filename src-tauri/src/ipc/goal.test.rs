// `goal.*` against a real `AppState` and a stub omp that logs each command (#1865).

use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex};

use serde_json::{json, Value};
use tokio::sync::Mutex as AsyncMutex;

use super::{goal_create, goal_drop, goal_pause, goal_resume};
use crate::events::EventSink;
use crate::ipc::AppState;
use crate::omp::process::OmpProcess;
use crate::session::{SessionManager, SessionStatus};
use crate::store::registry::{RegistryStore, Repository, Session};
use crate::store::settings::SettingsStore;

/// Logs every command. `cfg.refuse` is the text a `goal` command answers with under `success:false`.
const STUB: &str = r#"
const fs = require('fs');
const [log, configJson] = process.argv.slice(2);
const cfg = JSON.parse(configJson);
let buf = '';
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let at;
  while ((at = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, at);
    buf = buf.slice(at + 1);
    if (!line.trim()) continue;
    fs.appendFileSync(log, line + '\n');
    const cmd = JSON.parse(line);
    const refused = cmd.type === 'goal' && cfg.refuse;
    const res = { id: cmd.id, type: 'response', command: cmd.type, success: !refused, data: {} };
    if (refused) res.error = cfg.refuse;
    process.stdout.write(JSON.stringify(res) + '\n');
  }
});
"#;

struct Rig {
    state: AppState,
    id: String,
    log: PathBuf,
}

fn session_row(id: &str) -> Session {
    Session {
        id: id.to_string(),
        kind: crate::store::session_kind::SessionKind::Project,
        repository_id: Some("repo".to_string()),
        name: "test".to_string(),
        branch: Some("feat/core".to_string()),
        base_branch: Some("main".to_string()),
        worktree_path: Some("C:/nowhere/worktree".to_string()),
        session_dir: None,
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: "2026-11-30T00:00:00.000Z".to_string(),
        last_activity_at: "2026-11-30T00:00:00.000Z".to_string(),
        archived_at: None,
        archived_by: None,
        hidden_at: None,
        delete_pending: None,
        branch_untrusted: false,
        manager: false,
        persona: None,
        paused_held: None,
        current_turn_subagents: None,
        stopped_on_request_conversation: None,
        stopped_on_request_at_size: None,
        pinned_model: false,
        origin_issue: None,
        parent_session_id: None,
    }
}

/// A Session over `cfg`'s stub omp; `live` false leaves it with no process.
async fn rig(cfg: Value, live: bool) -> Rig {
    let id = format!("session-goal-{}", uuid::Uuid::new_v4());
    let dir = crate::test_scratch::path(format!("ipc-goal-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();

    let mut registry_store = RegistryStore::open(&dir).await.unwrap();
    registry_store
        .add_repository(Repository {
            id: "repo".to_string(),
            path: dir.join("repo").to_string_lossy().into_owned(),
            name: "repo".to_string(),
            default_branch: "main".to_string(),
            added_at: "2026-11-30T00:00:00.000Z".to_string(),
            color: None,
            mcp_policy: None,
            restricted_folders: Vec::new(),
            trusted: false,
        })
        .await
        .unwrap();
    registry_store.add_session(session_row(&id)).await.unwrap();
    let registry = Arc::new(AsyncMutex::new(registry_store));
    let settings = Arc::new(AsyncMutex::new(SettingsStore::open(&dir).await.unwrap()));
    let slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    let state = AppState {
        data_dir: dir.clone(),
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle: slot,
        session_manager,
    };

    let log = dir.join("rpc.jsonl");
    if live {
        let script = dir.join("stub.js");
        tokio::fs::write(&script, STUB).await.unwrap();
        let mut command = tokio::process::Command::new("node");
        command
            .arg(&script)
            .arg(&log)
            .arg(cfg.to_string())
            .current_dir(&dir);
        state
            .session_manager
            .get_or_create_agent(&id)
            .adopt_process_for_test(
                OmpProcess::from_command(command).unwrap(),
                SessionStatus::Idle,
            )
            .await;
    }
    // Interactive by default, set directly so no omp config is read to find the default mode.
    crate::session::working_mode::set_launched_plan_for_test(
        &state.session_manager.get_or_create_agent(&id),
        false,
    )
    .await;
    Rig { state, id, log }
}

impl Rig {
    async fn commands(&self) -> Vec<Value> {
        tokio::fs::read_to_string(&self.log)
            .await
            .unwrap_or_default()
            .lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .collect()
    }

    async fn finish(self) {
        self.state
            .session_manager
            .get_or_create_agent(&self.id)
            .shutdown()
            .await;
    }
}

#[tokio::test]
async fn each_op_sends_exactly_its_goal_command_then_re_reads_the_state() {
    let r = rig(json!({}), true).await;
    let id = json!(r.id);

    goal_create(
        r.state.clone(),
        vec![id.clone(), json!("  ship it "), json!(5000)],
    )
    .await
    .unwrap();
    goal_pause(r.state.clone(), vec![id.clone()]).await.unwrap();
    goal_resume(r.state.clone(), vec![id.clone()])
        .await
        .unwrap();
    goal_drop(r.state.clone(), vec![id.clone()]).await.unwrap();

    let sent: Vec<(String, Value)> = r
        .commands()
        .await
        .into_iter()
        .map(|c| (c["type"].as_str().unwrap().to_string(), c))
        .collect();
    let types: Vec<&str> = sent.iter().map(|(t, _)| t.as_str()).collect();
    assert_eq!(
        types,
        [
            "goal",
            "get_state",
            "goal",
            "get_state",
            "goal",
            "get_state",
            "goal",
            "get_state"
        ]
    );
    let goals: Vec<(&str, Option<&str>)> = sent
        .iter()
        .filter(|(t, _)| t == "goal")
        .map(|(_, c)| (c["op"].as_str().unwrap(), c["objective"].as_str()))
        .collect();
    assert_eq!(
        goals,
        [
            ("create", Some("ship it")),
            ("pause", None),
            ("resume", None),
            ("drop", None)
        ]
    );
    assert_eq!(sent[0].1["token_budget"], 5000);
    r.finish().await;
}

#[tokio::test]
async fn a_refusal_from_omp_comes_back_as_its_own_text() {
    let text = "A goal is already active. Drop it before creating another.";
    let r = rig(json!({ "refuse": text }), true).await;

    let err = goal_create(r.state.clone(), vec![json!(r.id), json!("again")])
        .await
        .unwrap_err();

    assert_eq!(err.code, "prompt-failed");
    assert_eq!(err.message, text);
    // A refused op changes nothing, so no state re-read follows it.
    assert_eq!(r.commands().await.len(), 1);
    r.finish().await;
}

#[tokio::test]
async fn bad_arguments_are_refused_before_anything_is_sent() {
    let r = rig(json!({}), true).await;
    let id = json!(r.id);
    let cases: [(Vec<Value>, &str); 6] = [
        (vec![], "goal.create expects"),
        (vec![id.clone()], "string objective"),
        (vec![id.clone(), json!(7)], "string objective"),
        (vec![id.clone(), json!("x"), json!(0)], "tokenBudget"),
        (vec![id.clone(), json!("x"), json!(-5)], "tokenBudget"),
        (vec![id.clone(), json!("x"), json!(1.5)], "tokenBudget"),
    ];

    for (args, expected) in cases {
        let err = goal_create(r.state.clone(), args).await.unwrap_err();
        assert_eq!(err.code, "invalid-argument");
        assert!(err.message.contains(expected), "{}", err.message);
    }
    let blank = goal_create(r.state.clone(), vec![id, json!("  ")])
        .await
        .unwrap_err();
    assert_eq!(blank.code, "invalid-argument");
    assert!(r.commands().await.is_empty());
    r.finish().await;
}

#[tokio::test]
async fn a_missing_session_id_or_session_is_a_typed_error() {
    let r = rig(json!({}), false).await;

    let no_id = goal_pause(r.state.clone(), vec![]).await.unwrap_err();
    let unknown = goal_pause(r.state.clone(), vec![json!("session-nope")])
        .await
        .unwrap_err();

    assert_eq!(no_id.code, "invalid-argument");
    assert_eq!(unknown.code, "not-found");
}

#[tokio::test]
async fn a_session_without_a_process_returns_agent_not_running() {
    let r = rig(json!({}), false).await;

    let err = goal_drop(r.state.clone(), vec![json!(r.id)])
        .await
        .unwrap_err();

    assert_eq!(err.code, "agent-not-running");
}

#[tokio::test]
async fn plan_mode_refuses_create_and_resume_with_the_tooltip_text_and_sends_nothing() {
    let r = rig(json!({}), true).await;
    crate::session::working_mode::set_launched_plan_for_test(
        &r.state.session_manager.get_or_create_agent(&r.id),
        true,
    )
    .await;

    let created = goal_create(r.state.clone(), vec![json!(r.id), json!("x")])
        .await
        .unwrap_err();
    let resumed = goal_resume(r.state.clone(), vec![json!(r.id)])
        .await
        .unwrap_err();
    // Pause and drop still go through, so a goal held across a switch to Plan can be put down.
    goal_pause(r.state.clone(), vec![json!(r.id)])
        .await
        .unwrap();
    goal_drop(r.state.clone(), vec![json!(r.id)]).await.unwrap();

    for err in [created, resumed] {
        assert_eq!(err.code, "disabled");
        assert_eq!(err.message, crate::session::agent::goal::PLAN_REFUSAL);
    }
    let ops: Vec<String> = r
        .commands()
        .await
        .iter()
        .filter(|c| c["type"] == "goal")
        .map(|c| c["op"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(ops, ["pause", "drop"]);
    r.finish().await;
}

#[tokio::test]
async fn slash_goal_sends_a_create_and_never_reaches_omp_as_a_prompt() {
    let r = rig(json!({}), true).await;

    let reply = crate::ipc::chat::chat_send(
        r.state.clone(),
        vec![json!(r.id), json!("/goal  Ship the migration ")],
    )
    .await
    .unwrap();

    assert_eq!(reply, json!({ "queued": false }));
    let sent = r.commands().await;
    let types: Vec<&str> = sent.iter().map(|c| c["type"].as_str().unwrap()).collect();
    assert_eq!(types, ["goal", "get_state"]);
    assert_eq!(sent[0]["op"], "create");
    assert_eq!(sent[0]["objective"], "Ship the migration");
    r.finish().await;
}

#[tokio::test]
async fn a_bare_slash_goal_is_refused_and_sends_nothing() {
    let r = rig(json!({}), true).await;

    let err = crate::ipc::chat::chat_send(r.state.clone(), vec![json!(r.id), json!("/goal")])
        .await
        .unwrap_err();

    assert_eq!(err.code, "invalid-argument");
    assert!(
        err.message.contains("needs an objective"),
        "{}",
        err.message
    );
    assert!(r.commands().await.is_empty());
    r.finish().await;
}

#[tokio::test]
async fn slash_goal_in_plan_mode_is_refused_with_the_plan_text_and_sends_nothing() {
    let r = rig(json!({}), true).await;
    crate::session::working_mode::set_launched_plan_for_test(
        &r.state.session_manager.get_or_create_agent(&r.id),
        true,
    )
    .await;

    let err =
        crate::ipc::chat::chat_send(r.state.clone(), vec![json!(r.id), json!("/goal ship it")])
            .await
            .unwrap_err();

    assert_eq!(err.code, "disabled");
    assert_eq!(err.message, crate::session::agent::goal::PLAN_REFUSAL);
    assert!(r.commands().await.is_empty());
    r.finish().await;
}

#[tokio::test]
async fn slash_goal_logs_exactly_one_create_and_no_prompt() {
    let r = rig(json!({}), true).await;

    crate::ipc::chat::chat_send(r.state.clone(), vec![json!(r.id), json!("/goal ship it")])
        .await
        .unwrap();

    let sent = r.commands().await;
    let creates = sent
        .iter()
        .filter(|c| c["type"] == "goal" && c["op"] == "create")
        .count();
    assert_eq!(creates, 1);
    assert!(sent.iter().all(|c| c["type"] != "prompt"));
    r.finish().await;
}

#[tokio::test]
async fn an_objective_over_8_kb_is_refused_on_both_paths_and_sends_nothing() {
    let r = rig(json!({}), true).await;
    let too_long = "x".repeat(8 * 1024 + 1);
    let at_the_cap = "y".repeat(8 * 1024);

    let created = goal_create(r.state.clone(), vec![json!(r.id), json!(too_long)])
        .await
        .unwrap_err();
    let typed = crate::ipc::chat::chat_send(
        r.state.clone(),
        vec![json!(r.id), json!(format!("/goal {too_long}"))],
    )
    .await
    .unwrap_err();

    for err in [created, typed] {
        assert_eq!(err.code, "invalid-argument");
        assert!(err.message.contains("8 KB"), "{}", err.message);
    }
    assert!(r.commands().await.is_empty());
    // The cap itself is allowed.
    goal_create(r.state.clone(), vec![json!(r.id), json!(at_the_cap)])
        .await
        .unwrap();
    r.finish().await;
}

// The Conversation tree commands against a real `AppState` and a stub omp that logs each command.

use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex};

use serde_json::{json, Value};
use tokio::sync::Mutex as AsyncMutex;

use super::{
    abort_summary_core, conversations_fork, conversations_label, conversations_rewind,
    conversations_tree_of, fork_core, label_core, rewind_core, tree_core, tree_of_core,
};
use crate::events::EventSink;
use crate::ipc::AppState;
use crate::omp::process::OmpProcess;
use crate::session::conversation_tree::MAX_FILE_BYTES;
use crate::session::{SessionManager, SessionStatus};
use crate::store::registry::{RegistryStore, Session};
use crate::store::settings::SettingsStore;

/// `entryId` picks the reply: `busy` and `missing` mimic `navigate_tree`'s coded refusals, `cancel` a stopped
/// summary, `bad` and `weird` are `fork`'s message-only errors; a fork switches `get_state` to a second file.
/// `cancelfork`, `zero`, `nofile` and `outside` are forks that cancel, report no messages, report no file, or
/// report a file outside the Sessions folder. Rewinding to `a1` (an assistant entry) returns no `editorText`.
const STUB: &str = r##"
const fs = require('fs');
const [log, initial, forked, outside] = process.argv.slice(2);
let current = initial;
let count = 4;
const msg = (id, role, text, children, label) => ({
  entry: { type: 'message', id, timestamp: '2026-11-27T10:00:00Z', message: { role, content: [{ type: 'text', text }] } },
  children,
  ...(label ? { label } : {}),
});
const tree = {
  leafId: 'l1',
  tree: [{
    entry: { type: 'model_change', id: 'm0' },
    children: [msg('u1', 'user', '  hello\n  world ', [
      msg('a1', 'assistant', 'hi there', [{ entry: { type: 'label', id: 'l1', targetId: 'u1' }, children: [] }]),
    ], 'start')],
  }],
};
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
    const res = { id: cmd.id, type: 'response', command: cmd.type, success: true, data: {} };
    const fail = (error, code) => { res.success = false; res.error = error; if (code) res.code = code; delete res.data; };
    if (cmd.type === 'get_tree') res.data = tree;
    if (cmd.type === 'navigate_tree') {
      if (cmd.entryId === 'busy') fail('Cannot navigate the session tree while work is running', 'session_busy');
      else if (cmd.entryId === 'missing') fail('Entry missing not found', 'entry_not_found');
      else if (cmd.entryId === 'cancel') res.data = { cancelled: true, aborted: true };
      else if (cmd.entryId === 'a1') { count = 2; res.data = { cancelled: false }; }
      else { count = 2; res.data = { cancelled: false, editorText: 'hello world' }; }
    }
    if (cmd.type === 'set_label' && cmd.entryId === 'nope') fail('Entry nope not found');
    if (cmd.type === 'fork') {
      if (cmd.entryId === 'bad') fail('Invalid entry ID for forking: bad');
      else if (cmd.entryId === 'weird') fail('boom');
      else if (cmd.entryId === 'cancelfork') res.data = { cancelled: true };
      else if (cmd.entryId === 'zero') { current = forked; count = 0; res.data = { cancelled: false }; }
      else if (cmd.entryId === 'nofile') { current = ''; count = 3; res.data = { cancelled: false }; }
      else if (cmd.entryId === 'outside') { current = outside; count = 3; res.data = { cancelled: false }; }
      else { current = forked; count = 3; res.data = { cancelled: false }; }
    }
    if (cmd.type === 'get_state') res.data = { sessionFile: current, messageCount: count };
    if (cmd.type === 'get_messages_page') {
      res.data = { messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }], timestamp: 1 }], totalMessages: 1 };
    }
    process.stdout.write(JSON.stringify(res) + '\n');
  }
});
"##;

const CURRENT_FILE: &str = "2026-11-12T00-00-00-000Z_def.jsonl";
const FORK_FILE: &str = "2026-11-13T00-00-00-000Z_fork.jsonl";

struct Rig {
    state: AppState,
    /// Unique per rig: the delete-in-flight set is process-wide, so tests run in parallel.
    id: String,
    log: PathBuf,
    fork_file: String,
    dir: PathBuf,
    sessions: PathBuf,
    current: String,
    outside_file: PathBuf,
}

fn session_row(id: &str, session_dir: &str, current: &str) -> Session {
    Session {
        id: id.to_string(),
        kind: crate::store::session_kind::SessionKind::Project,
        repository_id: Some("repo".to_string()),
        name: "test".to_string(),
        branch: Some("feat/tree".to_string()),
        base_branch: Some("main".to_string()),
        worktree_path: Some("C:/nowhere/worktree".to_string()),
        session_dir: Some(session_dir.to_string()),
        current_conversation: Some(current.to_string()),
        last_message_count: Some(4),
        last_model: None,
        last_thinking_level: None,
        created_at: "2026-11-11T00:00:00.000Z".to_string(),
        last_activity_at: "2026-11-11T00:00:00.000Z".to_string(),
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

/// A Session whose agent never started: nothing runs, and the files are on disk only.
async fn rig_without_agent() -> Rig {
    let id = format!("session-tree-{}", uuid::Uuid::new_v4());
    let dir = crate::test_scratch::path(format!("conversations-tree-{}", uuid::Uuid::new_v4()));
    let sessions = dir.join("sessions");
    tokio::fs::create_dir_all(&sessions).await.unwrap();
    let body = "{\"type\":\"title\",\"title\":\"t\"}\n{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"hi\"}}\n";
    let current = sessions.join(CURRENT_FILE);
    let fork_file = sessions.join(FORK_FILE);
    let outside_file = dir.join("outside.jsonl");
    tokio::fs::write(&current, body).await.unwrap();
    tokio::fs::write(&fork_file, body).await.unwrap();
    tokio::fs::write(&outside_file, body).await.unwrap();
    let (current, fork_file) = (
        current.to_string_lossy().into_owned(),
        fork_file.to_string_lossy().into_owned(),
    );

    let mut registry_store = RegistryStore::open(&dir).await.unwrap();
    registry_store
        .add_repository(crate::store::registry::Repository {
            id: "repo".to_string(),
            path: dir.join("repo").to_string_lossy().into_owned(),
            name: "repo".to_string(),
            default_branch: "main".to_string(),
            added_at: "2026-11-11T00:00:00.000Z".to_string(),
            color: None,
            mcp_policy: None,
            restricted_folders: Vec::new(),
            trusted: false,
        })
        .await
        .unwrap();
    registry_store
        .add_session(session_row(&id, &sessions.to_string_lossy(), &current))
        .await
        .unwrap();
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
    Rig {
        state,
        id,
        log,
        fork_file,
        dir,
        sessions,
        current,
        outside_file,
    }
}

async fn rig(status: SessionStatus) -> Rig {
    let r = rig_without_agent().await;
    let script = r.dir.join("stub.js");
    tokio::fs::write(&script, STUB).await.unwrap();
    let mut command = tokio::process::Command::new("node");
    command
        .arg(&script)
        .arg(&r.log)
        .arg(&r.current)
        .arg(&r.fork_file)
        .arg(&r.outside_file)
        .current_dir(&r.dir);
    let process = OmpProcess::from_command(command).unwrap();
    r.state
        .session_manager
        .get_or_create_agent(&r.id)
        .adopt_process_for_test(process, status)
        .await;
    r
}

impl Rig {
    /// Every command the stub received, in order.
    async fn commands(&self) -> Vec<Value> {
        tokio::fs::read_to_string(&self.log)
            .await
            .unwrap_or_default()
            .lines()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .collect()
    }

    async fn command_types(&self) -> Vec<String> {
        self.commands()
            .await
            .iter()
            .map(|c| c["type"].as_str().unwrap().to_string())
            .collect()
    }

    async fn session(&self) -> Session {
        self.state
            .registry
            .lock()
            .await
            .get_session(&self.id)
            .cloned()
            .unwrap()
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
async fn tree_core_returns_message_entries_with_labels_and_works_while_busy() {
    let r = rig(SessionStatus::Working).await;
    let tree = tree_core(&r.state, &r.id).await.unwrap();
    let ids: Vec<&str> = tree["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["u1", "a1"]);
    assert_eq!(tree["entries"][0]["label"], "start");
    assert_eq!(tree["entries"][0]["text"], "hello world");
    assert_eq!(tree["entries"][1]["parentId"], "u1");
    assert_eq!(tree["leafId"], "a1");
    r.finish().await;
}

#[tokio::test]
async fn rewind_and_fork_refuse_while_the_session_is_not_idle_without_sending_anything() {
    let r = rig(SessionStatus::Working).await;
    let err = rewind_core(&r.state, &r.id, "u1", false).await.unwrap_err();
    assert_eq!(err.code, "not-idle");
    let err = fork_core(&r.state, &r.id, "u1").await.unwrap_err();
    assert_eq!(err.code, "not-idle");
    assert!(r.commands().await.is_empty());
    r.finish().await;
}

#[tokio::test]
async fn rewind_core_returns_the_editor_text_and_reloads_the_transcript() {
    let r = rig(SessionStatus::Idle).await;
    let out = rewind_core(&r.state, &r.id, "u1", true).await.unwrap();
    assert_eq!(out["cancelled"], false);
    assert_eq!(out["editorText"], "hello world");
    let cmds = r.commands().await;
    assert_eq!(cmds[0]["type"], "navigate_tree");
    assert_eq!(cmds[0]["entryId"], "u1");
    assert_eq!(cmds[0]["summarize"], true);
    assert!(r
        .command_types()
        .await
        .contains(&"get_messages_page".to_string()));
    // A rewind stays in the same Conversation.
    assert!(r
        .session()
        .await
        .current_conversation
        .unwrap()
        .ends_with(CURRENT_FILE));
    r.finish().await;
}

#[tokio::test]
async fn rewind_core_reports_a_cancelled_summary_without_reloading() {
    let r = rig(SessionStatus::Idle).await;
    let out = rewind_core(&r.state, &r.id, "cancel", true).await.unwrap();
    assert_eq!(out["cancelled"], true);
    assert_eq!(r.command_types().await, ["navigate_tree"]);
    r.finish().await;
}

#[tokio::test]
async fn omp_failures_map_to_stable_error_codes() {
    let r = rig(SessionStatus::Idle).await;
    let busy = rewind_core(&r.state, &r.id, "busy", false)
        .await
        .unwrap_err();
    assert_eq!(busy.code, "not-idle");
    let missing = rewind_core(&r.state, &r.id, "missing", false)
        .await
        .unwrap_err();
    assert_eq!(missing.code, "entry-not-found");
    let bad_fork = fork_core(&r.state, &r.id, "bad").await.unwrap_err();
    assert_eq!(bad_fork.code, "entry-not-found");
    let weird = fork_core(&r.state, &r.id, "weird").await.unwrap_err();
    assert_eq!(weird.code, "tree-failed");
    let label = label_core(&r.state, &r.id, "nope", "x").await.unwrap_err();
    assert_eq!(label.code, "entry-not-found");
    // A refused fork never touches the registry.
    assert!(r
        .session()
        .await
        .current_conversation
        .unwrap()
        .ends_with(CURRENT_FILE));
    r.finish().await;
}

#[tokio::test]
async fn fork_core_points_the_registry_at_the_new_file_and_rebaselines_the_count() {
    let r = rig(SessionStatus::Idle).await;
    let out = fork_core(&r.state, &r.id, "u1").await.unwrap();
    assert_eq!(out["file"], r.fork_file.as_str());
    let session = r.session().await;
    assert_eq!(
        session.current_conversation.as_deref(),
        Some(r.fork_file.as_str())
    );
    // Below the 4 last seen, so an unmanaged reattach would raise #449's notice.
    assert_eq!(session.last_message_count, Some(3));
    let cmds = r.commands().await;
    assert_eq!(cmds[0]["type"], "fork");
    assert_eq!(cmds[0]["entryId"], "u1");
    // The side-chat cancel (#789) runs between the fork and the state read.
    let types = r.command_types().await;
    assert!(types.iter().position(|t| t == "get_state") > Some(0));
    r.finish().await;
}

#[tokio::test]
async fn label_core_sends_the_label_and_omits_it_to_clear() {
    let r = rig(SessionStatus::Working).await;
    label_core(&r.state, &r.id, "u1", "  keep  ").await.unwrap();
    label_core(&r.state, &r.id, "u1", "").await.unwrap();
    let cmds = r.commands().await;
    assert_eq!(cmds[0]["label"], "keep");
    assert!(cmds[1].get("label").is_none());
    r.finish().await;
}

#[tokio::test]
async fn abort_summary_core_forwards_to_omp() {
    let r = rig(SessionStatus::Idle).await;
    abort_summary_core(&r.state, &r.id).await.unwrap();
    assert_eq!(r.command_types().await, ["abort_branch_summary"]);
    r.finish().await;
}

#[tokio::test]
async fn tree_core_refuses_an_unknown_session() {
    let r = rig(SessionStatus::Idle).await;
    let err = tree_core(&r.state, "nope").await.unwrap_err();
    assert_eq!(err.code, "not-found");
    r.finish().await;
}

impl Rig {
    /// The registry still points at the original Conversation with its original count.
    async fn assert_registry_unchanged(&self) {
        let session = self.session().await;
        assert!(session
            .current_conversation
            .unwrap()
            .ends_with(CURRENT_FILE));
        assert_eq!(session.last_message_count, Some(4));
    }

    async fn status(&self) -> SessionStatus {
        self.state
            .session_manager
            .get_or_create_agent(&self.id)
            .status()
            .await
    }

    fn args(&self, rest: &[Value]) -> Vec<Value> {
        std::iter::once(json!(self.id))
            .chain(rest.iter().cloned())
            .collect()
    }
}

#[tokio::test]
async fn a_cancelled_fork_fails_without_touching_the_registry_or_the_process() {
    let r = rig(SessionStatus::Idle).await;
    let err = fork_core(&r.state, &r.id, "cancelfork").await.unwrap_err();
    assert_eq!(err.code, "tree-failed");
    assert_eq!(r.command_types().await, ["fork"]);
    r.assert_registry_unchanged().await;
    assert_eq!(r.status().await, SessionStatus::Idle);
    r.finish().await;
}

#[tokio::test]
async fn a_fork_that_leaves_no_messages_or_no_file_is_a_reattach_failure_that_stops_the_process() {
    for entry in ["zero", "nofile"] {
        let r = rig(SessionStatus::Idle).await;
        let err = fork_core(&r.state, &r.id, entry).await.unwrap_err();
        assert_eq!(err.code, "reattach-failed", "{entry}");
        r.assert_registry_unchanged().await;
        assert_eq!(r.status().await, SessionStatus::Stopped, "{entry}");
        // The stopped agent has no process left to read a tree from.
        let after = tree_core(&r.state, &r.id).await.unwrap_err();
        assert_eq!(after.code, "agent-not-running", "{entry}");
        r.finish().await;
    }
}

#[tokio::test]
async fn a_fork_file_outside_the_sessions_folder_is_refused_before_the_registry_follows_it() {
    let r = rig(SessionStatus::Idle).await;
    let err = fork_core(&r.state, &r.id, "outside").await.unwrap_err();
    assert_eq!(err.code, "reattach-failed");
    assert!(err.message.contains("outside"), "{}", err.message);
    r.assert_registry_unchanged().await;
    assert_eq!(r.status().await, SessionStatus::Stopped);
    r.finish().await;
}

#[tokio::test]
async fn rewind_without_summarize_omits_the_field() {
    let r = rig(SessionStatus::Idle).await;
    rewind_core(&r.state, &r.id, "u1", false).await.unwrap();
    let cmds = r.commands().await;
    assert_eq!(cmds[0]["type"], "navigate_tree");
    assert!(cmds[0].get("summarize").is_none());
    r.finish().await;
}

#[tokio::test]
async fn rewinding_to_an_assistant_entry_returns_no_editor_text() {
    let r = rig(SessionStatus::Idle).await;
    let out = rewind_core(&r.state, &r.id, "a1", false).await.unwrap();
    assert_eq!(out["cancelled"], false);
    assert!(out["editorText"].is_null());
    r.finish().await;
}

#[tokio::test]
async fn oversized_ids_and_labels_and_a_non_boolean_summarize_are_invalid_arguments() {
    let r = rig(SessionStatus::Idle).await;
    let long_id = json!("i".repeat(257));
    let long_label = json!("l".repeat(201));
    let invalid = |err: crate::ipc::IpcError| assert_eq!(err.code, "invalid-argument");
    invalid(
        conversations_rewind(r.state.clone(), r.args(std::slice::from_ref(&long_id)))
            .await
            .unwrap_err(),
    );
    invalid(
        conversations_fork(r.state.clone(), r.args(std::slice::from_ref(&long_id)))
            .await
            .unwrap_err(),
    );
    invalid(
        conversations_label(r.state.clone(), r.args(&[long_id, json!("x")]))
            .await
            .unwrap_err(),
    );
    invalid(
        conversations_label(r.state.clone(), r.args(&[json!("u1"), long_label]))
            .await
            .unwrap_err(),
    );
    for bad in [json!("yes"), json!(1)] {
        invalid(
            conversations_rewind(r.state.clone(), r.args(&[json!("u1"), bad]))
                .await
                .unwrap_err(),
        );
    }
    assert!(r.commands().await.is_empty());
    // The limits themselves are accepted.
    let at_limit = r.args(&[json!("i".repeat(256)), json!("l".repeat(200))]);
    conversations_label(r.state.clone(), at_limit)
        .await
        .unwrap();
    r.finish().await;
}

const TREE_BODY: &str = concat!(
    "{\"type\":\"session\",\"id\":\"s\"}\n",
    "{\"type\":\"message\",\"id\":\"u1\",\"timestamp\":\"2026-11-13T00:00:00Z\",\"message\":{\"role\":\"user\",\"content\":\"hello\"}}\n",
    "{\"type\":\"message\",\"id\":\"a1\",\"parentId\":\"u1\",\"message\":{\"role\":\"assistant\",\"content\":[{\"type\":\"text\",\"text\":\"hi\"}]}}\n",
);

/// A rig without an agent whose non-current Conversation (`FORK_FILE`) holds a two-message tree.
async fn tree_of_rig() -> Rig {
    let r = rig_without_agent().await;
    tokio::fs::write(&r.fork_file, TREE_BODY).await.unwrap();
    r
}

fn entry_ids(tree: &Value) -> Vec<&str> {
    tree["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect()
}

async fn assert_tree_of_refused(r: &Rig, file: &str) {
    let err = tree_of_core(&r.state, &r.id, file).await.unwrap_err();
    assert_eq!(err.code, "invalid-argument", "{file}");
}

#[tokio::test]
async fn tree_of_reads_a_non_current_conversation_by_its_bare_basename() {
    let r = rig(SessionStatus::Idle).await;
    tokio::fs::write(&r.fork_file, TREE_BODY).await.unwrap();
    let tree = tree_of_core(&r.state, &r.id, FORK_FILE).await.unwrap();
    assert_eq!(entry_ids(&tree), ["u1", "a1"]);
    assert_eq!(tree["entries"][1]["parentId"], "u1");
    assert_eq!(tree["leafId"], "a1");
    r.finish().await;
}

#[tokio::test]
async fn tree_of_works_for_a_session_with_no_running_agent() {
    let r = tree_of_rig().await;
    let tree = tree_of_core(&r.state, &r.id, FORK_FILE).await.unwrap();
    assert_eq!(entry_ids(&tree), ["u1", "a1"]);
    assert_eq!(r.status().await, SessionStatus::Stopped);
    r.finish().await;
}

#[tokio::test]
async fn tree_of_refuses_a_full_path() {
    let r = tree_of_rig().await;
    assert_tree_of_refused(&r, &r.fork_file).await;
    assert_tree_of_refused(&r, &r.current).await;
    r.finish().await;
}

#[tokio::test]
async fn tree_of_refuses_a_name_with_a_forward_slash() {
    let r = tree_of_rig().await;
    // Lexically this resolves to the listed FORK_FILE, so only an explicit refusal stops it.
    assert_tree_of_refused(&r, &format!("2026-11-13T00-00-00-000Z_x/../{FORK_FILE}")).await;
    r.finish().await;
}

#[tokio::test]
async fn tree_of_refuses_a_name_with_a_backslash() {
    let r = tree_of_rig().await;
    assert_tree_of_refused(&r, &format!("2026-11-13T00-00-00-000Z_x\\..\\{FORK_FILE}")).await;
    r.finish().await;
}

#[tokio::test]
async fn tree_of_refuses_a_listed_name_that_contains_dot_dot() {
    let r = tree_of_rig().await;
    let name = "2026-11-13T00-00-00-000Z_a..b.jsonl";
    tokio::fs::write(r.sessions.join(name), TREE_BODY)
        .await
        .unwrap();
    assert_tree_of_refused(&r, name).await;
    r.finish().await;
}

#[tokio::test]
async fn tree_of_refuses_a_symlinked_file() {
    let r = tree_of_rig().await;
    let name = "2026-11-14T00-00-00-000Z_link.jsonl";
    #[cfg(windows)]
    let linked = std::os::windows::fs::symlink_file(&r.outside_file, r.sessions.join(name));
    #[cfg(not(windows))]
    let linked = std::os::unix::fs::symlink(&r.outside_file, r.sessions.join(name));
    if linked.is_err() {
        assert!(
            std::env::var("CI").is_err(),
            "symlink creation failed with env CI set"
        );
        eprintln!(
            "skipped: this environment cannot create symlinks (no Developer Mode / not elevated)"
        );
        r.finish().await;
        return;
    }
    assert_tree_of_refused(&r, name).await;
    r.finish().await;
}

#[tokio::test]
async fn tree_of_refuses_a_file_outside_the_sessions_folder() {
    let r = tree_of_rig().await;
    let name = "2026-11-15T00-00-00-000Z_out.jsonl";
    let outside = r.dir.join(name);
    tokio::fs::write(&outside, TREE_BODY).await.unwrap();
    assert_tree_of_refused(&r, name).await;
    assert_tree_of_refused(&r, &outside.to_string_lossy()).await;
    r.finish().await;
}

#[tokio::test]
async fn tree_of_refuses_an_unknown_session() {
    let r = tree_of_rig().await;
    let err = tree_of_core(&r.state, "nope", FORK_FILE).await.unwrap_err();
    assert_eq!(err.code, "not-found");
    r.finish().await;
}

#[tokio::test]
async fn tree_of_writes_nothing() {
    let r = tree_of_rig().await;
    let snapshot = || async {
        let mut files = Vec::new();
        let mut entries = tokio::fs::read_dir(&r.sessions).await.unwrap();
        while let Some(entry) = entries.next_entry().await.unwrap() {
            let bytes = tokio::fs::read(entry.path()).await.unwrap();
            files.push((entry.file_name(), bytes));
        }
        files.sort();
        files
    };
    let before = snapshot().await;
    tree_of_core(&r.state, &r.id, FORK_FILE).await.unwrap();
    assert_eq!(snapshot().await, before);
    r.finish().await;
}

#[tokio::test]
async fn tree_of_reads_the_current_conversation_by_basename_with_no_running_agent() {
    let r = rig_without_agent().await;
    tokio::fs::write(&r.current, TREE_BODY).await.unwrap();
    let tree = tree_of_core(&r.state, &r.id, CURRENT_FILE).await.unwrap();
    assert_eq!(entry_ids(&tree), ["u1", "a1"]);
    assert_eq!(r.status().await, SessionStatus::Stopped);
    r.finish().await;
}

#[tokio::test]
async fn tree_of_reports_tree_failed_for_a_listed_file_over_the_size_cap() {
    let r = tree_of_rig().await;
    let name = "2026-11-16T00-00-00-000Z_big.jsonl";
    let big = std::fs::File::create(r.sessions.join(name)).unwrap();
    big.set_len(MAX_FILE_BYTES + 1).unwrap();
    drop(big);
    let err = tree_of_core(&r.state, &r.id, name).await.unwrap_err();
    assert_eq!(err.code, "tree-failed");
    assert!(err.message.contains("too large"), "{}", err.message);
    r.finish().await;
}

/// A second Session of the same Project with its own folder holding a valid-named Conversation `name`.
async fn add_sibling_session(r: &Rig, name: &str) -> String {
    let id = format!("session-sibling-{}", uuid::Uuid::new_v4());
    let folder = r.dir.join("sibling-sessions");
    tokio::fs::create_dir_all(&folder).await.unwrap();
    let file = folder.join(name);
    tokio::fs::write(&file, TREE_BODY).await.unwrap();
    let mut row = session_row(&id, &folder.to_string_lossy(), &file.to_string_lossy());
    row.branch = Some("feat/sibling".to_string());
    row.worktree_path = Some("C:/nowhere/sibling".to_string());
    r.state
        .registry
        .lock()
        .await
        .add_session(row)
        .await
        .unwrap();
    id
}

#[tokio::test]
async fn tree_of_refuses_a_valid_named_file_that_lives_in_a_sibling_sessions_folder() {
    let r = tree_of_rig().await;
    let name = "2026-11-17T00-00-00-000Z_sibling.jsonl";
    let sibling = add_sibling_session(&r, name).await;
    // The file is a real Conversation for its owner, so the refusal below is about ownership.
    let own = tree_of_core(&r.state, &sibling, name).await.unwrap();
    assert_eq!(entry_ids(&own), ["u1", "a1"]);
    assert_tree_of_refused(&r, name).await;
    r.finish().await;
}

#[tokio::test]
async fn tree_of_without_a_string_file_or_session_id_is_an_invalid_argument() {
    let r = tree_of_rig().await;
    let cases: [Vec<Value>; 7] = [
        vec![],
        vec![json!(r.id)],
        vec![json!(r.id), Value::Null],
        vec![json!(r.id), json!(7)],
        vec![json!(r.id), json!([FORK_FILE])],
        vec![json!(7), json!(FORK_FILE)],
        vec![Value::Null, json!(FORK_FILE)],
    ];
    for args in cases {
        let shown = format!("{args:?}");
        let err = conversations_tree_of(r.state.clone(), args)
            .await
            .unwrap_err();
        assert_eq!(err.code, "invalid-argument", "{shown}");
    }
    let ok = conversations_tree_of(r.state.clone(), r.args(&[json!(FORK_FILE)]))
        .await
        .unwrap();
    assert_eq!(entry_ids(&ok), ["u1", "a1"]);
    r.finish().await;
}

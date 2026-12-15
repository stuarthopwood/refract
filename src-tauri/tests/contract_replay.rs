// Golden contract-replay test (issue #795 part 3, R12b): replays the `session` scenario tape
// (`scripts/fixtures/omp-frames/session.jsonl`, R12a/#795 parts 1-2) through a REAL
// `ipc::Dispatcher`/`AppState`/`SessionAgent`/`OmpProcess` -- no Tauri window, no WebView2/CDP,
// no cargo-managed binary -- by spawning the recorded-frame fake `omp`
// (`scripts/verify-tauri-fake-omp.mjs`) behind the native PATH shim
// (`scripts/verify-tauri-omp-shim.rs`, compiled here with a bare, non-Cargo `rustc` call so it
// never touches `CARGO_TARGET_DIR` or its shared lock).
//
// This asserts the captured, normalized trace of IPC response envelopes plus transcript
// snapshots equals a checked-in golden file
// (`scripts/fixtures/contract-replay/session-scenario.rust-trace.json`) -- a diff against a
// FROZEN prior-good run, not a live recompute of "what did this just produce" (which would
// prove nothing). See `scripts/fixtures/contract-replay/README.md` for the normalization rules
// and how to regenerate the golden file.
//
// Why PATH-shimming, not `OmpProcessOptions.omp_path`: `session::agent::launch::launch` (R3,
// issue #786, not owned by this lane) always builds `OmpProcessOptions::new(...)`, which leaves
// `omp_path: None` -- there is no public seam to inject an override from outside that module.
// `omp::process::OmpProcess::connect` falls back to `process::executables::resolve_omp()`,
// which is a plain, process-lifetime-cached `which::which_global("omp")` PATH lookup (see that
// function's own doc comment) -- so prepending a scratch directory containing a shim `omp.exe`
// onto this test process's own `PATH` *before* the first spawn, exactly mirrors what
// `scripts/verify-tauri.mjs` does for the full CDP harness, with no Rust source change needed.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::Mutex as AsyncMutex;

use refract_tauri_lib::events::EventSink;
use refract_tauri_lib::ipc::{register_handlers, AppState, Dispatcher};
use refract_tauri_lib::session::working_mode::WorkingMode;
use refract_tauri_lib::session::{SessionManager, SessionStatus};
use refract_tauri_lib::store::registry::RegistryStore;
use refract_tauri_lib::store::settings::SettingsStore;

/// Never `verify-tauri.mjs`'s own `PROMPT_MESSAGE`/`REPLY_TOKEN` (deliberately -- the fixture's
/// `$lastMessage` sentinel echoes back whatever this test actually sends, it does not need to
/// match any other harness's literal text).
const PROMPT_MESSAGE: &str = "Create note.txt with the text 'hi', then tell me the token xyzzy9.";

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn repo_root() -> PathBuf {
    manifest_dir()
        .parent()
        .expect("src-tauri has a parent directory")
        .to_path_buf()
}

fn run_git(dir: &Path, args: &[&str]) {
    let status = Command::new("git")
        .args(args)
        // Same isolation as `test_scratch::GIT_ISOLATION_ENV`; an integration test cannot reach that pub(crate) const.
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .current_dir(dir)
        .status()
        .expect("git must be on PATH for this test");
    assert!(status.success(), "git {args:?} failed in {dir:?}");
}

/// A `TempDir` that removes itself on drop, so the test leaves nothing in %TEMP%.
fn scratch_dir(prefix: &str) -> tempfile::TempDir {
    tempfile::Builder::new()
        .prefix(prefix)
        .tempdir()
        .expect("create scratch dir")
}

/// A fresh scratch git repository with one commit on `main`. Mirrors
/// `git::test_support::init_repo`'s own recipe exactly, but cannot call that helper directly:
/// it is `pub(crate)`, invisible to this external integration-test crate (`tests/` binaries only
/// ever see the library's `pub` surface).
fn make_scratch_repo() -> tempfile::TempDir {
    let guard = scratch_dir("refract-contract-replay-repo-");
    let dir = guard.path().to_path_buf();
    run_git(&dir, &["init", "--initial-branch=main", "-q"]);
    run_git(
        &dir,
        &["config", "user.email", "contract-replay@example.invalid"],
    );
    run_git(&dir, &["config", "user.name", "contract-replay"]);
    std::fs::write(dir.join("README.md"), b"seed\n").expect("write seed file");
    run_git(&dir, &["add", "."]);
    run_git(&dir, &["commit", "-q", "-m", "seed"]);
    guard
}

/// Compiles `scripts/verify-tauri-omp-shim.rs` into `<dir>/omp.exe` with the exact bare `rustc`
/// invocation `scripts/verify-tauri.mjs`'s own `buildOmpShim` uses: no Cargo project, so this
/// never touches `CARGO_TARGET_DIR` or its shared lock, and takes well under a second.
fn build_omp_shim(dir: &Path) -> PathBuf {
    std::fs::create_dir_all(dir).expect("create shim dir");
    let src = repo_root().join("scripts").join("verify-tauri-omp-shim.rs");
    assert!(
        src.is_file(),
        "contract_replay: expected shim source at {}",
        src.display()
    );
    let out = dir.join("omp.exe");
    let output = Command::new("rustc")
        .args(["--edition", "2021", "-O"])
        .arg(&src)
        .arg("-o")
        .arg(&out)
        .output()
        .expect("spawn rustc");
    assert!(
        output.status.success(),
        "build_omp_shim: rustc failed (exit {:?}):\n{}",
        output.status.code(),
        String::from_utf8_lossy(&output.stderr)
    );
    out
}

/// Same `make_state` pattern `ipc::repositories_tests`/`ipc::sessions_lifecycle_tests` already
/// use (their own header comments call this out as the one shared construction recipe).
async fn make_state(dir: &Path) -> AppState {
    let registry = RegistryStore::open(dir).await.expect("open registry");
    let settings = SettingsStore::open(dir).await.expect("open settings");
    let registry = Arc::new(AsyncMutex::new(registry));
    let settings = Arc::new(AsyncMutex::new(settings));
    let app_handle_slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle_slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    let voice = refract_tauri_lib::ipc::voice::app_service(
        dir.to_path_buf(),
        app_handle_slot.clone(),
        registry.clone(),
    );
    AppState {
        data_dir: dir.to_path_buf(),
        registry,
        settings,
        app_handle: app_handle_slot,
        session_manager,
        voice,
        key_store: Arc::new(refract_tauri_lib::voice::gemini::key_store::MemoryKeyStore::default()),
    }
}

async fn wait_for_status(
    agent: &refract_tauri_lib::session::SessionAgent,
    target: SessionStatus,
    timeout: Duration,
) {
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        let current = agent.status().await;
        if current == target {
            return;
        }
        if tokio::time::Instant::now() >= deadline {
            panic!(
                "contract_replay: timed out after {timeout:?} waiting for status {target:?} (last seen {current:?})"
            );
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// Gate-round-1 remediation (MEDIUM #8, issue #795 R12b): `SessionAgent::push_pending_request`
/// (`session/agent/mod.rs:493-504`, R3-owned, read-only here) calls `set_status(NeedsYou)` and
/// `upsert_request_row` as two SEPARATE lock acquisitions -- a poll landing between them would
/// observe `status == NeedsYou` with no `kind: "request"` transcript row yet. `runtime_view()`
/// reads `status`/`transcript`/`pending` under ONE lock acquisition, so polling it in a loop
/// until all three conditions hold at once (not a single snapshot gated on the status flag
/// alone) cannot land in that gap.
async fn wait_for_pending_request(
    agent: &refract_tauri_lib::session::SessionAgent,
    timeout: Duration,
) -> Value {
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        let view = agent.runtime_view().await;
        let status_is_needs_you = view["status"] == json!("needs-you");
        let has_pending = view["pending"].as_array().is_some_and(|p| !p.is_empty());
        let has_request_row = view["transcript"]
            .as_array()
            .is_some_and(|items| items.iter().any(|item| item["kind"] == json!("request")));
        if status_is_needs_you && has_pending && has_request_row {
            return view;
        }
        if tokio::time::Instant::now() >= deadline {
            panic!(
                "contract_replay: timed out after {timeout:?} waiting for NeedsYou status with \
                 a pending approval request row (status={:?} has_pending={has_pending} \
                 has_request_row={has_request_row})",
                view["status"]
            );
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// 24-byte `new Date().toISOString()` shape (`ipc::now_iso8601`'s own format): exact length plus
/// digit/separator positions, no regex dependency needed for this one fixed pattern.
fn is_iso8601_timestamp(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 24 {
        return false;
    }
    let digit = |i: usize| b[i].is_ascii_digit();
    (0..4).all(digit)
        && b[4] == b'-'
        && (5..7).all(digit)
        && b[7] == b'-'
        && (8..10).all(digit)
        && b[10] == b'T'
        && (11..13).all(digit)
        && b[13] == b':'
        && (14..16).all(digit)
        && b[16] == b':'
        && (17..19).all(digit)
        && b[19] == b'.'
        && (20..23).all(digit)
        && b[23] == b'Z'
}

/// Normalizes every run-to-run-nondeterministic value in the captured trace before comparing it
/// to the frozen golden file: scratch-repo/worktree paths, the repository/Session uuids, the
/// randomly generated branch name (`git::worktrees::add_worktree_with_generated_name`), any
/// `now_iso8601()` timestamp, and the real-wall-clock `startedAt`/`durationMs` fields
/// `omp::transcript`'s own `now_ms()` stamps onto `Tool`/`Subagent` transcript rows (none of
/// which the fixture tape itself ever supplies -- they are this crate's own bookkeeping, not
/// replayed wire data). `dynamic` is applied longest-string-first so a longer match (e.g. the
/// full worktree path) is replaced before a shorter one it happens to contain (e.g. the bare
/// repository folder name) can partially corrupt it.
fn normalize(value: &mut Value, dynamic: &[(String, &'static str)]) {
    match value {
        Value::Object(map) => {
            for (key, inner) in map.iter_mut() {
                if matches!(key.as_str(), "startedAt" | "endedAt" | "durationMs")
                    && !inner.is_null()
                {
                    *inner = json!("<TIMESTAMP_MS>");
                    continue;
                }
                normalize(inner, dynamic);
            }
        }
        Value::Array(items) => {
            for item in items.iter_mut() {
                normalize(item, dynamic);
            }
        }
        Value::String(s) => {
            for (needle, placeholder) in dynamic {
                if !needle.is_empty() && s.contains(needle.as_str()) {
                    *s = s.replace(needle.as_str(), placeholder);
                }
            }
            if is_iso8601_timestamp(s) {
                *s = "<TIMESTAMP>".to_string();
            }
        }
        _ => {}
    }
}

fn ipc_step(channel: &str, args: &Value, response: &Value) -> Value {
    json!({ "kind": "ipc", "channel": channel, "args": args, "response": response })
}

fn snapshot_step(label: &str, runtime_view: &Value) -> Value {
    json!({ "kind": "transcript_snapshot", "label": label, "runtimeView": runtime_view })
}

/// Gate-round-1 remediation (CRITICAL #1 / HIGH #2, issue #795 R12b): applies one `"patch"`
/// event's `ops` onto a running transcript array using the exact upsert-by-`id`/reset-replaces-
/// all semantics `SessionAgent.ts`'s own `queuePatch`/`transcriptDiff.ts` implement. Used to fold
/// the Electron-build fixture's raw event stream into a single materialized end state -- this
/// test must never assert an exact `PatchCoalescer` batch boundary/shape (a wall-clock race: a
/// slower run can legitimately split the same ops across a different number of `patch` events),
/// only the folded result.
fn apply_transcript_ops(transcript: &mut Vec<Value>, ops: &[Value]) {
    for op in ops {
        match op["op"].as_str() {
            Some("reset") => {
                *transcript = op["items"].as_array().cloned().unwrap_or_default();
            }
            Some("upsert") => {
                let item = op["item"].clone();
                let id = item["id"].clone();
                match transcript.iter_mut().find(|existing| existing["id"] == id) {
                    Some(existing) => *existing = item,
                    None => transcript.push(item),
                }
            }
            _ => {}
        }
    }
}

/// Folds the Electron fixture's `kind: "events"` step into the one batch-boundary-independent
/// shape this diff actually compares: the final materialized transcript. Every `patch` event's
/// ops are folded via `apply_transcript_ops`; every other event type (`list-changed`, `commands`,
/// `subagents`, `readout`, `queue`, `status`, `request`, `requestResolved`,
/// `sideChatInterrupted`) has no Rust-side equivalent live stream at all (`events::EventSink` is
/// a documented no-op without a live `AppHandle`/window -- see this file's own
/// `after_sessions_open`/`after_approval_request`/`after_turn_settled` snapshot design) and is
/// intentionally not compared here.
fn fold_electron_events(events: &[Value]) -> Value {
    let mut transcript: Vec<Value> = Vec::new();
    for event in events {
        if event["type"].as_str() == Some("patch") {
            if let Some(ops) = event["payload"]["ops"].as_array() {
                apply_transcript_ops(&mut transcript, ops);
            }
        }
    }
    Value::Array(transcript)
}

/// Gate-round-1/round-2/round-3 remediation (issue #795 R12b): normalizes away the cross-shell
/// diff's documented, intentional divergences in place, identically on both sides, so the final
/// `assert_eq!` only ever fails on a REAL, un-triaged regression. `details` (round-1 HIGH #3) was
/// fixed at the source (`omp/transcript.rs`) and is deliberately NOT scrubbed here any more, so a
/// regression back to `details: null` fails this diff instead of being silently tolerated.
/// Tolerated:
/// - `value: null` vs an absent `value` key: `chat.answer`'s Rust envelope is
///   `{ok:true,value:null}` while Electron's stays `{ok:true}` (`JSON.stringify` drops an
///   `undefined` value) -- `Dispatcher::dispatch` always includes `value` (round-2 CRITICAL #1
///   reverted the global "omit `value` for `Value::Null`" change, which broke `sessions.diffStat`/
///   `repositories.pickFolder`/`chat.predictWord` in the live renderer). Tolerated ONLY here, in
///   the cross-shell comparison, by dropping an explicit `value: null` next to `ok: true` on both
///   sides before comparing -- the wire contract itself is unchanged for every channel.
fn scrub_known_divergences(value: &mut Value) {
    match value {
        Value::Object(map) => {
            // Lane R5 (issue #788/#724): `readout.branch` is a brand-new, Rust-only field --
            // Electron's own frozen `readout.ts`/`SessionReadout` never had one (epic #797 rule
            // 5, "a feature that exists only in Rust is acceptable"), so it never appears on
            // that shell's side of this diff at all. Dropped from both sides before comparing.
            if map.contains_key("changes") && map.contains_key("contextUsage") {
                map.remove("branch");
                // Issue #941: `readout`'s own `todoPhases` ("Up next") is the same kind of
                // brand-new, Rust-only field as `branch` above -- Electron's own frozen
                // `readout.ts` never named todo phases either, so it never appears on that
                // shell's side of this diff.
                map.remove("todoPhases");
                // Issue #700/#701 slice (a): `todoProgress: {done,total}` (Electron's own
                // frozen shape, still present on that side of this diff) is superseded on the
                // Rust side by the richer `todoTree` (full phases/tasks, `readout_todo.rs`'s
                // `build_todo_tree`) -- the SAME kind of one-sided rename `branch`/`todoPhases`
                // above already establish a precedent for, never a behavioural divergence.
                map.remove("todoTree");
                map.remove("todoProgress");
                // Issue #687: the current-work banner's own `latestIntent`/`latestTool`/`retry`/
                // `compacting` fields are brand-new, Rust-only (same precedent as above).
                map.remove("latestIntent");
                map.remove("latestTool");
                map.remove("retry");
                map.remove("compacting");
                // The spend-cap banner's fields exist only in the Rust readout.
                map.remove("costCap");
                map.remove("costCapCount");
            }
            // Issue #937: `sessions.open`'s own response value gained a brand-new, Rust-only
            // `advisorOn` field (Electron never shipped omp's advisor subsystem at all, epic
            // #797 rule 5 again) -- same pattern as `readout.branch` above, discriminated by
            // its two sibling keys unique to this one object shape.
            if map.contains_key("conversations") && map.contains_key("subagents") {
                map.remove("advisorOn");
            }
            // Issue #433: `workingMode` is a Rust-only per-Session field on summaries/runtime views.
            map.remove("workingMode");
            // Issue #1639: `collabHostAvailable` (the Remote access gate) is a Rust-only runtime
            // view field -- Electron never had a collab surface (epic #797 rule 5 again).
            map.remove("collabHostAvailable");
            // Issue #2674: `directorTree` (the Session is a Director or a Manager of one tree) is
            // a Rust-only runtime view field, like `collabHostAvailable` (epic #797 rule 5 again).
            map.remove("directorTree");
            // Issue #741: a Session's own `pinnedModel` field (the persisted pin state) is a
            // brand-new, Rust-only field -- `shared/ipc.ts`'s own doc comment already notes
            // Electron never ports this family either, so it never appears on that shell's
            // side of this diff. Discriminated by `worktreePath`/`baseBranch`, two sibling
            // keys unique to a Session object shape in this trace.
            if map.contains_key("worktreePath") && map.contains_key("baseBranch") {
                map.remove("pinnedModel");
                // Issue #2004: Session `kind` is Rust-only.
                map.remove("kind");
                // Issue #2673: Session `manager` (Manager Session flag) is Rust-only.
                map.remove("manager");
            }
            // FR-604/FR-613: a Repository's `trusted` (Project trust) is Rust-only. Discriminated by
            // `defaultBranch`/`addedAt`, two sibling keys unique to a Repository object shape.
            if map.contains_key("defaultBranch") && map.contains_key("addedAt") {
                map.remove("trusted");
            }
            // Issue #469: a tool item's own `intent` (the model's one-line intent) is a
            // brand-new, Rust-only transcript field -- Electron never carried it. Discriminated
            // by `kind: "tool"`.
            if map.get("kind") == Some(&json!("tool")) {
                map.remove("intent");
            }
            // Issue #1140: a pending approval's own `options` (OMP's labels, answered verbatim)
            // is a brand-new, Rust-only field. Discriminated by `kind: "approval"`.
            if map.get("kind") == Some(&json!("approval")) {
                map.remove("options");
            }
            if map.get("ok") == Some(&json!(true)) && matches!(map.get("value"), Some(Value::Null))
            {
                map.remove("value");
            }
            for (_, inner) in map.iter_mut() {
                scrub_known_divergences(inner);
            }
        }
        Value::Array(items) => {
            for item in items.iter_mut() {
                scrub_known_divergences(item);
            }
        }
        _ => {}
    }
}

/// Every `kind: "ipc"` step out of a full captured trace array, in emission order.
fn ipc_steps_of(trace: &Value) -> Vec<&Value> {
    trace
        .as_array()
        .expect("trace is always a JSON array")
        .iter()
        .filter(|step| step["kind"] == json!("ipc"))
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn session_scenario_replays_against_the_fake_omp_tape() {
    // Scratch directories are `TempDir`s held until the test ends, so nothing is left in %TEMP%.
    // --- Fixture wiring: PATH-shim the fake `omp`, point it at the `session` scenario tape. ---
    let shim_guard = scratch_dir("refract-contract-replay-shim-");
    let shim_dir = shim_guard.path().to_path_buf();
    build_omp_shim(&shim_dir);
    let fake_omp_script = repo_root()
        .join("scripts")
        .join("verify-tauri-fake-omp.mjs");
    assert!(
        fake_omp_script.is_file(),
        "contract_replay: expected fake-omp script at {}",
        fake_omp_script.display()
    );
    let existing_path = std::env::var("PATH").unwrap_or_default();
    let new_path = format!("{};{existing_path}", shim_dir.display());
    // Safety: this is the first line of this test, before any child process is spawned and
    // before `process::executables::resolve_omp()`'s own cache can have been primed by anything
    // else in this process -- no other code path reads/writes `PATH`/these two vars
    // concurrently (mirrors `process::executables::ensure_no_default_cwd_in_exe_path`'s own
    // `unsafe` `set_var` justification).
    unsafe {
        std::env::set_var("PATH", &new_path);
        std::env::set_var("REFRACT_FAKE_OMP_SCRIPT", &fake_omp_script);
        std::env::set_var("REFRACT_FAKE_OMP_NODE", "node");
        std::env::set_var("REFRACT_FAKE_OMP_SCENARIO", "session");
    }

    // --- AppState / Dispatcher, same construction recipe as this crate's own handler tests. ---
    let data_guard = scratch_dir("refract-contract-replay-data-");
    let data_dir = data_guard.path().to_path_buf();
    let state = make_state(&data_dir).await;
    // The tape pins the wire, not the Director prompt: write the picker's own key (as the Settings
    // picker does, minus its omp config write) so the root Session starts Interactive and the
    // golden stays independent of the default mode.
    state
        .settings
        .lock()
        .await
        .set_default_working_mode(WorkingMode::Interactive)
        .await
        .expect("pin the default working mode");
    let mut dispatcher = Dispatcher::new();
    register_handlers(&mut dispatcher);

    let repo_guard = make_scratch_repo();
    let repo_dir = repo_guard.path().to_path_buf();

    let mut steps: Vec<Value> = Vec::new();

    // 1. repositories.add
    let add_args = json!(repo_dir.to_string_lossy());
    let add_envelope = dispatcher
        .dispatch("repositories.add", state.clone(), vec![add_args.clone()])
        .await;
    assert_eq!(
        add_envelope.get("ok"),
        Some(&Value::Bool(true)),
        "{add_envelope:?}"
    );
    let repository = add_envelope["value"].clone();
    let repo_id = repository["id"]
        .as_str()
        .expect("repository.id")
        .to_string();
    let repo_path = repository["path"]
        .as_str()
        .expect("repository.path")
        .to_string();
    let repo_name = repository["name"]
        .as_str()
        .expect("repository.name")
        .to_string();
    steps.push(ipc_step("repositories.add", &add_args, &add_envelope));

    // 2. sessions.create
    let create_args = json!([{ "repositoryId": repo_id, "baseBranch": "main" }]);
    let create_envelope = dispatcher
        .dispatch(
            "sessions.create",
            state.clone(),
            vec![create_args[0].clone()],
        )
        .await;
    assert_eq!(
        create_envelope.get("ok"),
        Some(&Value::Bool(true)),
        "{create_envelope:?}"
    );
    let session = create_envelope["value"].clone();
    let session_id = session["id"].as_str().expect("session.id").to_string();
    let worktree_path = session["worktreePath"]
        .as_str()
        .expect("session.worktreePath")
        .to_string();
    let branch_name = session["branch"]
        .as_str()
        .expect("session.branch")
        .to_string();
    steps.push(ipc_step("sessions.create", &create_args, &create_envelope));

    let agent = state.session_manager.get_or_create_agent(&session_id);

    // 3. sessions.open: spawns the shimmed `omp`, drives negotiate_protocol/get_state/
    //    available_commands_update/get_messages_page (tape lines 1-10) to completion.
    let open_args = json!([session_id, true]);
    let open_envelope = dispatcher
        .dispatch(
            "sessions.open",
            state.clone(),
            vec![Value::String(session_id.clone()), Value::Bool(true)],
        )
        .await;
    assert_eq!(
        open_envelope.get("ok"),
        Some(&Value::Bool(true)),
        "{open_envelope:?}"
    );
    steps.push(ipc_step("sessions.open", &open_args, &open_envelope));
    steps.push(snapshot_step(
        "after_sessions_open",
        &agent.runtime_view().await,
    ));

    // 4. chat.send: the one-tool-call turn (tape's `prompt` wait/ack, then the async frame
    //    stream: agent_start, message_start/end, tool_execution_start, extension_ui_request).
    let send_args = json!([session_id, PROMPT_MESSAGE]);
    let send_envelope = dispatcher
        .dispatch(
            "chat.send",
            state.clone(),
            vec![
                Value::String(session_id.clone()),
                Value::String(PROMPT_MESSAGE.to_string()),
            ],
        )
        .await;
    assert_eq!(
        send_envelope.get("ok"),
        Some(&Value::Bool(true)),
        "{send_envelope:?}"
    );
    steps.push(ipc_step("chat.send", &send_args, &send_envelope));

    let after_request = wait_for_pending_request(&agent, Duration::from_secs(10)).await;
    let request_id = after_request["pending"][0]["requestId"]
        .as_str()
        .expect("a pending approval request id")
        .to_string();
    steps.push(snapshot_step("after_approval_request", &after_request));

    // 5. chat.answer: approves the `write` tool call, sending `extension_ui_response` (tape's
    //    wait on that command); the tape then streams the assistant's reply and settles.
    let answer_args = json!([session_id, request_id, { "approve": true }]);
    let answer_envelope = dispatcher
        .dispatch(
            "chat.answer",
            state.clone(),
            vec![
                Value::String(session_id.clone()),
                Value::String(request_id.clone()),
                json!({ "approve": true }),
            ],
        )
        .await;
    assert_eq!(
        answer_envelope.get("ok"),
        Some(&Value::Bool(true)),
        "{answer_envelope:?}"
    );
    steps.push(ipc_step("chat.answer", &answer_args, &answer_envelope));

    // The fixture's own `{"__delay__": 2000}` sits between the assistant's two streamed deltas
    // (scripts/fixtures/omp-frames/README.md's Provenance table), so settling takes a little
    // over two seconds; comfortably inside this bound without being anywhere near it, on every
    // run, deterministically (the tape never races against anything else).
    wait_for_status(&agent, SessionStatus::Idle, Duration::from_secs(15)).await;
    steps.push(snapshot_step(
        "after_turn_settled",
        &agent.runtime_view().await,
    ));

    agent.shutdown().await;

    // --- Normalize and compare against the frozen golden trace. ---
    // Windows note (found via a real CI failure, 2026-10-14): `repo_dir` (built from
    // `tempfile::TempDir` path, the literal string this test passes as `repositories.add`'s raw
    // argument) and `repo_path` (the SAME directory, but read back from that handler's own
    // response, which canonicalizes it) are not always byte-identical strings for the identical
    // physical path -- a Windows account whose profile directory has an 8.3 short name (seen on
    // a GitHub Actions runner: `RUNNER~1`) can make `temp_dir()` return the short form while
    // canonicalization expands it back to the long form, or vice versa. Both raw forms are
    // substituted here so neither the recorded `args` (always the raw, pre-canonicalization
    // string) nor any canonicalized echo of the same path is ever left un-normalized.
    let mut dynamic: Vec<(String, &'static str)> = vec![
        (worktree_path, "<WORKTREE_PATH>"),
        (repo_path, "<REPO_DIR>"),
        (repo_dir.to_string_lossy().into_owned(), "<REPO_DIR>"),
        (repo_name, "<REPO_NAME>"),
        (branch_name, "<BRANCH_NAME>"),
        (session_id, "<SESSION_ID>"),
        (repo_id, "<REPO_ID>"),
    ];
    dynamic.sort_by_key(|(needle, _)| std::cmp::Reverse(needle.len()));

    let mut trace = Value::Array(steps);
    normalize(&mut trace, &dynamic);

    let pretty = serde_json::to_string_pretty(&trace).expect("trace is always JSON-serialisable");
    println!("contract_replay: normalized trace:\n{pretty}");

    let golden_path = repo_root()
        .join("scripts")
        .join("fixtures")
        .join("contract-replay")
        .join("session-scenario.rust-trace.json");
    let golden_text = std::fs::read_to_string(&golden_path).unwrap_or_else(|err| {
        panic!(
            "contract_replay: could not read golden file {} ({err}). \
             First run: copy the \"normalized trace\" block printed above (cargo test --test \
             contract_replay -- --nocapture) into that file after eyeballing it against \
             scripts/fixtures/omp-frames/session.jsonl, then re-run this test.",
            golden_path.display()
        )
    });
    let golden: Value = serde_json::from_str(&golden_text).unwrap_or_else(|err| {
        panic!(
            "contract_replay: golden file {} is not valid JSON: {err}",
            golden_path.display()
        )
    });

    assert_eq!(
        trace,
        golden,
        "contract_replay: captured trace no longer matches the frozen golden file at {}",
        golden_path.display()
    );

    // --- Gate-round-1 remediation (CRITICAL #1 / HIGH #2 / HIGH #3, issue #795 R12b):
    // cross-shell diff against the real Electron build, folded per `fold_electron_events`'s own
    // doc comment (never an exact patch-batch shape) and scrubbed of documented, intentional
    // divergences per `scrub_known_divergences`'s own doc comment. See
    // `scripts/fixtures/contract-replay/README.md`'s "Electron-trace fixture" section for how
    // `session-scenario.electron-trace.json` was produced. ---
    let electron_path = repo_root()
        .join("scripts")
        .join("fixtures")
        .join("contract-replay")
        .join("session-scenario.electron-trace.json");
    let electron_text = std::fs::read_to_string(&electron_path).unwrap_or_else(|err| {
        panic!(
            "contract_replay: could not read Electron-trace fixture {} ({err}). See \
             scripts/fixtures/contract-replay/README.md for how to regenerate it.",
            electron_path.display()
        )
    });
    let electron_trace: Value = serde_json::from_str(&electron_text).unwrap_or_else(|err| {
        panic!(
            "contract_replay: Electron-trace fixture {} is not valid JSON: {err}",
            electron_path.display()
        )
    });

    let electron_ipc_steps = ipc_steps_of(&electron_trace);
    let rust_ipc_steps = ipc_steps_of(&trace);
    assert_eq!(
        electron_ipc_steps.len(),
        rust_ipc_steps.len(),
        "contract_replay: Electron fixture and live Rust run captured a different number of IPC steps"
    );
    for (electron_step, rust_step) in electron_ipc_steps.iter().zip(rust_ipc_steps.iter()) {
        assert_eq!(
            electron_step["channel"], rust_step["channel"],
            "contract_replay: cross-shell IPC step order diverges"
        );
        let mut electron_scrubbed = (*electron_step).clone();
        let mut rust_scrubbed = (*rust_step).clone();
        scrub_known_divergences(&mut electron_scrubbed);
        scrub_known_divergences(&mut rust_scrubbed);
        assert_eq!(
            rust_scrubbed,
            electron_scrubbed,
            "contract_replay: cross-shell IPC step `{}` diverges beyond the documented allowlist \
             (scripts/fixtures/contract-replay/README.md)",
            electron_step["channel"].as_str().unwrap_or("?")
        );
    }

    let electron_events = electron_trace
        .as_array()
        .expect("Electron trace is always a JSON array")
        .iter()
        .find(|step| step["kind"] == json!("events"))
        .and_then(|step| step["events"].as_array())
        .expect("Electron fixture must contain a kind:\"events\" step");
    let electron_final_transcript = fold_electron_events(electron_events);
    let rust_final_transcript = trace
        .as_array()
        .expect("trace is always a JSON array")
        .iter()
        .find(|step| step["label"] == json!("after_turn_settled"))
        .map(|step| step["runtimeView"]["transcript"].clone())
        .expect("Rust trace must contain the after_turn_settled snapshot");

    let mut electron_final_scrubbed = electron_final_transcript;
    let mut rust_final_scrubbed = rust_final_transcript;
    scrub_known_divergences(&mut electron_final_scrubbed);
    scrub_known_divergences(&mut rust_final_scrubbed);
    assert_eq!(
        rust_final_scrubbed, electron_final_scrubbed,
        "contract_replay: cross-shell final transcript diverges beyond the documented allowlist \
         (scripts/fixtures/contract-replay/README.md)"
    );
}

// The saved-file Conversation tree reader against OMP-shaped session JSONL (`omp://session.md`).

use std::path::PathBuf;

use serde_json::{json, Value};

use super::{is_contained_regular_file, tree_of_file, MAX_FILE_BYTES, MAX_LINES, MAX_LINE_BYTES};
use crate::session::agent::tree_projection::project_tree;

const TS: &str = "2026-11-13T00:00:00.000Z";

fn entry(kind: &str, id: &str, parent: Option<&str>) -> Value {
    json!({ "type": kind, "id": id, "parentId": parent, "timestamp": TS })
}

fn message(id: &str, parent: Option<&str>, role: &str, content: Value) -> Value {
    let mut e = entry("message", id, parent);
    e["message"] = json!({ "role": role, "content": content });
    e
}

fn label(id: &str, parent: Option<&str>, target: &str, text: &str) -> Value {
    let mut e = entry("label", id, parent);
    e["targetId"] = json!(target);
    e["label"] = json!(text);
    e
}

fn jsonl(entries: &[Value]) -> String {
    entries.iter().map(|e| format!("{e}\n")).collect()
}

async fn file_with(body: impl AsRef<[u8]>) -> PathBuf {
    let dir = crate::test_scratch::path(format!("conversation-tree-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let path = dir.join("2026-11-13T00-00-00-000Z_t.jsonl");
    tokio::fs::write(&path, body).await.unwrap();
    path
}

async fn tree_of(entries: &[Value]) -> Value {
    tree_of_file(&file_with(jsonl(entries)).await)
        .await
        .unwrap()
}

fn ids(tree: &Value) -> Vec<&str> {
    tree["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect()
}

fn parent_of<'a>(tree: &'a Value, id: &str) -> &'a Value {
    let found = tree["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["id"] == id);
    &found.unwrap()["parentId"]
}

/// One session as OMP writes it, and the nested `get_tree` value OMP reports for the same session. The
/// branch off `a1` goes through a `branch_summary`, and `lb3` is the last entry, so the leaf is `b1`.
fn session() -> (Vec<Value>, Value) {
    let header =
        json!({ "type": "session", "version": 3, "id": "sess", "timestamp": TS, "cwd": "/work" });
    let m0 = entry("model_change", "m0", None);
    let u1 = message("u1", Some("m0"), "user", json!("  hello\n  world "));
    let a1 = message(
        "a1",
        Some("u1"),
        "assistant",
        json!([
            { "type": "text", "text": "hi" },
            { "type": "toolCall", "id": "t", "name": "read" },
            { "type": "text", "text": "there" },
        ]),
    );
    let lb1 = label("lb1", Some("a1"), "u1", "first");
    let lb2 = label("lb2", Some("lb1"), "u1", "start");
    let u2 = message("u2", Some("lb2"), "user", json!("next"));
    let a2 = message(
        "a2",
        Some("u2"),
        "assistant",
        json!([{ "type": "text", "text": "ok" }]),
    );
    let c1 = entry("compaction", "c1", Some("a2"));
    let u3 = message("u3", Some("c1"), "user", json!("after compaction"));
    let bs1 = entry("branch_summary", "bs1", Some("a1"));
    let b1 = message("b1", Some("bs1"), "user", json!("branch"));
    let lb3 = label("lb3", Some("b1"), "b1", "side");
    let nested = json!({
        "leafId": "lb3",
        "tree": [{ "entry": m0, "children": [{ "entry": u1, "label": "start", "children": [
            { "entry": a1, "children": [
                { "entry": lb1, "children": [{ "entry": lb2, "children": [
                    { "entry": u2, "children": [{ "entry": a2, "children": [
                        { "entry": c1, "children": [{ "entry": u3, "children": [] }] },
                    ] }] },
                ] }] },
                { "entry": bs1, "children": [
                    { "entry": b1, "label": "side", "children": [{ "entry": lb3, "children": [] }] },
                ] },
            ] },
        ] }] }],
    });
    let lines = vec![header, m0, u1, a1, lb1, lb2, u2, a2, c1, u3, bs1, b1, lb3];
    (lines, nested)
}

#[tokio::test]
async fn an_omp_session_projects_to_its_message_entries_with_nearest_message_parents() {
    let tree = tree_of(&session().0).await;
    assert_eq!(ids(&tree), ["u1", "a1", "u2", "a2", "u3", "b1"]);
    assert_eq!(*parent_of(&tree, "u1"), Value::Null);
    assert_eq!(parent_of(&tree, "u2"), "a1");
    assert_eq!(parent_of(&tree, "u3"), "a2");
    assert_eq!(parent_of(&tree, "b1"), "a1");
    assert_eq!(tree["entries"][0]["text"], "hello world");
    assert_eq!(tree["entries"][1]["text"], "hi there");
    assert_eq!(tree["entries"][0]["role"], "user");
    assert_eq!(tree["entries"][0]["timestamp"], TS);
    assert_eq!(tree["leafId"], "b1");
}

#[tokio::test]
async fn the_last_label_entry_for_a_target_wins_and_an_empty_label_clears_it() {
    let tree = tree_of(&[
        message("u1", None, "user", json!("one")),
        message("u2", Some("u1"), "user", json!("two")),
        label("l1", Some("u2"), "u1", "first"),
        label("l2", Some("l1"), "u1", "second"),
        label("l3", Some("l2"), "u2", "temp"),
        label("l4", Some("l3"), "u2", ""),
    ])
    .await;
    assert_eq!(tree["entries"][0]["label"], "second");
    assert_eq!(tree["entries"][1]["label"], Value::Null);
}

#[tokio::test]
async fn a_half_written_final_line_is_skipped() {
    let mut body = jsonl(&[message("u1", None, "user", json!("kept"))]);
    body.push_str(r#"{"type":"message","id":"u2","parentId":"u1","message":{"role":"us"#);
    let tree = tree_of_file(&file_with(body).await).await.unwrap();
    assert_eq!(ids(&tree), ["u1"]);
}

#[tokio::test]
async fn a_malformed_middle_line_is_skipped_without_losing_its_neighbours() {
    let body = format!(
        "{}\nnot json at all\n\n{{\"type\":\n{}",
        message("u1", None, "user", json!("a")),
        jsonl(&[message("u2", Some("u1"), "assistant", json!("b"))]),
    );
    let tree = tree_of_file(&file_with(body).await).await.unwrap();
    assert_eq!(ids(&tree), ["u1", "u2"]);
    assert_eq!(parent_of(&tree, "u2"), "u1");
}

#[tokio::test]
async fn a_file_over_the_size_cap_is_refused() {
    let path = file_with(b"").await;
    let file = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
    file.set_len(MAX_FILE_BYTES + 1).unwrap();
    drop(file);
    let err = tree_of_file(&path).await.unwrap_err();
    assert!(err.contains("too large"), "{err}");
}

#[tokio::test]
async fn a_file_over_the_line_cap_is_refused_and_one_at_the_cap_is_read() {
    let err = tree_of_file(&file_with("\n".repeat(MAX_LINES + 1)).await)
        .await
        .unwrap_err();
    assert!(err.contains("too large"), "{err}");
    let tree = tree_of_file(&file_with("\n".repeat(MAX_LINES)).await)
        .await
        .unwrap();
    assert!(ids(&tree).is_empty());
}

#[tokio::test]
async fn a_line_over_the_line_cap_is_skipped_even_when_it_would_parse_and_later_entries_are_kept() {
    // Leading whitespace is valid JSON, so read whole this line would add `tail`.
    let huge = format!(
        "{}{}",
        " ".repeat(MAX_LINE_BYTES + 10),
        message("tail", None, "user", json!("tail"))
    );
    let body = format!(
        "{}\n{huge}\n{}",
        message("u1", None, "user", json!("before")),
        jsonl(&[message("u2", Some("u1"), "user", json!("after"))]),
    );
    let tree = tree_of_file(&file_with(body).await).await.unwrap();
    assert_eq!(ids(&tree), ["u1", "u2"]);
}

#[tokio::test]
async fn a_linear_chain_of_twenty_thousand_entries_projects_without_overflowing_the_stack() {
    const LENGTH: usize = 20_000;
    let entries: Vec<Value> = (0..LENGTH)
        .map(|n| {
            let parent = n.checked_sub(1).map(|p| format!("n{p}"));
            message(&format!("n{n}"), parent.as_deref(), "user", json!("x"))
        })
        .collect();
    let tree = tree_of(&entries).await;
    assert_eq!(ids(&tree).len(), LENGTH);
    assert_eq!(parent_of(&tree, "n19999"), "n19998");
    assert_eq!(tree["leafId"], "n19999");
}

#[tokio::test]
async fn an_entry_whose_parent_is_missing_is_a_root_and_keeps_its_subtree() {
    let tree = tree_of(&[
        message("x1", Some("ghost"), "user", json!("orphan")),
        message("x2", Some("x1"), "assistant", json!("child")),
    ])
    .await;
    assert_eq!(ids(&tree), ["x1", "x2"]);
    assert_eq!(*parent_of(&tree, "x1"), Value::Null);
    assert_eq!(parent_of(&tree, "x2"), "x1");
}

#[tokio::test]
async fn an_entry_that_is_its_own_parent_is_a_root() {
    let tree = tree_of(&[
        message("s1", Some("s1"), "user", json!("loop")),
        message("s2", Some("s1"), "assistant", json!("child")),
    ])
    .await;
    assert_eq!(ids(&tree), ["s1", "s2"]);
    assert_eq!(*parent_of(&tree, "s1"), Value::Null);
}

#[tokio::test]
async fn a_cycle_no_root_reaches_is_dropped_and_the_walk_terminates() {
    let tree = tree_of(&[
        message("r", None, "user", json!("root")),
        message("a", Some("b"), "user", json!("cycle")),
        message("b", Some("a"), "user", json!("cycle")),
        message("c", Some("r"), "assistant", json!("child")),
    ])
    .await;
    assert_eq!(ids(&tree), ["r", "c"]);
}

#[tokio::test]
async fn the_file_route_and_the_get_tree_route_project_the_same_session_identically() {
    let (lines, nested) = session();
    let from_file = tree_of_file(&file_with(jsonl(&lines)).await).await.unwrap();
    assert_eq!(from_file, project_tree(&nested));
    assert_eq!(ids(&from_file).len(), 6);
}

const CONVERSATION_FILE: &str = "2026-11-13T00-00-00-000Z_t.jsonl";

async fn scratch_dir() -> PathBuf {
    let dir = crate::test_scratch::path(format!("conversation-contain-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    dir
}

#[tokio::test]
async fn a_regular_file_inside_the_session_folder_is_contained() {
    let dir = scratch_dir().await;
    let file = dir.join(CONVERSATION_FILE);
    tokio::fs::write(&file, "{}\n").await.unwrap();
    assert!(is_contained_regular_file(&dir, &file).await);
}

#[tokio::test]
async fn a_directory_named_like_a_conversation_file_is_refused() {
    let dir = scratch_dir().await;
    let impostor = dir.join("x.jsonl");
    tokio::fs::create_dir(&impostor).await.unwrap();
    assert!(!is_contained_regular_file(&dir, &impostor).await);
}

#[tokio::test]
async fn a_missing_file_or_a_missing_session_folder_is_refused() {
    let dir = scratch_dir().await;
    assert!(!is_contained_regular_file(&dir, &dir.join(CONVERSATION_FILE)).await);
    let file = dir.join(CONVERSATION_FILE);
    tokio::fs::write(&file, "{}\n").await.unwrap();
    assert!(!is_contained_regular_file(&dir.join("gone"), &file).await);
}

#[tokio::test]
async fn a_regular_file_outside_the_session_folder_is_refused() {
    let dir = scratch_dir().await;
    let sessions = dir.join("sessions");
    tokio::fs::create_dir(&sessions).await.unwrap();
    let outside = dir.join(CONVERSATION_FILE);
    tokio::fs::write(&outside, "{}\n").await.unwrap();
    assert!(!is_contained_regular_file(&sessions, &outside).await);
}

// A junction needs no elevation, so this runs on every Windows machine unlike a symlink test.
#[cfg(windows)]
#[tokio::test]
async fn a_file_reached_through_a_junction_that_leaves_the_session_folder_is_refused() {
    let dir = scratch_dir().await;
    let sessions = dir.join("sessions");
    let elsewhere = dir.join("elsewhere");
    tokio::fs::create_dir(&sessions).await.unwrap();
    tokio::fs::create_dir(&elsewhere).await.unwrap();
    tokio::fs::write(elsewhere.join(CONVERSATION_FILE), "{}\n")
        .await
        .unwrap();
    crate::test_scratch::make_junction(&sessions.join("linked"), &elsewhere);
    let through = sessions.join("linked").join(CONVERSATION_FILE);
    assert!(through.is_file(), "the junction path must be readable");
    assert!(!is_contained_regular_file(&sessions, &through).await);
}

#[cfg(windows)]
#[tokio::test]
async fn a_session_folder_that_is_itself_a_junction_still_contains_its_files() {
    let dir = scratch_dir().await;
    let real = dir.join("real");
    tokio::fs::create_dir(&real).await.unwrap();
    tokio::fs::write(real.join(CONVERSATION_FILE), "{}\n")
        .await
        .unwrap();
    let linked = dir.join("linked");
    crate::test_scratch::make_junction(&linked, &real);
    assert!(is_contained_regular_file(&linked, &linked.join(CONVERSATION_FILE)).await);
}

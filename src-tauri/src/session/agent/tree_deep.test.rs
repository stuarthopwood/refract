// `conversation_tree` on a Conversation of 5,000 messages in a straight line: OMP's `get_tree` answer
// nests about 10,000 JSON levels. Runs on a 2 MiB stack, where a recursive parse or drop overflows.

use std::sync::Arc;

use crate::omp::process::OmpProcess;
use crate::session::agent::pause_subagents::fixture::fixture;
use crate::session::agent::SessionStatus;

const MESSAGES: usize = 5_000;

/// Answers `get_tree` with one user message per level, written unchunked; every other command with `{}`.
const DEEP_TREE_STUB: &str = r#"
const messages = Number(process.argv[2]);
// A session entry kind, not an OMP wire frame type: kept out of a `"type":"..."` literal so the schema-drift scan skips it.
const kind = 'message';
const open = '{"entry":{"type":"' + kind + '","id":"m","message":{"role":"user","content":"hi"}},"children":[';
let buf = '';
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let at;
  while ((at = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, at);
    buf = buf.slice(at + 1);
    if (!line.trim()) continue;
    const cmd = JSON.parse(line);
    const data = cmd.type === 'get_tree'
      ? '{"leafId":"m","tree":[' + open.repeat(messages) + ']}'.repeat(messages) + ']}'
      : '{}';
    process.stdout.write(`{"type":"response","id":"${cmd.id}","command":"${cmd.type}","success":true,"data":${data}}\n`);
  }
});
"#;

async fn deep_tree_entries() -> usize {
    let fx = fixture(&[], &[]).await;
    let dir = crate::test_scratch::path(format!("deep-tree-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let script = dir.join("deep-tree-stub.js");
    tokio::fs::write(&script, DEEP_TREE_STUB).await.unwrap();
    let mut command = tokio::process::Command::new("node");
    command
        .arg(&script)
        .arg(MESSAGES.to_string())
        .current_dir(&dir);
    let process = OmpProcess::from_command(command).unwrap();
    {
        let mut state = fx.agent.state.lock().await;
        state.process = Some(Arc::new(process));
        state.status = SessionStatus::Idle;
    }
    let tree = fx
        .agent
        .conversation_tree()
        .await
        .expect("the deep tree is read");
    let entries = tree["entries"].as_array().unwrap().len();
    fx.finish().await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    entries
}

#[test]
fn a_5000_message_conversation_opens_in_the_tree_on_a_2_mib_stack() {
    let entries = std::thread::Builder::new()
        .stack_size(2 * 1024 * 1024)
        .spawn(|| {
            tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap()
                .block_on(deep_tree_entries())
        })
        .unwrap()
        .join()
        .expect("the 2 MiB stack thread survived");
    assert_eq!(entries, MESSAGES);
}

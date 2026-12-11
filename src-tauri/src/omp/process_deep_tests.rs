// Frames nested far past serde_json's 128-level limit (a `get_tree` answer for a long Conversation)
// must parse and free on every path of `process.rs`. Each test runs on a 2 MiB stack, the size at
// which a recursive parse or drop overflows.

use std::future::Future;

use base64::Engine;

use super::*;

const DEPTH: usize = 5_000;
/// Frames that are only dropped need far more levels than DEPTH to overflow a recursive drop.
const DROP_DEPTH: usize = 50_000;
const SMALL_STACK: usize = 2 * 1024 * 1024;

fn on_small_stack<F: FnOnce() + Send + 'static>(body: F) {
    std::thread::Builder::new()
        .stack_size(SMALL_STACK)
        .spawn(body)
        .unwrap()
        .join()
        .expect("the 2 MiB stack thread survived");
}

fn test_inner() -> Arc<Inner> {
    let (exit_tx, _exit_rx) = watch::channel(None);
    Arc::new(Inner {
        pid: AtomicU64::new(0),
        requested_stop: AtomicBool::new(false),
        exited: AtomicBool::new(false),
        request_counter: AtomicU64::new(0),
        latency: latency::RpcLatency::default(),
        pending: StdMutex::new(HashMap::new()),
        chunks: StdMutex::new(HashMap::new()),
        stderr_tail: StdMutex::new(StderrTail::default()),
        stdin: TokioMutex::new(None),
        events_subs: StdMutex::new(Vec::new()),
        ready_frame: StdMutex::new(None),
        exit_tx,
        stop_cell: tokio::sync::OnceCell::new(),
        spawned_at: Instant::now(),
        spawned_at_system: SystemTime::now(),
    })
}

/// `get_tree`'s shape: `depth` messages in a straight line, two JSON levels each.
fn tree_data(depth: usize) -> String {
    let open = r#"{"entry":{"type":"message","id":"m","message":{"role":"user","content":"hi"}},"children":["#;
    format!(
        r#"{{"leafId":"m","tree":[{}{}]}}"#,
        open.repeat(depth),
        "]}".repeat(depth)
    )
}

/// `depth` nested arrays: deep, with no `get_tree` meaning.
fn nested(depth: usize) -> String {
    format!("{}{}", "[".repeat(depth), "]".repeat(depth))
}

fn response_with(id: &str, data: &str) -> String {
    format!(r#"{{"type":"response","id":"{id}","success":true,"data":{data}}}"#)
}

fn register(inner: &Arc<Inner>, id: &str) -> oneshot::Receiver<Result<DeepValue, ProcessError>> {
    register_as(inner, id, false)
}

fn register_as(
    inner: &Arc<Inner>,
    id: &str,
    is_prompt: bool,
) -> oneshot::Receiver<Result<DeepValue, ProcessError>> {
    let (tx, rx) = oneshot::channel();
    inner
        .pending
        .lock()
        .unwrap()
        .insert(id.to_string(), PendingRequest { tx, is_prompt });
    rx
}

/// Splits `text` into `rpc_chunk` lines of at most `part` bytes each.
fn chunk_lines(text: &str, part: usize) -> Vec<String> {
    let parts: Vec<&[u8]> = text.as_bytes().chunks(part).collect();
    parts
        .iter()
        .enumerate()
        .map(|(index, bytes)| {
            json!({
                "type": "rpc_chunk",
                "chunkId": "c1",
                "index": index,
                "count": parts.len(),
                "byteLength": text.len(),
                "data": base64::engine::general_purpose::STANDARD.encode(bytes),
            })
            .to_string()
        })
        .collect()
}

/// Message entries on the straight-line `get_tree` chain, counted without recursion.
fn message_count(frame: &Value) -> usize {
    let mut count = 0;
    let mut node = frame["data"]["tree"].get(0);
    while let Some(entry) = node {
        count += 1;
        node = entry["children"].get(0);
    }
    count
}

#[test]
fn an_unchunked_frame_nested_5000_messages_deep_reaches_its_waiting_request() {
    on_small_stack(|| {
        let inner = test_inner();
        let mut rx = register(&inner, "refract-1");
        handle_line(&response_with("refract-1", &tree_data(DEPTH)), &inner);
        let frame = rx.try_recv().expect("the response was delivered").unwrap();
        assert_eq!(message_count(&frame), DEPTH);
    });
}

#[test]
fn a_chunked_frame_nested_5000_messages_deep_reaches_its_waiting_request() {
    on_small_stack(|| {
        let inner = test_inner();
        let mut rx = register(&inner, "refract-1");
        let text = response_with("refract-1", &tree_data(DEPTH));
        for line in chunk_lines(&text, 64 * 1024) {
            handle_line(&line, &inner);
        }
        let frame = rx.try_recv().expect("the response was delivered").unwrap();
        assert_eq!(message_count(&frame), DEPTH);
    });
}

#[test]
fn a_deep_frame_with_no_type_is_freed_without_overflowing_the_stack() {
    on_small_stack(|| {
        let inner = test_inner();
        handle_line(&format!(r#"{{"x":{}}}"#, nested(DROP_DEPTH)), &inner);
    });
}

#[test]
fn a_deep_response_nobody_waits_for_is_freed_without_overflowing_the_stack() {
    on_small_stack(|| {
        let inner = test_inner();
        handle_line(&response_with("nobody", &nested(DROP_DEPTH)), &inner);
    });
}

#[test]
fn a_deep_response_whose_receiver_was_dropped_is_freed_without_overflowing_the_stack() {
    on_small_stack(|| {
        let inner = test_inner();
        drop(register(&inner, "refract-1"));
        handle_line(&response_with("refract-1", &nested(DROP_DEPTH)), &inner);
    });
}

#[test]
fn a_deep_frame_that_is_not_a_response_is_rejected_before_any_subscriber_sees_it() {
    on_small_stack(|| {
        let inner = test_inner();
        let (tx, mut events) = mpsc::unbounded_channel();
        inner.events_subs.lock().unwrap().push(tx);
        let deep = format!(r#"{{"type":"agent_event","payload":{}}}"#, nested(DEPTH));
        handle_line(&deep, &inner);
        handle_line(r#"{"type":"agent_end"}"#, &inner);
        match events.try_recv() {
            Ok(ProcessEvent::Frame(frame)) => assert_eq!(frame["type"], "agent_end"),
            _ => panic!("only the shallow frame reaches a subscriber"),
        }
        assert!(events.try_recv().is_err());
    });
}

#[test]
fn a_shallow_non_response_frame_still_reaches_subscribers() {
    let inner = test_inner();
    let (tx, mut events) = mpsc::unbounded_channel();
    inner.events_subs.lock().unwrap().push(tx);
    handle_line(r#"{"type":"agent_end","payload":{"a":[1,2]}}"#, &inner);
    match events.try_recv() {
        Ok(ProcessEvent::Frame(frame)) => assert_eq!(frame["payload"]["a"][1], 2),
        _ => panic!("the frame reaches the subscriber"),
    }
}

#[test]
fn a_chunked_payload_over_the_ceiling_is_still_rejected() {
    let inner = test_inner();
    let mut rx = register(&inner, "refract-1");
    let oversized = json!({
        "type": "rpc_chunk",
        "chunkId": "big",
        "index": 0,
        "count": 2,
        "byteLength": MAX_REASSEMBLED_BYTES + 1,
        "data": "AAAA",
    });
    handle_line(&oversized.to_string(), &inner);
    let err = rx
        .try_recv()
        .expect("the pending request failed")
        .unwrap_err();
    assert!(err.to_string().contains("exceeds"), "{err}");
}

#[test]
fn a_chunk_set_whose_parts_do_not_sum_to_its_byte_length_is_rejected() {
    let inner = test_inner();
    let mut rx = register(&inner, "refract-1");
    for index in 0..2 {
        let part = json!({
            "type": "rpc_chunk",
            "chunkId": "short",
            "index": index,
            "count": 2,
            "byteLength": 10,
            "data": "AAAA",
        });
        handle_line(&part.to_string(), &inner);
    }
    let err = rx
        .try_recv()
        .expect("the pending request failed")
        .unwrap_err();
    assert!(err.to_string().contains("expected 10"), "{err}");
}

#[test]
fn a_response_nested_past_the_hard_cap_is_refused_and_its_request_gets_nothing() {
    on_small_stack(|| {
        let inner = test_inner();
        let mut rx = register(&inner, "refract-1");
        let levels = frame_json::MAX_FRAME_DEPTH + 1;
        handle_line(&response_with("refract-1", &nested(levels)), &inner);
        assert!(
            rx.try_recv().is_err(),
            "an over-cap response is not delivered"
        );
    });
}

#[test]
fn a_non_response_frame_between_the_event_limit_and_the_hard_cap_is_rejected() {
    on_small_stack(|| {
        let inner = test_inner();
        let (tx, mut events) = mpsc::unbounded_channel();
        inner.events_subs.lock().unwrap().push(tx);
        let deep = format!(r#"{{"type":"agent_event","payload":{}}}"#, nested(90_000));
        handle_line(&deep, &inner);
        assert!(events.try_recv().is_err());
    });
}

/// Answers every command with a `DEPTH`-deep `data` array.
const DEEP_STUB: &str = r#"
const depth = Number(process.argv[2]);
let buf = '';
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let at;
  while ((at = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, at);
    buf = buf.slice(at + 1);
    if (!line.trim()) continue;
    const cmd = JSON.parse(line);
    const data = '['.repeat(depth) + ']'.repeat(depth);
    process.stdout.write(`{"type":"response","id":"${cmd.id}","success":true,"data":${data}}\n`);
  }
});
"#;

async fn ask_deep_stub() -> Result<DeepValue, ProcessError> {
    let (process, dir) = spawn_stub(DEPTH).await;
    let result = process
        .request_deep(json!({ "type": "get_tree" }), 20_000)
        .await;
    stop_stub(process, dir).await;
    result
}

/// `data_levels` arrays inside the response object make the frame `data_levels + 1` deep; the
/// answer goes through `request`, which only returns a frame within the event limit.
async fn ask_stub_at(data_levels: usize) -> Result<Value, ProcessError> {
    let (process, dir) = spawn_stub(data_levels).await;
    let result = process.request(json!({ "type": "get_tree" }), 20_000).await;
    stop_stub(process, dir).await;
    result
}

async fn spawn_stub(data_levels: usize) -> (OmpProcess, std::path::PathBuf) {
    let dir = crate::test_scratch::path(format!("refract-deep-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let script = dir.join("stub.js");
    tokio::fs::write(&script, DEEP_STUB).await.unwrap();
    let mut command = Command::new("node");
    command
        .arg(&script)
        .arg(data_levels.to_string())
        .current_dir(&dir);
    (OmpProcess::from_command(command).unwrap(), dir)
}

async fn stop_stub(process: OmpProcess, dir: std::path::PathBuf) {
    process.stop().await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
}

fn on_small_stack_runtime<T: Send + 'static>(body: impl Future<Output = T> + Send + 'static) -> T {
    std::thread::Builder::new()
        .stack_size(SMALL_STACK)
        .spawn(move || {
            tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap()
                .block_on(body)
        })
        .unwrap()
        .join()
        .expect("the 2 MiB stack thread survived")
}

#[test]
fn request_deep_returns_a_response_nested_past_the_event_limit() {
    let frame = on_small_stack_runtime(ask_deep_stub()).expect("the deep answer arrives");
    assert!(frame.depth() > frame_json::MAX_EVENT_DEPTH);
}

#[test]
fn request_refuses_a_response_nested_past_the_event_limit() {
    let err = on_small_stack_runtime(ask_stub_at(DEPTH)).expect_err("a deep answer is refused");
    assert!(err.to_string().contains("nested too deeply"), "{err}");
}

/// An object wrapping `levels` arrays is `levels + 1` deep, so 127 lands on the limit, 128 past it.
const AT_LIMIT_LEVELS: usize = frame_json::MAX_EVENT_DEPTH - 1;

fn subscribed_frame_count(levels: usize) -> usize {
    let inner = test_inner();
    let (tx, mut events) = mpsc::unbounded_channel();
    inner.events_subs.lock().unwrap().push(tx);
    let line = format!(r#"{{"type":"agent_event","payload":{}}}"#, nested(levels));
    handle_line(&line, &inner);
    let mut seen = 0;
    while events.try_recv().is_ok() {
        seen += 1;
    }
    seen
}

#[test]
fn a_non_response_frame_exactly_at_the_event_limit_reaches_a_subscriber() {
    assert_eq!(subscribed_frame_count(AT_LIMIT_LEVELS), 1);
}

#[test]
fn a_non_response_frame_one_level_past_the_event_limit_is_dropped() {
    assert_eq!(subscribed_frame_count(AT_LIMIT_LEVELS + 1), 0);
}

#[test]
fn request_returns_a_response_exactly_at_the_event_limit() {
    let frame = on_small_stack_runtime(ask_stub_at(AT_LIMIT_LEVELS)).expect("at the limit");
    let mut levels = 0;
    let mut cursor = &frame["data"];
    while let Value::Array(items) = cursor {
        levels += 1;
        match items.first() {
            Some(inner) => cursor = inner,
            None => break,
        }
    }
    assert_eq!(levels, AT_LIMIT_LEVELS);
}

#[test]
fn request_refuses_a_response_one_level_past_the_event_limit() {
    let err = on_small_stack_runtime(ask_stub_at(AT_LIMIT_LEVELS + 1))
        .expect_err("one past the limit is refused");
    assert!(err.to_string().contains("nested too deeply"), "{err}");
}

/// A chunk whose `count` is invalid, so reassembly fails and drains every pending request.
const BAD_CHUNK: &str =
    r#"{"type":"rpc_chunk","chunkId":"bad","index":0,"count":0,"byteLength":1,"data":"AA=="}"#;

fn drained_error(rx: &mut oneshot::Receiver<Result<DeepValue, ProcessError>>) -> ProcessError {
    match rx.try_recv().expect("the drain answered the request") {
        Ok(_) => panic!("a drain never answers with a response"),
        Err(err) => err,
    }
}

#[test]
fn a_chunk_failure_marks_a_prompt_as_response_lost() {
    let inner = test_inner();
    let mut prompt = register_as(&inner, "refract-1", true);
    handle_line(BAD_CHUNK, &inner);
    assert!(drained_error(&mut prompt).response_lost);
    assert!(inner.pending.lock().unwrap().is_empty());
}

#[test]
fn a_chunk_failure_still_fails_a_request_that_is_not_a_prompt() {
    let inner = test_inner();
    let mut tree = register_as(&inner, "refract-1", false);
    let mut prompt = register_as(&inner, "refract-2", true);
    handle_line(BAD_CHUNK, &inner);
    let err = drained_error(&mut tree);
    assert!(!err.response_lost);
    assert!(err.message.contains("failed reassembly"), "{err}");
    assert!(drained_error(&mut prompt).response_lost);
}

/// Reads stdin and never answers, so only a drain can resolve a request.
const SILENT_STUB: &str = "process.stdin.resume(); process.stdin.on('end', () => process.exit(0)); setInterval(() => {}, 1000);";

/// Sends a real `prompt` through `request()` while the test holds stdin, drains the pending
/// requests with a bad chunk before the line is written, then lets the write go (or fail, when
/// `close_stdin`). Returns the result and how many requests were left pending.
async fn prompt_drained_before_its_write(
    close_stdin: bool,
) -> (Result<Value, ProcessError>, usize) {
    let dir = crate::test_scratch::path(format!("refract-silent-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let script = dir.join("stub.js");
    tokio::fs::write(&script, SILENT_STUB).await.unwrap();
    let mut command = Command::new("node");
    command.arg(&script).current_dir(&dir);
    let process = OmpProcess::from_command(command).unwrap();

    let mut stdin = process.inner.stdin.lock().await;
    if close_stdin {
        *stdin = None;
    }
    let inner = process.inner.clone();
    let drain = async move {
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while inner.pending.lock().unwrap().is_empty() {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("request never registered its pending entry");
        handle_line(BAD_CHUNK, &inner);
        drop(stdin);
    };
    let prompt = json!({ "type": "prompt", "message": "hi" });
    let (result, ()) = tokio::join!(process.request(prompt, 20_000), drain);
    let left = process.inner.pending.lock().unwrap().len();
    stop_stub(process, dir).await;
    (result, left)
}

#[tokio::test]
async fn a_prompt_sent_through_request_is_response_lost_when_a_chunk_failure_lands_mid_write() {
    let (result, left) = prompt_drained_before_its_write(false).await;
    let err = result.expect_err("the drain answered the prompt");
    assert!(err.response_lost, "{err}");
    assert!(err.message.contains("failed reassembly"), "{err}");
    assert_eq!(left, 0);
}

#[tokio::test]
async fn a_prompt_whose_write_fails_after_a_drain_returns_the_write_error_not_response_lost() {
    let (result, left) = prompt_drained_before_its_write(true).await;
    let err = result.expect_err("the write failed");
    assert!(!err.response_lost, "{err}");
    assert!(err.message.contains("stdin is closed"), "{err}");
    assert_eq!(left, 0);
}

//! Runs the real sidecar executable for the startup paths that need no microphone or model.

use std::io::Write;
use std::process::{Command, Stdio};

fn sidecar() -> Command {
    Command::new(env!("CARGO_BIN_EXE_refract-voice"))
}

#[test]
fn an_invalid_thread_count_exits_with_code_2_before_reading_input() {
    let status = sidecar()
        .arg("--num-threads=abc")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .unwrap();

    assert_eq!(status.code(), Some(2));
}

#[test]
fn shutdown_exits_with_code_0() {
    let mut child = sidecar()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(b"{\"v\":1,\"type\":\"shutdown\",\"id\":1}\n")
        .unwrap();

    let output = child.wait_with_output().unwrap();

    assert_eq!(output.status.code(), Some(0));
    assert!(output.stdout.is_empty());
}

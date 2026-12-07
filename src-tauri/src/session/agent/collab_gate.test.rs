// Unit tests for `session::agent::collab_gate`.

use super::*;
use serde_json::json;

fn ready(version: &str) -> Value {
    json!({ "type": "ready", "version": version, "supportedProtocolVersions": [1, 2] })
}

fn commands(names: &[&str]) -> Vec<Value> {
    names
        .iter()
        .map(|name| json!({ "name": name, "source": "builtin" }))
        .collect()
}

#[test]
fn closed_for_an_omp_18_22_2_fixture() {
    let list = commands(&["new", "compact", "fast", "model"]);
    assert!(!collab_host_available(Some(&ready("18.22.2")), &list));
}

#[test]
fn closed_for_an_omp_19_x_fixture_with_unrelated_capabilities() {
    let mut frame = ready("19.3.0");
    frame["capabilities"] = json!({ "hostTools": true, "intentTracing": true });
    assert!(!collab_host_available(
        Some(&frame),
        &commands(&["new", "skill:review"])
    ));
}

#[test]
fn closed_before_any_ready_frame_or_command_list() {
    assert!(!collab_host_available(None, &[]));
}

#[test]
fn open_for_a_fixture_whose_ready_capabilities_list_collab() {
    let mut frame = ready("19.4.0");
    frame["capabilities"] = json!(["hostTools", "collabHost"]);
    assert!(collab_host_available(Some(&frame), &[]));
}

#[test]
fn open_for_a_fixture_whose_ready_capability_map_enables_collab() {
    let mut frame = ready("19.4.0");
    frame["capabilities"] = json!({ "collab": { "host": true } });
    assert!(collab_host_available(Some(&frame), &[]));
}

#[test]
fn open_for_a_fixture_that_advertises_the_collab_command() {
    let list = commands(&["new", "/collab"]);
    assert!(collab_host_available(Some(&ready("19.4.0")), &list));
}

#[test]
fn a_capability_switched_off_is_not_a_surface() {
    let mut frame = ready("19.4.0");
    frame["capabilities"] = json!({ "collab": false, "collabRoom": null });
    assert!(!collab_host_available(Some(&frame), &[]));
}

#[test]
fn a_collab_command_from_a_file_skill_or_extension_keeps_the_gate_closed() {
    for source in ["file", "skill", "extension", "custom"] {
        let list = vec![json!({ "name": "collab", "source": source })];
        assert!(
            !collab_host_available(Some(&ready("19.4.0")), &list),
            "{source}"
        );
    }
    // A builtin one in the same list still opens it.
    let mixed = vec![
        json!({ "name": "collab", "source": "file" }),
        json!({ "name": "collab", "source": "builtin" }),
    ];
    assert!(collab_host_available(None, &mixed));
}

#[test]
fn closed_for_a_fixture_whose_shape_differs() {
    for capabilities in [
        json!("collab"),
        json!(7),
        json!(null),
        json!([1, { "collab": true }]),
    ] {
        let mut frame = ready("19.4.0");
        frame["capabilities"] = capabilities;
        assert!(!collab_host_available(Some(&frame), &[]));
    }
    // Entries without a string name never open the gate, and `join`/`leave` alone are guest-only.
    let odd = vec![
        json!("collab"),
        json!({ "title": "collab" }),
        json!({ "name": 3 }),
    ];
    assert!(!collab_host_available(None, &odd));
    assert!(!collab_host_available(None, &commands(&["join", "leave"])));
}

#[tokio::test]
async fn the_session_state_carries_the_gate_as_a_boolean() {
    use crate::session::agent::pause_subagents::fixture::fixture;

    let fx = fixture(&[], &[]).await;
    assert_eq!(
        fx.agent.runtime_view().await["collabHostAvailable"],
        json!(false)
    );

    let report = json!({ "type": "available_commands_update", "commands": commands(&["collab"]) });
    fx.agent.handle_frame(report).await;
    assert_eq!(
        fx.agent.runtime_view().await["collabHostAvailable"],
        json!(true)
    );
}

#[tokio::test]
async fn the_session_list_row_and_status_event_carry_the_gate() {
    use crate::session::agent::pause_subagents::fixture::fixture;

    let fx = fixture(&[], &[]).await;
    assert_eq!(
        fx.agent.summary_fields().await["collabHostAvailable"],
        json!(false)
    );

    let report = json!({ "type": "available_commands_update", "commands": commands(&["collab"]) });
    fx.agent.handle_frame(report).await;

    assert_eq!(
        fx.agent.summary_fields().await["collabHostAvailable"],
        json!(true)
    );
    let state = fx.agent.state.lock().await;
    assert_eq!(
        fx.agent.status_event_locked(&state)["collabHostAvailable"],
        json!(true)
    );
}

#[tokio::test]
async fn a_command_report_that_opens_the_gate_re_sends_the_status_event() {
    use crate::session::agent::pause_subagents::fixture::fixture;
    use std::sync::{Arc, Mutex};

    let fx = fixture(&[], &[]).await;
    let emitted = Arc::new(Mutex::new(0));
    let seen = emitted.clone();
    fx.agent
        .events
        .set_status_probe(move || *seen.lock().unwrap() += 1);

    let open = json!({ "type": "available_commands_update", "commands": commands(&["collab"]) });
    fx.agent.handle_frame(open.clone()).await;
    // The same report again changes nothing, so it must not re-send.
    fx.agent.handle_frame(open).await;
    let unrelated = json!({ "type": "available_commands_update", "commands": commands(&["new"]) });
    fx.agent.handle_frame(unrelated).await;

    // One for the gate opening, one for it closing again.
    assert_eq!(*emitted.lock().unwrap(), 2);
}

/// A real child that prints a `ready` frame carrying `capabilities`, then idles, so the frame
/// reaches the gate through the process reader, as it does in production.
async fn adopt_process_reporting(
    fx: &crate::session::agent::pause_subagents::fixture::Fixture,
    capabilities: Value,
) {
    use crate::omp::process::OmpProcess;
    use std::sync::Arc;

    let frame = json!({ "type": "ready", "capabilities": capabilities }).to_string();
    let mut command = tokio::process::Command::new("node");
    command
        .arg("-e")
        .arg("console.log(process.argv[1]); setInterval(() => {}, 1000);")
        .arg(frame);
    let process = Arc::new(OmpProcess::from_command(command).unwrap());
    fx.agent.state.lock().await.process = Some(process.clone());
    for _ in 0..200 {
        if process.with_ready_frame(|ready| ready.is_some()) {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    panic!("the stub process never reported ready");
}

#[tokio::test]
async fn a_ready_frame_with_a_collab_capability_opens_the_gate_and_re_sends_status() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    use std::sync::{Arc, Mutex};

    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    let emitted = Arc::new(Mutex::new(0));
    let seen = emitted.clone();
    fx.agent
        .events
        .set_status_probe(move || *seen.lock().unwrap() += 1);

    adopt_process_reporting(&fx, json!(["hostTools", "collabHost"])).await;
    fx.agent.handle_frame(ready("19.4.0")).await;

    assert_eq!(
        fx.agent.runtime_view().await["collabHostAvailable"],
        json!(true)
    );
    assert_eq!(*emitted.lock().unwrap(), 1);
    let process = fx.agent.state.lock().await.process.take().unwrap();
    process.stop().await;
}

#[tokio::test]
async fn a_ready_frame_without_a_collab_capability_leaves_the_gate_closed_and_silent() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    use std::sync::{Arc, Mutex};

    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    let emitted = Arc::new(Mutex::new(0));
    let seen = emitted.clone();
    fx.agent
        .events
        .set_status_probe(move || *seen.lock().unwrap() += 1);

    adopt_process_reporting(&fx, json!({ "hostTools": true })).await;
    fx.agent.handle_frame(ready("19.3.0")).await;

    assert_eq!(
        fx.agent.runtime_view().await["collabHostAvailable"],
        json!(false)
    );
    assert_eq!(*emitted.lock().unwrap(), 0);
    let process = fx.agent.state.lock().await.process.take().unwrap();
    process.stop().await;
}

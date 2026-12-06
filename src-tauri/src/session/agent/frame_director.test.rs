use serde_json::{json, Value};

use crate::session::agent::pause_subagents::fixture::{fixture, Fixture};
use crate::session::working_mode::set_launched_director_for_test;

fn approval(id: &str, tool: &str) -> Value {
    json!({
        "type": "extension_ui_request",
        "id": id,
        "method": "select",
        "title": format!("Allow tool: {tool}"),
        "options": ["Allow", "Deny"],
    })
}

async fn launched(director: bool) -> Fixture {
    let fx = fixture(&[], &[]).await;
    set_launched_director_for_test(&fx.agent, director).await;
    fx
}

#[tokio::test]
async fn a_director_launch_refuses_an_mcp_approval_the_overlay_missed() {
    let fx = launched(true).await;

    fx.agent
        .handle_frame(approval("mcp-1", "mcp__alpha__one"))
        .await;
    fx.until_rpc("extension_ui_response").await;

    let replies: Vec<Value> = fx
        .rpcs()
        .await
        .into_iter()
        .filter(|cmd| cmd["type"] == "extension_ui_response")
        .collect();
    assert_eq!(
        replies,
        vec![json!({ "type": "extension_ui_response", "id": "mcp-1", "value": "Deny" })]
    );
    assert!(fx.agent.pending_requests().await.is_empty());
    assert_eq!(
        fx.notices().await,
        vec![
            "Director mode refused mcp__alpha__one: a Director does not use MCP tools. Staff can."
                .to_string()
        ]
    );
    fx.finish().await;
}

#[tokio::test]
async fn a_director_launch_leaves_a_non_mcp_approval_to_the_developer() {
    let fx = launched(true).await;

    fx.agent.handle_frame(approval("bash-1", "bash")).await;

    assert_eq!(fx.agent.pending_requests().await.len(), 1);
    assert!(fx.notices().await.is_empty());
    fx.finish().await;
}

#[tokio::test]
async fn a_standard_launch_leaves_an_mcp_approval_to_the_developer() {
    let fx = launched(false).await;

    fx.agent
        .handle_frame(approval("mcp-2", "mcp__alpha__one"))
        .await;

    assert_eq!(fx.agent.pending_requests().await.len(), 1);
    assert!(fx.notices().await.is_empty());
    fx.finish().await;
}

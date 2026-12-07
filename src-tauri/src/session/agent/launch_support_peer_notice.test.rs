// Unit tests for the launch-time peer notice in `launch_support`, loaded via `#[path]`.
use super::*;
use crate::session::subagents::test_support::agent_fixture;

fn personal_row(name: &str) -> Session {
    serde_json::from_value(json!({
        "id": "personal-1",
        "kind": "personal",
        "name": name,
        "createdAt": "2026-12-07T00:00:00.000Z",
        "lastActivityAt": "2026-12-07T00:00:00.000Z",
    }))
    .unwrap()
}

async fn project_row(agent: &SessionAgent, id: &str) -> Session {
    agent
        .registry
        .lock()
        .await
        .get_session(id)
        .expect("the fixture's project row")
        .clone()
}

#[tokio::test]
async fn a_launch_reads_the_live_name_and_switch_for_each_kind() {
    let fx = agent_fixture(false).await;
    let personal = personal_row("Skippy");
    fx.agent
        .registry
        .lock()
        .await
        .add_session(personal.clone())
        .await
        .unwrap();
    let project = project_row(&fx.agent, &fx.id).await;

    for messageable in [true, false] {
        fx.agent
            .settings
            .lock()
            .await
            .set_personal_agent_messageable(messageable)
            .await
            .unwrap();
        let for_personal = PeerNotice::PersonalAgent {
            name: "Skippy".to_string(),
            messageable,
        };
        let for_project = PeerNotice::Project {
            personal_name: messageable.then(|| "Skippy".to_string()),
        };

        let mut opts = OmpProcessOptions::new(fx.dir.clone(), ProcApprovalMode::Ask);
        apply_rule_flags(&fx.agent, &personal, &mut opts).await;
        assert_eq!(
            opts.peer_notice,
            Some(for_personal),
            "personal, switch {messageable}"
        );

        apply_rule_flags(&fx.agent, &project, &mut opts).await;
        assert_eq!(
            opts.peer_notice,
            Some(for_project),
            "project, switch {messageable}"
        );
    }
}

#[tokio::test]
async fn a_rename_reaches_the_next_launch() {
    let fx = agent_fixture(false).await;
    {
        let mut registry = fx.agent.registry.lock().await;
        registry.add_session(personal_row("Skippy")).await.unwrap();
        registry
            .update_session_name("personal-1", "Jarvis".to_string())
            .await
            .unwrap();
    }
    let project = project_row(&fx.agent, &fx.id).await;

    assert_eq!(
        peer_notice_for_launch(&fx.agent, &project).await,
        Some(PeerNotice::Project {
            personal_name: Some("Jarvis".to_string())
        })
    );
}

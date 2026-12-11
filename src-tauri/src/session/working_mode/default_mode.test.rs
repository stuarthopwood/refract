use super::*;
use crate::session::subagents::test_support::{
    agent_fixture, manager_fixture, row_fixture, AgentFixture,
};
use crate::session::working_mode::{ensure_loaded, keep_modes_in_scratch_for_test};
use crate::store::session_kind::SessionKind;

async fn started(fx: &AgentFixture) -> WorkingMode {
    keep_modes_in_scratch_for_test(fx.dir.clone());
    ensure_loaded(&fx.agent).await;
    fx.agent.with_working_mode_state(|s| s.mode).await
}

async fn pick(fx: &AgentFixture, mode: WorkingMode) {
    fx.agent
        .settings()
        .lock()
        .await
        .set_default_working_mode(mode)
        .await
        .unwrap();
}

async fn director_notices(fx: &AgentFixture) -> usize {
    fx.agent
        .notice_texts_for_test()
        .await
        .iter()
        .filter(|text| text.as_str() == DIRECTOR_NOTICE)
        .count()
}

#[tokio::test]
async fn a_root_session_starts_in_director_until_a_mode_is_picked() {
    let fx = agent_fixture(false).await;

    assert_eq!(started(&fx).await, WorkingMode::Director);
}

#[tokio::test]
async fn a_root_session_starts_in_each_picked_mode() {
    for mode in [
        WorkingMode::Interactive,
        WorkingMode::Plan,
        WorkingMode::Grill,
        WorkingMode::Director,
    ] {
        let fx = agent_fixture(false).await;
        pick(&fx, mode).await;

        assert_eq!(started(&fx).await, mode);
    }
}

#[tokio::test]
async fn a_stored_mode_wins_over_the_picker() {
    let fx = agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    pick(&fx, WorkingMode::Plan).await;
    crate::session::working_mode::set_mode(&fx.agent, "grill")
        .await
        .unwrap();
    pick(&fx, WorkingMode::Director).await;

    assert_eq!(
        crate::session::working_mode::store::load(fx.agent.session_id()).await,
        Some(WorkingMode::Grill)
    );
    assert_eq!(director_notices(&fx).await, 0);
}

#[tokio::test]
async fn a_manager_starts_interactive_whatever_the_picker_says() {
    let fx = manager_fixture().await;
    pick(&fx, WorkingMode::Director).await;

    assert_eq!(started(&fx).await, WorkingMode::Interactive);
}

#[tokio::test]
async fn a_child_another_agent_created_starts_interactive() {
    let fx = row_fixture(|row| row.parent_session_id = Some("session-parent".to_string())).await;
    pick(&fx, WorkingMode::Director).await;

    assert_eq!(started(&fx).await, WorkingMode::Interactive);
}

#[tokio::test]
async fn the_personal_agent_starts_interactive() {
    let fx = row_fixture(|row| row.kind = SessionKind::Personal).await;
    pick(&fx, WorkingMode::Director).await;

    assert_eq!(started(&fx).await, WorkingMode::Interactive);
}

#[tokio::test]
async fn the_director_notice_is_shown_once_however_often_it_is_announced() {
    let fx = agent_fixture(false).await;

    assert_eq!(started(&fx).await, WorkingMode::Director);
    announce_director_default(&fx.agent).await;
    announce_director_default(&fx.agent).await;

    assert_eq!(director_notices(&fx).await, 1);
    assert!(
        fx.agent
            .settings()
            .lock()
            .await
            .get()
            .default_working_mode
            .notice_seen
    );
}

#[tokio::test]
async fn a_session_that_finds_the_flag_set_shows_no_notice() {
    let fx = agent_fixture(false).await;
    fx.agent
        .settings()
        .lock()
        .await
        .mark_default_mode_notice_seen()
        .await
        .unwrap();

    assert_eq!(started(&fx).await, WorkingMode::Director);
    assert_eq!(director_notices(&fx).await, 0);
}

#[tokio::test]
async fn a_loaded_session_does_not_announce_again() {
    let fx = agent_fixture(false).await;
    assert_eq!(started(&fx).await, WorkingMode::Director);

    ensure_loaded(&fx.agent).await;

    assert_eq!(director_notices(&fx).await, 1);
}

#[tokio::test]
async fn no_notice_is_shown_when_the_default_is_not_director() {
    for mode in [
        WorkingMode::Interactive,
        WorkingMode::Plan,
        WorkingMode::Grill,
    ] {
        let fx = agent_fixture(false).await;
        pick(&fx, mode).await;

        started(&fx).await;

        assert_eq!(director_notices(&fx).await, 0, "{mode:?}");
        assert!(
            !fx.agent
                .settings()
                .lock()
                .await
                .get()
                .default_working_mode
                .notice_seen
        );
    }
}

#[tokio::test]
async fn no_notice_is_shown_for_sessions_that_never_take_the_picker() {
    for fx in [
        manager_fixture().await,
        row_fixture(|row| row.parent_session_id = Some("session-parent".to_string())).await,
        row_fixture(|row| row.kind = SessionKind::Personal).await,
    ] {
        pick(&fx, WorkingMode::Director).await;

        started(&fx).await;

        assert_eq!(director_notices(&fx).await, 0);
        assert!(
            !fx.agent
                .settings()
                .lock()
                .await
                .get()
                .default_working_mode
                .notice_seen
        );
    }
}

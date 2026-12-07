use super::*;
use crate::session::subagents::test_support::{agent_fixture, manager_fixture};
use crate::session::working_mode::{decorate_prompt, enter_director, is_director, set_mode};

#[tokio::test]
async fn a_managers_first_turn_carries_the_instruction_after_the_envelope() {
    let fx = manager_fixture().await;

    let turn =
        decorate_first_turn(&fx.agent, "<parent-session>go</parent-session>".to_string()).await;

    assert_eq!(
        turn,
        format!("<parent-session>go</parent-session>{HIDDEN_INSTRUCTION_OPEN}{INSTRUCTION}")
    );
}

#[tokio::test]
async fn a_session_that_is_not_a_manager_keeps_its_first_turn_as_sent() {
    let fx = agent_fixture(false).await;

    assert_eq!(decorate_first_turn(&fx.agent, "go".to_string()).await, "go");
}

#[tokio::test]
async fn a_managers_later_prompts_are_not_decorated() {
    let fx = manager_fixture().await;

    assert_eq!(
        decorate_prompt(&fx.agent, "next step".to_string()).await,
        "next step"
    );
}

#[tokio::test]
async fn a_manager_cannot_be_set_to_director() {
    let fx = manager_fixture().await;

    let err = set_mode(&fx.agent, "director").await.unwrap_err();

    assert_eq!(err.code, "invalid-argument");
    assert!(err.message.contains("Manager"), "{}", err.message);
    assert!(!is_director(&fx.agent).await);
}

#[tokio::test]
async fn the_director_command_is_refused_for_a_manager_with_the_same_reason() {
    let fx = manager_fixture().await;

    let err = enter_director(&fx.agent).await.unwrap_err();

    assert_eq!(err.code, "invalid-argument");
    assert!(err.message.contains("Manager"), "{}", err.message);
    assert!(!is_director(&fx.agent).await);
}

#[tokio::test]
async fn a_session_that_is_not_a_manager_can_still_enter_director() {
    let fx = agent_fixture(false).await;
    crate::session::working_mode::keep_modes_in_scratch_for_test(fx.dir.clone());

    assert!(set_mode(&fx.agent, "director").await.is_ok());
    assert!(is_director(&fx.agent).await);
}

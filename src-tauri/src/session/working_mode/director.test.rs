use std::cell::Cell;

use super::*;

#[tokio::test(start_paused = true)]
async fn a_switch_that_waits_for_the_turn_reports_after_turn_without_polling() {
    let polls = Cell::new(0);

    let entered = entered(true, true, || {
        polls.set(polls.get() + 1);
        async { false }
    })
    .await;

    assert_eq!(entered.unwrap(), Entered::AfterTurn);
    assert_eq!(polls.get(), 0, "the old process is still the one running");
}

#[tokio::test(start_paused = true)]
async fn a_session_with_no_process_is_ready_at_once() {
    let polls = Cell::new(0);

    let entered = entered(false, false, || {
        polls.set(polls.get() + 1);
        async { false }
    })
    .await;

    assert_eq!(entered.unwrap(), Entered::Ready);
    assert_eq!(polls.get(), 0);
}

#[tokio::test(start_paused = true)]
async fn a_live_process_is_ready_once_the_restart_settles() {
    let polls = Cell::new(0);

    let started = tokio::time::Instant::now();
    let entered = entered(true, false, || {
        polls.set(polls.get() + 1);
        let settled = polls.get() >= 4;
        async move { settled }
    })
    .await;

    assert_eq!(entered.unwrap(), Entered::Ready);
    assert_eq!(polls.get(), 4);
    assert_eq!(started.elapsed(), RELAUNCH_POLL * 3);
}

#[tokio::test(start_paused = true)]
async fn a_restart_that_never_settles_fails_at_the_wait_ceiling() {
    let started = tokio::time::Instant::now();

    let err = entered(true, false, || async { false }).await.unwrap_err();

    assert_eq!(err.code, "director-restart-timeout");
    assert!(err.message.contains("did not restart in time"));
    assert!(started.elapsed() >= RELAUNCH_WAIT);
    assert!(started.elapsed() < RELAUNCH_WAIT + RELAUNCH_POLL);
}

#[test]
fn a_launch_still_settling_mcp_tools_is_not_a_settled_relaunch() {
    let mut state = super::super::State::default();
    assert!(launch_settled(&state));

    state.set_settling_mcp(true);

    assert!(!launch_settled(&state));
}

#[test]
fn the_instruction_names_managers_only_while_use_managers_is_on() {
    let table = [
        (true, "refract_create_session", "Delegate to Staff only"),
        (false, "Delegate to Staff only", "refract_create_session"),
    ];
    for (use_managers, present, absent) in table {
        let text = instruction(use_managers);
        assert!(text.contains(present), "{use_managers}: {text}");
        assert!(!text.contains(absent), "{use_managers}: {text}");
        assert!(text.starts_with("Director mode is on"), "{text}");
    }
}

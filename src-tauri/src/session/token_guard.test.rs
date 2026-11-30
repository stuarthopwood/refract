// FR-347 (#1701, T1086): pins the existing `/shake` hold after omp's maintenance-paused notice.

use super::*;
use crate::omp::token_guard::shake::SHAKE_REGROWTH_TOKENS;

fn paused_state() -> State {
    let mut state = State::default();
    state.pause_if_current(state.counter.conversation);
    state
}

#[test]
fn a_pause_holds_the_shake_even_as_context_regrows_past_the_regrowth_gap() {
    let state = paused_state();

    assert!(!state.shake.needs_shake(Some(70_000)));
    assert!(!state
        .shake
        .needs_shake(Some(70_000 + SHAKE_REGROWTH_TOKENS)));
    assert!(!state.shake.needs_shake(Some(200_000)));
}

#[test]
fn a_recorded_shake_lifts_the_pause_and_then_needs_regrowth() {
    let mut state = paused_state();

    state.shake.record_post_shake(70_000);

    assert!(!state
        .shake
        .needs_shake(Some(70_000 + SHAKE_REGROWTH_TOKENS - 1)));
    assert!(state
        .shake
        .needs_shake(Some(70_000 + SHAKE_REGROWTH_TOKENS)));
}

#[test]
fn a_conversation_reset_lifts_the_hold() {
    let mut state = paused_state();

    state.counter.reset(0);
    state.shake.reset_baseline();
    state.shake.clear_suppression();

    assert!(state.shake.needs_shake(Some(70_000)));
}

#[test]
fn a_paused_notice_is_recognised_and_other_notices_are_not() {
    let paused = json!({ "message": "Compaction failed; pausing automatic maintenance" });
    assert!(shake::is_maintenance_paused_notice(&paused));
    assert!(!shake::is_maintenance_paused_notice(
        &json!({ "message": "hello" })
    ));
}

#[test]
fn no_frame_path_sends_a_compaction_pause_to_omp() {
    let source = include_str!("token_guard.rs");
    let production = source.split("#[cfg(test)]").next().unwrap();
    assert!(!production.contains("idle_compaction"));
    // Only stats reads and the `/shake` prompt leave this module; no idle-compaction command.
    assert!(!production.contains("set_auto_compaction"));
    assert!(!production.contains("pause_compaction"));
    assert_eq!(production.matches("json!({").count(), 2);
}

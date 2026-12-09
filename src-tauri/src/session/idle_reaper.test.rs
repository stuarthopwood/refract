// Which Sessions the idle reaper stops (#846). `select_idle` is pure, so the limit boundary and
// every reason to spare a Session are asserted directly.
use super::*;
use crate::session::subagents::test_support::agent_fixture;

const MIN: i64 = 60_000;
const NOW: i64 = 1_000 * MIN;

fn quiet_candidate(id: &str) -> Candidate {
    Candidate {
        id: id.to_string(),
        quiet: true,
        watched: false,
        last_activity_ms: Some(NOW - 90 * MIN),
        last_shown_ms: None,
        focus_lost_ms: None,
    }
}

fn select(limit_minutes: i64, candidates: &[Candidate]) -> Vec<String> {
    select_idle(Trigger::Timer, NOW, limit_minutes * MIN, candidates)
}

#[test]
fn a_session_idle_for_exactly_the_limit_is_chosen_and_one_millisecond_less_is_not() {
    let mut at_limit = quiet_candidate("at");
    at_limit.last_activity_ms = Some(NOW - 60 * MIN);
    let mut just_short = quiet_candidate("short");
    just_short.last_activity_ms = Some(NOW - 60 * MIN + 1);
    assert_eq!(select(60, &[at_limit, just_short]), ["at"]);
}

#[test]
fn only_the_sessions_past_the_limit_are_chosen_in_order() {
    let mut old = quiet_candidate("old");
    old.last_activity_ms = Some(NOW - 600 * MIN);
    let mut fresh = quiet_candidate("fresh");
    fresh.last_activity_ms = Some(NOW - 5 * MIN);
    assert_eq!(
        select(60, &[old, fresh, quiet_candidate("mid")]),
        ["old", "mid"]
    );
}

#[test]
fn a_session_that_is_not_quiet_is_never_chosen() {
    let mut busy = quiet_candidate("busy");
    busy.quiet = false;
    assert!(select(5, &[busy]).is_empty());
}

#[test]
fn a_session_watched_in_a_focused_window_is_never_chosen() {
    let mut watched = quiet_candidate("watched");
    watched.watched = true;
    assert!(select(5, &[watched]).is_empty());
}

#[test]
fn a_session_with_no_known_anchor_is_never_chosen() {
    let mut unknown = quiet_candidate("unknown");
    unknown.last_activity_ms = None;
    assert!(select(5, &[unknown]).is_empty());
}

#[test]
fn the_latest_moment_the_user_could_have_cared_is_the_anchor() {
    // Activity is old, but the user looked at the Session 10 minutes ago, so the hour has not run out.
    let mut shown = quiet_candidate("shown");
    shown.last_shown_ms = Some(NOW - 10 * MIN);
    // Same for a window that lost focus while the Session was open.
    let mut blurred = quiet_candidate("blurred");
    blurred.focus_lost_ms = Some(NOW - 10 * MIN);
    // A stale show stamp does not pull the anchor earlier than the activity.
    let mut stale_show = quiet_candidate("stale-show");
    stale_show.last_activity_ms = Some(NOW - 10 * MIN);
    stale_show.last_shown_ms = Some(NOW - 500 * MIN);
    assert!(select(60, &[shown, blurred, stale_show]).is_empty());
}

#[test]
fn a_session_with_only_a_show_stamp_is_judged_from_it() {
    let mut only_shown = quiet_candidate("only-shown");
    only_shown.last_activity_ms = None;
    only_shown.last_shown_ms = Some(NOW - 61 * MIN);
    assert_eq!(select(60, &[only_shown]), ["only-shown"]);
}

#[test]
fn no_candidates_selects_nothing() {
    assert!(select(5, &[]).is_empty());
}

#[tokio::test]
async fn the_limit_follows_the_setting_and_never_is_no_limit() {
    let fx = agent_fixture(false).await;
    for (minutes, expected) in [
        (Some(15), Some(15 * MIN)),
        (None, None),
        (Some(10_080), Some(10_080 * MIN)),
    ] {
        fx.manager
            .settings
            .lock()
            .await
            .set_idle_stop_minutes(minutes)
            .await
            .unwrap();
        assert_eq!(idle_limit_ms(&fx.manager).await, expected);
    }
}

#[tokio::test]
async fn a_session_open_in_a_pane_of_the_focused_window_is_watched() {
    let shown = agent_fixture(true).await;
    let hidden = agent_fixture(false).await;
    assert!(candidate(&shown.manager, &shown.agent).await.0.watched);
    assert!(!candidate(&hidden.manager, &hidden.agent).await.0.watched);
}

#[tokio::test]
async fn a_session_open_in_a_pane_of_an_unfocused_window_is_not_watched() {
    let shown = agent_fixture(true).await;
    let hidden = agent_fixture(false).await;
    for fx in [&shown, &hidden] {
        fx.manager
            .window_focus()
            .on_window_event(&tauri::WindowEvent::Focused(false));
    }

    let (open, _) = candidate(&shown.manager, &shown.agent).await;
    assert!(!open.watched);
    // Only an open Session anchors on the moment the window lost focus.
    assert!(open.focus_lost_ms.is_some());
    assert_eq!(
        candidate(&hidden.manager, &hidden.agent)
            .await
            .0
            .focus_lost_ms,
        None
    );
}

#[tokio::test]
async fn the_registry_stamp_anchors_a_session_the_app_has_not_touched_since_start() {
    let fx = agent_fixture(false).await;
    let (gathered, _) = candidate(&fx.manager, &fx.agent).await;
    assert_eq!(gathered.id, fx.id);
    assert_eq!(
        gathered.last_activity_ms,
        parse_iso_ms("2026-11-26T00:00:00.000Z")
    );
}

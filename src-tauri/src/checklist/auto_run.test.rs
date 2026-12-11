use super::*;
use crate::checklist::model::Alarm;
use crate::checklist::test_support::item;
use crate::checklist::time_box::iso;

const T: i64 = 1_800_000_000_000;

fn auto(when: AutoRunWhen, at: Option<i64>) -> Option<AutoRun> {
    Some(AutoRun {
        when,
        at: at.map(iso),
    })
}

fn due_step(due: i64, run: Option<AutoRun>) -> ChecklistItem {
    ChecklistItem {
        time_box: Some(TimeBox::Due { at: iso(due) }),
        alarm: Some(Alarm {
            on: true,
            warn_minutes: None,
        }),
        auto_run: run,
        ..item("i1")
    }
}

fn window_step(start: i64, end: i64, run: Option<AutoRun>) -> ChecklistItem {
    ChecklistItem {
        time_box: Some(TimeBox::Window {
            start: iso(start),
            end: iso(end),
        }),
        auto_run: run,
        ..item("i1")
    }
}

fn duration_step(run: Option<AutoRun>) -> ChecklistItem {
    ChecklistItem {
        time_box: Some(TimeBox::Duration { minutes: 10 }),
        auto_run: run,
        ..item("i1")
    }
}

fn entry(fired: Option<i64>, missed: Option<i64>) -> TimerEntry {
    TimerEntry {
        checklist_id: "p1".into(),
        item_id: "i1".into(),
        warned_at: None,
        due_fired_at: None,
        snoozed_until: None,
        run_fired_at: fired.map(iso),
        run_missed_at: missed.map(iso),
    }
}

#[test]
fn run_instant_follows_when_for_each_box_kind() {
    let due = due_step(T, auto(AutoRunWhen::Due, None));
    assert_eq!(run_instant(&due), Some(T));
    let due_at_set = due_step(T, auto(AutoRunWhen::At, Some(T - 5_000)));
    assert_eq!(run_instant(&due_at_set), Some(T - 5_000));
    let start = window_step(T, T + 60_000, auto(AutoRunWhen::WindowStart, None));
    assert_eq!(run_instant(&start), Some(T));
    let end = window_step(T, T + 60_000, auto(AutoRunWhen::Due, None));
    assert_eq!(run_instant(&end), Some(T + 60_000));
    let window_at = window_step(T, T + 60_000, auto(AutoRunWhen::At, Some(T + 1_000)));
    assert_eq!(run_instant(&window_at), Some(T + 1_000));
    assert_eq!(run_instant(&due_step(T, None)), None);
    // `windowStart` names a window's start only.
    let on_due_box = due_step(T, auto(AutoRunWhen::WindowStart, None));
    assert_eq!(run_instant(&on_due_box), None);
}

#[test]
fn duration_step_has_a_due_instant_only_once_started() {
    let mut step = duration_step(auto(AutoRunWhen::Due, None));
    assert_eq!(run_instant(&step), None);
    step.status = ItemStatus::InProgress;
    step.started_at = Some(iso(T));
    assert_eq!(run_instant(&step), Some(T + 600_000));
    // `windowStart` has no instant on a duration box, started or not.
    step.auto_run = auto(AutoRunWhen::WindowStart, None);
    assert_eq!(run_instant(&step), None);
    // `at` needs no start.
    let waiting = duration_step(auto(AutoRunWhen::At, Some(T)));
    assert_eq!(run_instant(&waiting), Some(T));
}

#[test]
fn state_table() {
    let step = due_step(T, auto(AutoRunWhen::Due, None));
    let cases = [
        ("no run", due_step(T, None), None, T, AutoRunState::Off),
        ("future", step.clone(), None, T - 1, AutoRunState::Armed),
        (
            "about to fire",
            step.clone(),
            None,
            T + 119_000,
            AutoRunState::Armed,
        ),
        (
            "late and unstamped",
            step.clone(),
            None,
            T + 121_000,
            AutoRunState::Missed,
        ),
        (
            "ran",
            step.clone(),
            Some(entry(Some(T + 1_000), None)),
            T + 5_000,
            AutoRunState::Ran,
        ),
        (
            "missed",
            step.clone(),
            Some(entry(None, Some(T + 1_000))),
            T + 5_000,
            AutoRunState::Missed,
        ),
        (
            "ran beats missed",
            step.clone(),
            Some(entry(Some(T + 1_000), Some(T + 1_000))),
            T + 5_000,
            AutoRunState::Ran,
        ),
        // The instant moved after the stamp was written, so the stamp is older than it.
        (
            "stamp before moved instant",
            step.clone(),
            Some(entry(Some(T - 60_000), None)),
            T + 5_000,
            AutoRunState::Armed,
        ),
        // A stamp for the instant settles it even when the clock reads earlier (a Run now before the moment).
        (
            "stamped before the moment",
            step,
            Some(entry(Some(T + 1_000), None)),
            T - 60_000,
            AutoRunState::Ran,
        ),
    ];
    for (name, item, entry, now, want) in cases {
        assert_eq!(state(&item, entry.as_ref(), now), want, "{name}");
    }
}

#[test]
fn a_step_whose_instant_is_not_known_yet_is_armed() {
    let step = duration_step(auto(AutoRunWhen::Due, None));
    assert_eq!(state(&step, None, T), AutoRunState::Armed);
}

#[test]
fn wire_names_are_lowercase() {
    let names: Vec<String> = [
        AutoRunState::Off,
        AutoRunState::Armed,
        AutoRunState::Ran,
        AutoRunState::Missed,
    ]
    .iter()
    .map(|s| {
        serde_json::to_value(s)
            .unwrap()
            .as_str()
            .unwrap()
            .to_string()
    })
    .collect();
    assert_eq!(names, ["off", "armed", "ran", "missed"]);
}

#[test]
fn instant_exactly_at_now_sends() {
    let step = due_step(T, auto(AutoRunWhen::Due, None));
    assert_eq!(plan_run(&step, None, T, false), RunPlan::Send);
}

#[test]
fn late_by_the_limit_sends_and_beyond_it_misses() {
    let step = due_step(T, auto(AutoRunWhen::Due, None));
    assert_eq!(plan_run(&step, None, T + 119_000, false), RunPlan::Send);
    assert_eq!(plan_run(&step, None, T + 120_000, false), RunPlan::Send);
    assert_eq!(plan_run(&step, None, T + 121_000, false), RunPlan::Miss);
}

#[test]
fn first_pass_misses_even_a_recent_instant() {
    let step = due_step(T, auto(AutoRunWhen::Due, None));
    assert_eq!(plan_run(&step, None, T + 10_000, true), RunPlan::Miss);
}

#[test]
fn future_off_and_complete_steps_do_nothing() {
    let step = due_step(T, auto(AutoRunWhen::Due, None));
    assert_eq!(plan_run(&step, None, T - 1, false), RunPlan::None);
    assert_eq!(plan_run(&due_step(T, None), None, T, false), RunPlan::None);
    let mut done = step;
    done.status = ItemStatus::Complete;
    assert_eq!(plan_run(&done, None, T, false), RunPlan::None);
    assert_eq!(plan_run(&done, None, T + 500_000, true), RunPlan::None);
}

#[test]
fn a_stamped_step_never_runs_again() {
    let step = due_step(T, auto(AutoRunWhen::Due, None));
    let fired = entry(Some(T + 1_000), None);
    let missed = entry(None, Some(T + 1_000));
    for now in [T + 2_000, T + 60_000, T + 500_000] {
        assert_eq!(plan_run(&step, Some(&fired), now, false), RunPlan::None);
        assert_eq!(plan_run(&step, Some(&missed), now, false), RunPlan::None);
    }
}

#[test]
fn a_clock_moved_back_leaves_fired_unsent_and_future_waiting() {
    let step = due_step(T, auto(AutoRunWhen::Due, None));
    let fired = entry(Some(T + 1_000), None);
    assert_eq!(
        plan_run(&step, Some(&fired), T - 300_000, false),
        RunPlan::None
    );
    let later = due_step(T + 600_000, auto(AutoRunWhen::Due, None));
    assert_eq!(plan_run(&later, None, T - 300_000, false), RunPlan::None);
}

#[test]
fn a_moved_instant_ignores_the_old_stamp() {
    let moved = due_step(T + 600_000, auto(AutoRunWhen::Due, None));
    let old = entry(Some(T + 1_000), None);
    assert_eq!(
        plan_run(&moved, Some(&old), T + 600_000, false),
        RunPlan::Send
    );
}

#[test]
fn window_start_runs_at_the_start_not_the_end() {
    let step = window_step(T, T + 3_600_000, auto(AutoRunWhen::WindowStart, None));
    assert_eq!(plan_run(&step, None, T, false), RunPlan::Send);
    assert_eq!(plan_run(&step, None, T - 1, false), RunPlan::None);
}

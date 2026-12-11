use super::*;
use crate::checklist::changes::user_changes;
use crate::checklist::model::{Alarm, ChecklistFile, TimeBox};
use crate::checklist::store::LiveSession;
use crate::checklist::test_support::{checklist, item, READER};

fn file_with(items: Vec<crate::checklist::model::ChecklistItem>) -> ChecklistFile {
    let mut file = ChecklistFile::empty();
    file.active = Some(checklist(items));
    file
}

fn stamped(file: &mut ChecklistFile, id: &str) {
    stamp_warned(file, "p1", id, 1_000);
    stamp_due_fired(file, "p1", id, 2_000);
    set_snooze(file, "p1", id, Some(3_000));
}

#[test]
fn stamps_and_snooze_live_in_one_entry_per_step() {
    let mut file = file_with(vec![item("i1")]);
    stamped(&mut file, "i1");

    assert_eq!(file.timers.len(), 1);
    let entry = find_entry(&file, "p1", "i1").unwrap();
    assert_eq!(entry.warned_at.as_deref(), Some("1970-01-01T00:00:01.000Z"));
    assert!(entry.due_fired_at.is_some() && entry.snoozed_until.is_some());
    assert!(!is_blank(entry));
}

#[test]
fn clearing_the_snooze_leaves_the_stamps() {
    let mut file = file_with(vec![item("i1")]);
    stamped(&mut file, "i1");
    set_snooze(&mut file, "p1", "i1", None);

    let entry = find_entry(&file, "p1", "i1").unwrap();
    assert!(entry.snoozed_until.is_none() && entry.warned_at.is_some());
}

#[test]
fn prune_drops_entries_of_a_removed_step() {
    let mut file = file_with(vec![item("i1")]);
    stamped(&mut file, "i1");
    stamped(&mut file, "gone");

    prune(&mut file);

    assert!(find_entry(&file, "p1", "i1").is_some());
    assert!(find_entry(&file, "p1", "gone").is_none());
}

#[test]
fn prune_drops_entries_of_a_completed_step() {
    let mut done = item("i1");
    done.status = ItemStatus::Complete;
    let mut file = file_with(vec![done]);
    stamped(&mut file, "i1");

    prune(&mut file);

    assert!(file.timers.is_empty());
}

#[test]
fn prune_drops_entries_of_an_archived_or_replaced_checklist() {
    let mut file = file_with(vec![item("i1")]);
    stamp_warned(&mut file, "old", "i1", 1_000);
    stamped(&mut file, "i1");

    prune(&mut file);

    assert!(file.timers.iter().all(|e| e.checklist_id == "p1"));
    file.active = None;
    prune(&mut file);
    assert!(file.timers.is_empty());
}

#[test]
fn snooze_step_never_runs_past_a_future_due_instant() {
    let mut timed = item("i1");
    timed.time_box = Some(TimeBox::Due {
        at: iso(1_000 * 60_000),
    });
    let mut file = file_with(vec![timed]);

    let until = snooze_step(&mut file, "p1", "i1", 15, 990 * 60_000).unwrap();

    assert_eq!(until, 1_000 * 60_000);
    assert_eq!(
        find_entry(&file, "p1", "i1").unwrap().snoozed_until,
        Some(iso(until))
    );
}

#[test]
fn snooze_step_after_the_due_alarm_runs_the_full_time() {
    let mut timed = item("i1");
    timed.time_box = Some(TimeBox::Due {
        at: iso(1_000 * 60_000),
    });
    timed.alarm = Some(Alarm {
        on: true,
        warn_minutes: Some(5),
    });
    let mut file = file_with(vec![timed]);
    stamp_due_fired(&mut file, "p1", "i1", 1_000 * 60_000);

    let until = snooze_step(&mut file, "p1", "i1", 10, 1_001 * 60_000).unwrap();

    assert_eq!(until, 1_011 * 60_000);
}

#[test]
fn snooze_step_refuses_a_complete_step_and_an_unknown_one() {
    let mut done = item("i1");
    done.status = ItemStatus::Complete;
    let mut file = file_with(vec![done, item("i2")]);

    let complete = snooze_step(&mut file, "p1", "i1", 5, 0).unwrap_err();
    let wrong_list = snooze_step(&mut file, "zz", "i2", 5, 0).unwrap_err();
    let unknown = snooze_step(&mut file, "p1", "nope", 5, 0).unwrap_err();

    assert_eq!(complete.code, ErrorCode::ItemComplete);
    assert_eq!(wrong_list.code, ErrorCode::InvalidInput);
    assert_eq!(unknown.code, ErrorCode::UnknownItem);
    assert!(file.timers.is_empty());
}

#[tokio::test]
async fn a_snooze_emits_the_update_and_leaves_rev_and_user_changes_alone() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(ChecklistStore::new(dir.path().to_path_buf()));
    let live = |id: &str| LiveSession::check(id, |_| true, |_| false).unwrap();
    store
        .apply(&live("s1"), |f| {
            f.active = Some(checklist(vec![item("i1")]));
            Ok(())
        })
        .await
        .unwrap();
    let before = store
        .read(&live("s1"), |f| {
            let list = f.active.clone().unwrap();
            (list.rev, user_changes(&list, READER).changes.len())
        })
        .await
        .unwrap();
    let (tx, rx) = std::sync::mpsc::channel();

    let until = snooze(
        &store,
        live("s1"),
        "p1".into(),
        "i1".into(),
        5,
        60_000,
        move |list, _| tx.send(list.rev).unwrap(),
    )
    .await
    .unwrap();

    assert_eq!(until, 360_000);
    assert_eq!(rx.try_recv().unwrap(), before.0);
    let after = store
        .read(&live("s1"), |f| {
            let list = f.active.clone().unwrap();
            (
                list.rev,
                user_changes(&list, READER).changes.len(),
                f.timers.len(),
            )
        })
        .await
        .unwrap();
    assert_eq!((after.0, after.1), before);
    assert_eq!(after.2, 1);
}

#[test]
fn a_run_stamp_alone_keeps_the_entry_and_a_blank_one_is_dropped() {
    let mut file = file_with(vec![item("i1")]);
    stamp_run_missed(&mut file, "p1", "i1", 5_000);
    assert!(!is_blank(find_entry(&file, "p1", "i1").unwrap()));
    stamp_run_fired(&mut file, "p1", "i1", 6_000);

    prune(&mut file);
    assert_eq!(file.timers.len(), 1);
    rearm_run(&mut file, "p1", "i1");

    assert!(file.timers.is_empty());
}

#[test]
fn rearm_run_clears_both_run_stamps_and_keeps_the_alarm_ones() {
    let mut file = file_with(vec![item("i1")]);
    stamped(&mut file, "i1");
    stamp_run_fired(&mut file, "p1", "i1", 4_000);
    stamp_run_missed(&mut file, "p1", "i1", 5_000);

    rearm_run(&mut file, "p1", "i1");

    let entry = find_entry(&file, "p1", "i1").unwrap();
    assert!(entry.run_fired_at.is_none() && entry.run_missed_at.is_none());
    assert!(entry.warned_at.is_some() && entry.due_fired_at.is_some());
}

#[test]
fn rearm_run_clears_a_stamp_that_is_ahead_of_a_clock_moved_back() {
    let mut file = file_with(vec![item("i1")]);
    stamp_run_fired(&mut file, "p1", "i1", 9_000_000);

    rearm_run(&mut file, "p1", "i1");

    assert!(file.timers.is_empty());
}

#[test]
fn rearm_run_for_a_step_with_no_entry_changes_nothing() {
    let mut file = file_with(vec![item("i1")]);
    rearm_run(&mut file, "p1", "i1");
    assert!(file.timers.is_empty());
}

#[test]
fn prune_drops_run_stamps_of_gone_or_complete_steps() {
    let mut done = item("i2");
    done.status = ItemStatus::Complete;
    let mut file = file_with(vec![item("i1"), done]);
    for id in ["i1", "i2", "gone"] {
        stamp_run_fired(&mut file, "p1", id, 1_000);
    }

    prune(&mut file);

    assert_eq!(file.timers.len(), 1);
    assert_eq!(file.timers[0].item_id, "i1");
}

#[tokio::test]
async fn a_run_stamp_written_through_the_store_leaves_rev_and_user_changes_alone() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(ChecklistStore::new(dir.path().to_path_buf()));
    let live = |id: &str| LiveSession::check(id, |_| true, |_| false).unwrap();
    store
        .apply(&live("s1"), |f| {
            f.active = Some(checklist(vec![item("i1")]));
            Ok(())
        })
        .await
        .unwrap();
    let summary = |f: &ChecklistFile| {
        let list = f.active.clone().unwrap();
        (list.rev, user_changes(&list, READER).changes.len())
    };
    let before = store.read(&live("s1"), summary).await.unwrap();

    store
        .apply(&live("s1"), |f| {
            stamp_run_fired(f, "p1", "i1", 60_000);
            Ok(())
        })
        .await
        .unwrap();

    let after = store.read(&live("s1"), summary).await.unwrap();
    assert_eq!(after, before);
    let stamped = store
        .read(&live("s1"), |f| f.timers[0].run_fired_at.clone())
        .await
        .unwrap();
    assert_eq!(stamped, Some(iso(60_000)));
}

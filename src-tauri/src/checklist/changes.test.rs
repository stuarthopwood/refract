use serde_json::json;

use super::*;
use crate::checklist::agent_ops::apply_agent;
use crate::checklist::developer_ops::apply_developer;
use crate::checklist::manager_ops::{apply_scoped, Caller};
use crate::checklist::ops::{find, remove_item, ErrorCode};
use crate::checklist::test_support::{checklist, item, op, READER};
use crate::checklist::tree::Role;

fn dev(list: &Checklist, value: serde_json::Value) -> Checklist {
    apply_developer(list, list.rev, &op(value))
        .unwrap()
        .checklist
}

fn two_items() -> Checklist {
    checklist(vec![item("i1"), item("i2"), item("i3")])
}

#[test]
fn user_changes_oldest_first_names_only() {
    let list = two_items();
    let list = dev(
        &list,
        json!({"op": "setValue", "id": "i2", "value": "TOPSECRET"}),
    );
    let list = dev(&list, json!({"op": "edit", "id": "i1", "text": "NEWTEXT"}));
    let list = dev(
        &list,
        json!({"op": "setStatus", "id": "i3", "status": "complete"}),
    );
    let list = dev(&list, json!({"op": "remove", "id": "i2"}));

    let set = user_changes(&list, READER);
    let revs: Vec<_> = set.changes.iter().map(|c| c.rev).collect();
    assert!(revs.windows(2).all(|w| w[0] <= w[1]), "{revs:?}");
    let ops: Vec<_> = set
        .changes
        .iter()
        .map(|c| (c.item_id.as_str(), c.op))
        .collect();
    assert_eq!(
        ops,
        [
            ("i1", OpKind::Edit),
            ("i3", OpKind::SetStatus),
            ("i2", OpKind::Remove),
        ]
    );
    assert_eq!(set.changes[0].fields, ["text"]);
    assert_eq!(set.changes[1].status, Some(ItemStatus::Complete));
    let rendered = format!("{set:?}");
    assert!(!rendered.contains("TOPSECRET") && !rendered.contains("NEWTEXT"));
    assert_eq!((set.more, set.seen_rev), (false, list.rev));
}

#[test]
fn agent_changes_are_not_reported() {
    let list = two_items();
    let applied = apply_agent(
        &list,
        READER,
        list.rev,
        &[op(json!({"op": "setStatus", "id": "i1", "status": "next"}))],
    )
    .unwrap();
    assert!(user_changes(&applied.checklist, READER).changes.is_empty());
}

#[test]
fn lost_result_returns_same_changes_again() {
    let list = dev(
        &two_items(),
        json!({"op": "setStatus", "id": "i1", "status": "complete"}),
    );
    assert_eq!(user_changes(&list, READER), user_changes(&list, READER));
    assert_eq!(list.cursor(READER).seen_rev, 0);
    assert_eq!(user_changes(&list, READER).changes.len(), 1);
}

#[test]
fn seen_rev_raises_to_min_base_issued() {
    let mut list = two_items();
    list.rev = 10;
    list.cursor_mut(READER).issued_seen_rev = 6;
    acknowledge(&mut list, READER, Some(4));
    assert_eq!(list.cursor(READER).seen_rev, 4);
    // Quoting past what was issued is clamped to the issued mark.
    acknowledge(&mut list, READER, Some(9));
    assert_eq!(list.cursor(READER).seen_rev, 6);
    // Never lowered.
    acknowledge(&mut list, READER, Some(2));
    acknowledge(&mut list, READER, None);
    assert_eq!(list.cursor(READER).seen_rev, 6);
}

#[test]
fn seen_rev_never_above_rev() {
    let mut list = two_items();
    list.rev = 10;
    list.cursor_mut(READER).issued_seen_rev = 50;
    acknowledge(&mut list, READER, Some(40));
    assert_eq!(list.cursor(READER).seen_rev, 10);
}

#[test]
fn issued_seen_rev_only_rises() {
    let mut list = two_items();
    issue_seen_rev(&mut list, READER, 7);
    issue_seen_rev(&mut list, READER, 3);
    assert_eq!(list.cursor(READER).issued_seen_rev, 7);
}

#[test]
fn twenty_changes_cap_sets_more_changes() {
    let mut list = checklist((1..=25).map(|n| item(&format!("i{n}"))).collect());
    for n in 1..=25 {
        list = dev(
            &list,
            json!({"op": "setStatus", "id": format!("i{n}"), "status": "next"}),
        );
    }
    let set = user_changes(&list, READER);
    assert_eq!(set.changes.len(), 20);
    assert!(set.more);
    let last = set.changes.last().unwrap().rev;
    assert_eq!(set.seen_rev, last);
    assert!(set.seen_rev < list.rev);

    // Quoting the returned seenRev delivers the rest, in order and without a gap.
    list.cursor_mut(READER).issued_seen_rev = set.seen_rev;
    acknowledge(&mut list, READER, Some(set.seen_rev));
    let rest = user_changes(&list, READER);
    assert_eq!(rest.changes.len(), 5);
    assert!(!rest.more);
    assert_eq!(rest.seen_rev, list.rev);
}

#[test]
fn quoting_rev_after_overflow_cannot_skip_changes() {
    let mut list = checklist((1..=25).map(|n| item(&format!("i{n}"))).collect());
    for n in 1..=25 {
        list = dev(
            &list,
            json!({"op": "setStatus", "id": format!("i{n}"), "status": "next"}),
        );
    }
    let set = user_changes(&list, READER);
    list.cursor_mut(READER).issued_seen_rev = set.seen_rev;
    let rev = list.rev;
    acknowledge(&mut list, READER, Some(rev));
    assert_eq!(list.cursor(READER).seen_rev, set.seen_rev);
    assert_eq!(user_changes(&list, READER).changes.len(), 5);
}

#[test]
fn removed_pruned_at_or_below_seen_rev() {
    let list = dev(&two_items(), json!({"op": "remove", "id": "i1"}));
    let mut list = dev(&list, json!({"op": "remove", "id": "i2"}));
    assert_eq!(list.removed.len(), 2);
    list.cursor_mut(READER).issued_seen_rev = list.rev;
    let rev = list.removed[0].rev;
    acknowledge(&mut list, READER, Some(rev));
    assert_eq!(list.removed.len(), 1);
    assert_eq!(list.removed[0].id, "i2");
}

#[test]
fn removed_capped_at_40_ids_still_retired() {
    let mut list = checklist((1..=40).map(|n| item(&format!("i{n}"))).collect());
    for n in 1..=40 {
        remove_item(&mut list, &format!("i{n}"), n, Actor::Developer).unwrap();
    }
    let mut list2 = list.clone();
    list2.items.push(item("i41"));
    list2.next_item_seq = 42;
    remove_item(&mut list2, "i41", 41, Actor::Developer).unwrap();
    assert_eq!(list2.removed.len(), 40);
    assert!(list2.removed.iter().all(|r| r.id != "i1"));
    assert_eq!(find(&list2, "i1").unwrap_err().code, ErrorCode::ItemRemoved);
}

#[test]
fn watermark_persisted_with_own_op() {
    let mut list = dev(
        &two_items(),
        json!({"op": "setStatus", "id": "i1", "status": "complete"}),
    );
    let rev = list.rev;
    issue_seen_rev(&mut list, READER, rev);
    let quoted = list.rev;

    let mut applied = apply_agent(
        &list,
        READER,
        quoted,
        &[op(json!({"op": "setValue", "id": "i2", "value": "v"}))],
    )
    .unwrap()
    .checklist;
    acknowledge(&mut applied, READER, Some(quoted));
    assert_eq!(applied.cursor(READER).seen_rev, quoted);
    assert_eq!(get_value(&applied, "i2"), Some("v"));
    assert!(user_changes(&applied, READER).changes.is_empty());

    // A refused call returns no checklist, so its watermark never reaches the file.
    let refused = apply_agent(
        &list,
        READER,
        quoted,
        &[op(json!({"op": "remove", "id": "i9"}))],
    );
    assert!(refused.is_err());
    assert_eq!(list.cursor(READER).seen_rev, 0);
}

const DIRECTOR: &str = "d1";
const MANAGER: &str = "m1";

fn tree_list() -> Checklist {
    let mut mine = item("i2");
    mine.assignee = Some(MANAGER.into());
    let mut list = checklist(vec![item("i1"), mine, item("i3")]);
    list.readers.clear();
    for reader in [DIRECTOR, MANAGER] {
        list.cursor_mut(reader).issued_seen_rev = list.rev;
    }
    list
}

fn manager_edit(list: &Checklist, id: &str, status: &str) -> Checklist {
    let caller = Caller {
        session_id: MANAGER,
        role: Role::Manager,
    };
    let ops = [op(json!({"op": "setStatus", "id": id, "status": status}))];
    apply_scoped(list, &caller, &[MANAGER.to_string()], list.rev, &ops)
        .unwrap()
        .checklist
}

#[test]
fn a_managers_get_leaves_the_directors_user_changes_intact() {
    let mut list = dev(
        &tree_list(),
        json!({"op": "setStatus", "id": "i1", "status": "complete"}),
    );

    // The Manager reads, confirms and moves its own watermark past the developer's change.
    let seen = user_changes(&list, MANAGER);
    issue_seen_rev(&mut list, MANAGER, seen.seen_rev);
    acknowledge(&mut list, MANAGER, Some(seen.seen_rev));

    assert_eq!(list.cursor(MANAGER).seen_rev, list.rev);
    assert_eq!(list.cursor(DIRECTOR).seen_rev, 0);
    let director = user_changes(&list, DIRECTOR);
    assert_eq!(director.changes.len(), 1);
    assert_eq!(director.changes[0].item_id, "i1");
    // A removal record outlives the faster reader's pass until the Director has seen it too.
    let mut removed = dev(&list, json!({"op": "remove", "id": "i3"}));
    let rev = removed.rev;
    issue_seen_rev(&mut removed, MANAGER, rev);
    acknowledge(&mut removed, MANAGER, Some(rev));
    assert_eq!(removed.removed.len(), 1);
    issue_seen_rev(&mut removed, DIRECTOR, rev);
    acknowledge(&mut removed, DIRECTOR, Some(rev));
    assert!(removed.removed.is_empty());
}

#[test]
fn a_managers_step_change_shows_in_the_directors_peer_changes_only() {
    let list = manager_edit(&tree_list(), "i2", "in_progress");

    let director = peer_changes(&list, DIRECTOR);
    assert_eq!(
        director.changes,
        [PeerChange {
            rev: list.rev,
            item_id: "i2".into(),
            by: MANAGER.into(),
            status: ItemStatus::InProgress,
        }]
    );
    assert!(!director.more);
    assert!(peer_changes(&list, MANAGER).changes.is_empty());
    assert!(user_changes(&list, DIRECTOR).changes.is_empty());
}

#[test]
fn peer_changes_stop_once_the_reader_has_seen_them_and_skip_developer_edits() {
    let mut list = manager_edit(&tree_list(), "i2", "in_progress");
    let rev = list.rev;
    issue_seen_rev(&mut list, DIRECTOR, rev);
    acknowledge(&mut list, DIRECTOR, Some(rev));
    assert!(peer_changes(&list, DIRECTOR).changes.is_empty());

    // A developer edit of the Manager's step is theirs to report, not the Manager's.
    let list = dev(
        &list,
        json!({"op": "setStatus", "id": "i2", "status": "next"}),
    );
    assert!(peer_changes(&list, DIRECTOR).changes.is_empty());
    assert_eq!(user_changes(&list, DIRECTOR).changes.len(), 1);
}

#[test]
fn peer_changes_keep_the_newest_ten_oldest_first() {
    let mut list = tree_list();
    list.items = (1..=12)
        .map(|n| {
            let mut it = item(&format!("i{n}"));
            it.assignee = Some(MANAGER.into());
            it
        })
        .collect();
    for n in 1..=12 {
        list = manager_edit(&list, &format!("i{n}"), "next");
    }
    let set = peer_changes(&list, DIRECTOR);
    let ids: Vec<_> = set.changes.iter().map(|c| c.item_id.as_str()).collect();
    assert_eq!(
        ids,
        ["i3", "i4", "i5", "i6", "i7", "i8", "i9", "i10", "i11", "i12"]
    );
    assert!(set.more);
}

#[test]
fn eleven_peer_changes_in_one_batch_give_the_newest_ten_and_are_then_delivered() {
    let mut list = tree_list();
    list.items = (1..=11)
        .map(|n| {
            let mut it = item(&format!("i{n}"));
            it.assignee = Some(MANAGER.into());
            it
        })
        .collect();
    let caller = Caller {
        session_id: MANAGER,
        role: Role::Manager,
    };
    let ops: Vec<_> = (1..=11)
        .map(|n| op(json!({"op": "setStatus", "id": format!("i{n}"), "status": "next"})))
        .collect();
    let mut list = apply_scoped(&list, &caller, &[MANAGER.to_string()], list.rev, &ops)
        .unwrap()
        .checklist;

    let set = peer_changes(&list, DIRECTOR);
    assert_eq!(set.changes.len(), 10);
    assert!(set.changes.iter().all(|c| c.rev == list.rev));
    assert!(set.more);

    // The result carries `rev`, so the next read finds nothing instead of the same ten again.
    let seen = user_changes(&list, DIRECTOR).seen_rev;
    assert_eq!(seen, list.rev);
    issue_seen_rev(&mut list, DIRECTOR, seen);
    acknowledge(&mut list, DIRECTOR, Some(seen));
    let next = peer_changes(&list, DIRECTOR);
    assert!(next.changes.is_empty());
    assert!(!next.more);
}

fn get_value<'a>(list: &'a Checklist, id: &str) -> Option<&'a str> {
    list.items
        .iter()
        .find(|i| i.id == id)
        .unwrap()
        .value
        .as_deref()
}

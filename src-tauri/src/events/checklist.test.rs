use std::cell::RefCell;

use super::*;
use crate::checklist::model::{AutoRun, AutoRunWhen};
use crate::checklist::test_support::{checklist, item};

#[test]
fn checklist_update_payload_has_whole_checklist_by_and_opened_only_when_true() {
    let list = Checklist::empty("p1".into(), "plan".into(), "now".into());
    let quiet = checklist_update_payload("s1", &list, &[], Actor::Developer, false);
    let opened = checklist_update_payload("s1", &list, &[], Actor::Agent, true);
    assert_eq!(quiet["checklist"], serde_json::json!(list));
    assert_eq!(
        (&quiet["sessionId"], &quiet["by"]),
        (&"s1".into(), &"developer".into())
    );
    assert!(quiet.get("opened").is_none());
    assert_eq!(
        (&opened["by"], &opened["opened"]),
        (&"agent".into(), &true.into())
    );
}

#[test]
fn one_write_gives_one_payload_per_member_of_the_same_checklist_at_the_same_rev() {
    let mut list = Checklist::empty("p1".into(), "plan".into(), "now".into());
    list.rev = 7;
    let sent = RefCell::new(Vec::new());
    let audience = ["home".to_string(), "m1".to_string(), "m2".to_string()];

    emit_checklist_update(
        |payload| sent.borrow_mut().push(payload),
        &audience,
        &list,
        &[],
        Actor::Agent,
        true,
    );

    let sent = sent.into_inner();
    let ids: Vec<_> = sent.iter().map(|p| p["sessionId"].clone()).collect();
    assert_eq!(ids, ["home", "m1", "m2"]);
    for payload in &sent {
        assert_eq!(payload["checklist"], serde_json::json!(list));
        assert_eq!(payload["checklist"]["rev"], 7);
        assert_eq!(payload["opened"], true);
    }
}

#[test]
fn run_states_are_added_to_the_scheduled_steps_and_nothing_else_changes() {
    let mut scheduled = item("i1");
    scheduled.auto_run = Some(AutoRun {
        when: AutoRunWhen::At,
        at: Some("2026-01-01T14:00:00.000Z".into()),
    });
    let list = checklist(vec![scheduled, item("i2")]);
    let sent = RefCell::new(Vec::new());

    emit_checklist_update(
        |payload| sent.borrow_mut().push(payload),
        &["s1".to_string()],
        &list,
        &[("i1".to_string(), AutoRunState::Ran)],
        Actor::Developer,
        false,
    );

    let mut payload = sent.into_inner().remove(0);
    assert_eq!(payload["checklist"]["items"][0]["autoRunState"], "ran");
    assert_eq!(payload["checklist"]["items"][0]["autoRun"]["when"], "at");
    assert!(payload["checklist"]["items"][1]
        .get("autoRunState")
        .is_none());
    // What remains is exactly the plain update: no step text beyond what it already carries.
    payload["checklist"]["items"][0]
        .as_object_mut()
        .unwrap()
        .remove("autoRunState");
    assert_eq!(
        payload,
        checklist_update_payload("s1", &list, &[], Actor::Developer, false)
    );
}

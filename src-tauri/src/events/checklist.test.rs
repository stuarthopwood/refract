use std::cell::RefCell;

use super::*;

#[test]
fn checklist_update_payload_has_whole_checklist_by_and_opened_only_when_true() {
    let list = Checklist::empty("p1".into(), "plan".into(), "now".into());
    let quiet = checklist_update_payload("s1", &list, Actor::Developer, false);
    let opened = checklist_update_payload("s1", &list, Actor::Agent, true);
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

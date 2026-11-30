use super::*;
use crate::checklist::model::ItemStatus;
use crate::checklist::test_support::{checklist, completed, get, item};

fn ids(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

fn chain() -> Checklist {
    let mut b = item("i2");
    b.depends_on = ids(&["i1"]);
    checklist(vec![item("i1"), b, item("i3")])
}

#[test]
fn duplicates_collapse_and_unknown_id_is_refused() {
    let list = chain();
    assert_eq!(
        validate_depends_on(&list, Some("i3"), &ids(&["i1", "i1", "i2"])).unwrap(),
        ids(&["i1", "i2"])
    );
    assert_eq!(
        validate_depends_on(&list, Some("i3"), &ids(&["i9"])),
        Err(ChecklistError::item(ErrorCode::UnknownItem, "i9"))
    );
}

#[test]
fn self_and_cycle_are_refused() {
    let list = chain();
    assert_eq!(
        validate_depends_on(&list, Some("i1"), &ids(&["i1"])),
        Err(ChecklistError::item(ErrorCode::DependencyCycle, "i1"))
    );
    assert_eq!(
        validate_depends_on(&list, Some("i1"), &ids(&["i2"])),
        Err(ChecklistError::item(ErrorCode::DependencyCycle, "i2"))
    );
}

#[test]
fn more_than_the_cap_is_refused() {
    let items: Vec<_> = (1..=12).map(|n| item(&format!("i{n}"))).collect();
    let list = checklist(items);
    let all: Vec<String> = (1..=11).map(|n| format!("i{n}")).collect();
    assert_eq!(
        validate_depends_on(&list, Some("i12"), &all),
        Err(ChecklistError::field(
            ErrorCode::TooManyDependencies,
            "dependsOn"
        ))
    );
}

#[test]
fn waiting_is_derived_and_clears_when_the_dependency_completes() {
    let mut list = chain();
    refresh_waiting(&mut list);
    assert_eq!(get(&list, "i2").waiting_on, ids(&["i1"]));
    list.items[0] = completed("i1", Actor::Agent);
    refresh_waiting(&mut list);
    assert!(get(&list, "i2").waiting_on.is_empty());
}

#[test]
fn in_progress_is_refused_while_waiting_but_other_statuses_are_free() {
    let list = chain();
    assert_eq!(
        check_can_start(&list, "i2", ItemStatus::InProgress),
        Err(ChecklistError::items(
            ErrorCode::WaitingOnDependency,
            ids(&["i1"])
        ))
    );
    assert!(check_can_start(&list, "i2", ItemStatus::Blocked).is_ok());
    assert!(check_can_start(&list, "i3", ItemStatus::InProgress).is_ok());
}

#[test]
fn removing_an_item_clears_it_from_dependents() {
    let mut list = chain();
    let changed = clear_dependency(&mut list, "i1", 5, Actor::Developer);
    assert_eq!(changed, ids(&["i2"]));
    assert!(get(&list, "i2").depends_on.is_empty());
    assert_eq!(get(&list, "i2").rev, 5);
}

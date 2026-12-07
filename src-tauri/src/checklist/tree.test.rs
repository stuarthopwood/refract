use super::*;
use crate::store::session_kind::SessionKind;

fn session(id: &str, parent: Option<&str>, manager: bool) -> Session {
    Session {
        id: id.to_string(),
        kind: SessionKind::Project,
        repository_id: Some("repo".to_string()),
        name: id.to_string(),
        branch: Some(id.to_string()),
        base_branch: Some("main".to_string()),
        worktree_path: Some(format!("C:/worktrees/{id}")),
        session_dir: None,
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: "2026-01-01T00:00:00.000Z".to_string(),
        last_activity_at: "2026-01-01T00:00:00.000Z".to_string(),
        archived_at: None,
        archived_by: None,
        hidden_at: None,
        delete_pending: None,
        branch_untrusted: false,
        manager,
        persona: None,
        paused_held: None,
        current_turn_subagents: None,
        stopped_on_request_conversation: None,
        stopped_on_request_at_size: None,
        pinned_model: false,
        origin_issue: None,
        parent_session_id: parent.map(str::to_string),
    }
}

fn modes(entries: &[(&str, WorkingMode)]) -> HashMap<String, WorkingMode> {
    entries
        .iter()
        .map(|(id, mode)| ((*id).to_string(), *mode))
        .collect()
}

fn caller(home: &str, role: Role) -> Option<TreeCaller> {
    Some(TreeCaller {
        home_id: home.to_string(),
        role,
    })
}

fn tree() -> Vec<Session> {
    vec![
        session("d", None, false),
        session("m", Some("d"), true),
        session("plain", Some("d"), false),
        session("deep", Some("m"), false),
        session("deep-manager", Some("m"), true),
    ]
}

#[test]
fn resolve_table_over_a_director_tree() {
    let rows = tree();
    let director = modes(&[("d", WorkingMode::Director)]);
    let cases = [
        ("d", caller("d", Role::Director)),
        ("m", caller("d", Role::Manager)),
        // A direct child without the Manager flag is not a Manager.
        ("plain", caller("d", Role::ReadOnly)),
        // Below a Manager is deeper than a Manager, flagged or not.
        ("deep", caller("d", Role::ReadOnly)),
        ("deep-manager", caller("d", Role::ReadOnly)),
        ("unknown", None),
    ];
    for (id, expected) in cases {
        assert_eq!(resolve(&rows, &director, id), expected, "{id}");
    }
}

#[test]
fn resolve_reads_the_flag_not_the_depth() {
    let rows = vec![session("d", None, false), session("c", Some("d"), false)];
    let director = modes(&[("d", WorkingMode::Director)]);
    assert_eq!(
        resolve(&rows, &director, "c"),
        caller("d", Role::ReadOnly),
        "depth 2 alone is not a Manager"
    );
    let rows = vec![session("d", None, false), session("c", Some("d"), true)];
    assert_eq!(resolve(&rows, &director, "c"), caller("d", Role::Manager));
}

#[test]
fn a_root_that_is_not_in_director_mode_shares_nothing() {
    let rows = tree();
    for mode in [
        WorkingMode::Interactive,
        WorkingMode::Plan,
        WorkingMode::Grill,
        WorkingMode::Away,
    ] {
        let modes = modes(&[("d", mode)]);
        for id in ["d", "m", "plain", "deep"] {
            assert_eq!(resolve(&rows, &modes, id), None, "{mode:?} {id}");
        }
    }
    assert_eq!(resolve(&rows, &HashMap::new(), "m"), None);
}

#[test]
fn only_the_root_decides_the_mode() {
    let rows = tree();
    // A Manager in Director mode under a non-Director root still keeps its own list.
    let modes = modes(&[("m", WorkingMode::Director)]);
    assert_eq!(resolve(&rows, &modes, "m"), None);
    assert_eq!(resolve(&rows, &modes, "d"), None);
}

#[test]
fn a_dangling_parent_makes_the_session_a_root() {
    let rows = vec![
        session("orphan", Some("gone"), false),
        session("child", Some("orphan"), true),
    ];
    let director = modes(&[("orphan", WorkingMode::Director)]);
    assert_eq!(
        resolve(&rows, &director, "orphan"),
        caller("orphan", Role::Director)
    );
    assert_eq!(
        resolve(&rows, &director, "child"),
        caller("orphan", Role::Manager)
    );
    assert_eq!(resolve(&rows, &modes(&[]), "orphan"), None);
}

#[test]
fn a_looping_parent_chain_makes_each_session_its_own_root() {
    let rows = vec![session("a", Some("b"), true), session("b", Some("a"), true)];
    let both = modes(&[("a", WorkingMode::Director), ("b", WorkingMode::Director)]);
    assert_eq!(resolve(&rows, &both, "a"), caller("a", Role::Director));
    assert_eq!(resolve(&rows, &both, "b"), caller("b", Role::Director));
    assert_eq!(resolve(&rows, &modes(&[]), "a"), None);
}

#[test]
fn members_are_the_home_then_every_session_that_resolves_to_it() {
    let mut rows = tree();
    rows.push(session("other-root", None, false));
    rows.push(session("other-child", Some("other-root"), true));
    rows[1].archived_at = Some("2026-01-02T00:00:00.000Z".to_string());
    assert_eq!(
        members(&rows, "d"),
        ["d", "m", "plain", "deep", "deep-manager"]
    );
    assert_eq!(members(&rows, "other-root"), ["other-root", "other-child"]);
    assert!(members(&rows, "m").is_empty(), "a non-root has no members");
    assert!(members(&rows, "unknown").is_empty());
}

#[test]
fn members_leave_out_a_session_caught_in_a_loop_through_the_home() {
    let rows = vec![
        session("a", Some("b"), false),
        session("b", Some("a"), true),
        session("c", Some("a"), true),
    ];
    // Every chain here runs into the a <-> b loop, so each Session is its own root.
    assert_eq!(members(&rows, "a"), ["a"]);
}

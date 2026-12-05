use super::*;

fn set(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(ToString::to_string).collect()
}

fn director_options() -> OmpProcessOptions {
    let mut opts = OmpProcessOptions::new(
        std::path::PathBuf::from("work"),
        crate::omp::process::ApprovalMode::Ask,
    );
    opts.tool_profile = ToolProfile::Director { strict: false };
    opts
}

#[test]
fn an_unseen_name_triggers_exactly_one_relaunch() {
    let project = "director-mcp-test-once";
    let current = set(&["mcp__alpha__one", "mcp__beta__two"]);

    let first = Cover::new(remembered(project), &BTreeSet::new());
    assert_eq!(
        step(&first, &current, Some(&current)),
        Step::Done { relaunch: true }
    );

    // The launch remembers before it restarts, so the next launch's overlay covers the names.
    remember(project, &current);
    let second = Cover::new(remembered(project), &BTreeSet::new());
    assert_eq!(
        step(&second, &current, Some(&current)),
        Step::Done { relaunch: false }
    );
}

#[test]
fn a_list_still_changing_is_waited_on_before_a_relaunch_is_chosen() {
    let cover = Cover::new(Some(set(&["mcp__alpha__one"])), &BTreeSet::new());
    let growing = set(&["mcp__alpha__one", "mcp__beta__two"]);

    assert_eq!(step(&cover, &growing, None), Step::Wait);
    assert_eq!(
        step(&cover, &growing, Some(&set(&["mcp__alpha__one"]))),
        Step::Wait
    );
}

#[test]
fn a_known_project_is_done_once_every_remembered_name_is_back_and_none_is_new() {
    let cover = Cover::new(Some(set(&["mcp__alpha__one"])), &BTreeSet::new());

    assert_eq!(step(&cover, &BTreeSet::new(), None), Step::Wait);
    assert_eq!(
        step(&cover, &set(&["mcp__alpha__one"]), None),
        Step::Done { relaunch: false }
    );
}

#[test]
fn a_project_never_launched_waits_for_its_first_names() {
    let cover = Cover::new(None, &BTreeSet::new());

    assert_eq!(
        step(&cover, &BTreeSet::new(), Some(&BTreeSet::new())),
        Step::Wait
    );
}

#[test]
fn a_known_project_that_had_no_mcp_tools_is_done_at_once() {
    let cover = Cover::new(Some(BTreeSet::new()), &BTreeSet::new());

    assert_eq!(
        step(&cover, &BTreeSet::new(), None),
        Step::Done { relaunch: false }
    );
}

#[test]
fn a_name_the_developer_opted_in_to_is_covered_without_being_denied() {
    let allow = set(&["mcp__alpha__one"]);
    let cover = Cover::new(Some(set(&["mcp__beta__two"])), &allow);

    assert!(!cover.has_unseen(&set(&["mcp__alpha__one", "mcp__beta__two"])));
    assert_eq!(
        crate::omp::director_overlay::denied(&cover.covered, &allow),
        set(&["mcp__beta__two"])
    );
}

#[test]
fn a_director_launch_denies_what_the_project_remembers() {
    let project = "director-mcp-test-prepare";
    remember(project, &set(&["mcp__alpha__one"]));
    let mut opts = director_options();

    let cover = prepare(&mut opts, project);

    assert!(cover.is_some());
    assert_eq!(opts.mcp_deny, set(&["mcp__alpha__one"]));
}

#[test]
fn a_standard_launch_gets_no_denials_and_no_gate() {
    let project = "director-mcp-test-standard";
    remember(project, &set(&["mcp__alpha__one"]));
    let mut opts = director_options();
    opts.tool_profile = ToolProfile::Standard;

    assert!(prepare(&mut opts, project).is_none());
    assert!(opts.mcp_deny.is_empty());
}

#[test]
fn only_an_mcp_approval_outside_yolo_on_a_director_launch_is_refused() {
    assert!(refuses("mcp__alpha__one", true, false));
    assert!(!refuses("mcp__alpha__one", true, true));
    assert!(!refuses("mcp__alpha__one", false, false));
    assert!(!refuses("bash", true, false));
}

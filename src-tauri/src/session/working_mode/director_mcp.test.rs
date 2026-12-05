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

fn none() -> BTreeSet<String> {
    BTreeSet::new()
}

#[test]
fn step_decides_each_poll_from_what_the_launch_covers_and_what_it_sees() {
    let alpha = set(&["mcp__alpha__one"]);
    let both = set(&["mcp__alpha__one", "mcp__beta__two"]);
    let done = |relaunch| Step::Done { relaunch };
    // (what the overlay covers, this poll, the poll before, past the ceiling, verdict)
    let table = [
        // A name the overlay never saw is a relaunch, but only once the list has stopped changing.
        (Some(alpha.clone()), both.clone(), None, false, Step::Wait),
        (
            Some(alpha.clone()),
            both.clone(),
            Some(alpha.clone()),
            false,
            Step::Wait,
        ),
        (
            Some(alpha.clone()),
            both.clone(),
            Some(both.clone()),
            false,
            done(true),
        ),
        (None, both.clone(), Some(both.clone()), false, done(true)),
        // Everything seen before is back and nothing is new: nothing to restart for.
        (Some(alpha.clone()), alpha.clone(), None, false, done(false)),
        // The tool list answered with no MCP tool and nothing was remembered: nothing to wait for.
        (None, none(), None, false, done(false)),
        (
            Some(alpha.clone()),
            both.clone(),
            Some(both.clone()),
            false,
            done(true),
        ),
        // Servers still joining: a remembered name is missing.
        (Some(alpha.clone()), none(), None, false, Step::Wait),
        (None, none(), Some(none()), false, done(false)),
        // A Project that had no MCP tools last time has nothing to wait for.
        (Some(none()), none(), None, false, done(false)),
        // The ceiling goes with what is there: it restarts for a missed name and for nothing else.
        (
            Some(alpha.clone()),
            both.clone(),
            Some(alpha.clone()),
            true,
            done(true),
        ),
        (Some(alpha.clone()), none(), None, true, done(false)),
        (None, none(), Some(none()), true, done(false)),
    ];

    for (remembered, current, previous, expired, want) in table {
        let cover = Cover::new(remembered.clone(), &none());
        assert_eq!(
            step(&cover, &current, previous.as_ref(), expired),
            want,
            "covers {remembered:?}, sees {current:?}, before {previous:?}, expired {expired}"
        );
    }
}

#[test]
fn an_unseen_name_triggers_exactly_one_relaunch() {
    let project = "director-mcp-test-once";
    let current = set(&["mcp__alpha__one", "mcp__beta__two"]);

    let first = Cover::new(remembered(project), &none());
    assert_eq!(
        step(&first, &current, Some(&current), false),
        Step::Done { relaunch: true }
    );

    // The launch remembers before it restarts, so the next launch's overlay covers the names.
    remember(project, &current);
    let second = Cover::new(remembered(project), &none());
    assert_eq!(
        step(&second, &current, Some(&current), false),
        Step::Done { relaunch: false }
    );
}

#[test]
fn a_launch_that_may_not_relaunch_goes_on_with_what_it_has() {
    assert!(restarts(true, true));
    assert!(!restarts(true, false), "the relaunch must not loop");
    assert!(!restarts(false, true));
    assert!(!restarts(false, false));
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
    assert_eq!(opts.mcp_deny.names, set(&["mcp__alpha__one"]));
    assert_eq!(opts.mcp_deny.project, project);
}

#[test]
fn a_standard_launch_gets_no_denials_and_no_gate() {
    let project = "director-mcp-test-standard";
    remember(project, &set(&["mcp__alpha__one"]));
    let mut opts = director_options();
    opts.tool_profile = ToolProfile::Standard;

    assert!(prepare(&mut opts, project).is_none());
    assert!(opts.mcp_deny.names.is_empty());
}

#[test]
fn an_mcp_approval_is_refused_on_a_director_launch_unless_yolo_asks_nothing() {
    // (tool, launched as Director, yolo, refused)
    let table = [
        ("mcp__alpha__one", true, false, true),
        ("mcp__alpha__one", true, true, false),
        ("mcp__alpha__one", false, false, false),
        ("mcp__alpha__one", false, true, false),
        ("bash", true, false, false),
        ("bash", true, true, false),
        ("bash", false, false, false),
        ("bash", false, true, false),
    ];

    for (tool, director, yolo, want) in table {
        assert_eq!(
            refuses(tool, director, yolo),
            want,
            "{tool} director={director} yolo={yolo}"
        );
    }
}

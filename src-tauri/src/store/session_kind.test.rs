use super::*;

#[test]
fn the_refusal_copy_names_the_agent_for_every_verb() {
    for (verb, expected) in [
        (
            "archived or deleted",
            "Skippy (your Personal Agent) can't be archived or deleted.",
        ),
        ("stopped", "Skippy (your Personal Agent) can't be stopped."),
        ("paused", "Skippy (your Personal Agent) can't be paused."),
        (
            "changed with this tool",
            "Skippy (your Personal Agent) can't be changed with this tool.",
        ),
    ] {
        assert_eq!(personal_agent_protected_message("Skippy", verb), expected);
    }
}

#[test]
fn the_default_name_reads_the_same_way() {
    assert_eq!(
        personal_agent_protected_message("Personal Agent", "stopped"),
        "Personal Agent (your Personal Agent) can't be stopped."
    );
}

#[test]
fn the_registry_guard_uses_the_live_name() {
    let err = personal_agent_protected("Skippy");
    assert_eq!(err.code.as_str(), "personal-agent-protected");
    assert_eq!(
        err.message,
        "Skippy (your Personal Agent) can't be archived or deleted."
    );
}

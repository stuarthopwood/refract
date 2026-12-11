// `refract_handoff` is registered, and approved in the overlay, only while the setting is on.
use super::{host_tool_defs, overlay, tools_for, ToolAccess};
use crate::agent_tools::handoff_tool_schema::REFRACT_HANDOFF;

fn access(auto_handoff: bool) -> ToolAccess {
    ToolAccess {
        auto_handoff,
        ..ToolAccess::for_depth(1)
    }
}

#[test]
fn the_tool_is_listed_only_while_the_setting_is_on() {
    assert!(tools_for(access(true)).contains(&REFRACT_HANDOFF));
    assert!(!tools_for(access(false)).contains(&REFRACT_HANDOFF));
}

#[test]
fn the_definitions_sent_to_omp_follow_the_setting() {
    assert_eq!(
        host_tool_defs(access(true)).len(),
        host_tool_defs(access(false)).len() + 1
    );
}

#[test]
fn the_approval_overlay_follows_the_setting() {
    assert!(overlay::render(access(true)).contains("refract_handoff: allow"));
    assert!(!overlay::render(access(false)).contains("refract_handoff"));
}

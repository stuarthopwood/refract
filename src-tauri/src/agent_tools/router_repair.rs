// Planning with a one-shot repair (#2053, FR-021): the one place a `refract_*` call's arguments
// may change, so the plan, the approval card and the renderer all see the repaired input.

use serde_json::Value;

use super::panels::{self, INVOKE_PANEL_ACTION, LIST_PANELS, OPEN_PANEL};
use super::repair::{self, Repair, MAX_FIXES};
use super::router::{plan, Plan, ToolError, INVALID_INPUT};
use super::{ask_schema, sessions, TOOL_PREFIX};

/// The declared schema of a tool's own arguments; `None` for a tool `plan()` never rejects.
fn top_schema(tool: &str) -> Option<Value> {
    match tool {
        LIST_PANELS | OPEN_PANEL | INVOKE_PANEL_ACTION => Some(panels::tool_parameters(tool)),
        ask_schema::ASK => Some(ask_schema::parameters()),
        other if sessions::is_session_tool(other) => Some(sessions::parameters(other)),
        _ => None,
    }
}

/// The schema of a panel call's nested `input`, once its panel (and action) are known.
fn input_schema(tool: &str, args: &Value) -> Option<&'static Value> {
    let panel_id = args.get("panelId")?.as_str()?;
    match tool {
        OPEN_PANEL => panels::panel(panel_id)?.open_input_schema.as_ref(),
        INVOKE_PANEL_ACTION => {
            let name = args.get("action")?.as_str()?;
            Some(&panels::action(panel_id, name)?.input_schema)
        }
        _ => None,
    }
}

fn repaired_args(tool: &str, args: &Value) -> Option<(Value, Vec<Repair>)> {
    let mut current = args.clone();
    let mut fixes = Vec::new();
    if let Some(schema) = top_schema(tool) {
        if let Some((value, found)) = repair::repair_at(&schema, &current, "arguments") {
            current = value;
            fixes.extend(found);
        }
    }
    if let Some(schema) = input_schema(tool, &current) {
        if let Some(slot) = current.get_mut("input") {
            if let Some((value, found)) = repair::repair_at(schema, slot, "input") {
                *slot = value;
                fixes.extend(found);
            }
        }
    }
    (!fixes.is_empty() && fixes.len() <= MAX_FIXES).then_some((current, fixes))
}

/// `plan()`, and on `invalid_input` for a Refract tool one repair pass and a second plan. A
/// repair that still does not plan returns the original error, so nothing is ever retried.
pub fn plan_with_repair(tool: &str, args: &Value) -> Result<(Plan, Vec<Repair>), ToolError> {
    let err = match plan(tool, args) {
        Ok(planned) => return Ok((planned, Vec::new())),
        Err(err) => err,
    };
    if err.code != INVALID_INPUT || !tool.starts_with(TOOL_PREFIX) {
        return Err(err);
    }
    let Some((fixed, fixes)) = repaired_args(tool, args) else {
        return Err(err);
    };
    match plan(tool, &fixed) {
        Ok(planned) => {
            repair::log_fixes(tool, &fixes);
            Ok((planned, fixes))
        }
        Err(_) => Err(err),
    }
}

#[cfg(test)]
#[path = "router_repair.test.rs"]
mod tests;

// Host tools Refract registers with omp on every launch (spec 124): registration and access.
// Routing lives in `router`, approval in `approval`, the OMP approval overlay in `overlay`.

pub mod approval;
pub(crate) mod ask_result;
mod ask_schema;
mod checklist_args;
pub mod checklist_envelope;
mod checklist_host;
mod checklist_schema;
mod checklist_tool;
pub mod envelope;
pub(crate) mod handoff_target;
pub mod handoff_tool;
pub(crate) mod handoff_tool_schema;
pub mod overlay;
pub mod panels;
pub mod parent_envelope;
pub mod repair;
pub mod router;
mod router_native;
mod router_repair;
pub mod sessions;
mod sessions_conversations;
mod sessions_conversations_schema;
mod sessions_create;
pub(crate) mod sessions_end;
mod sessions_end_schema;
mod sessions_end_tools;
mod sessions_limit;
pub mod sessions_send;
mod sessions_update;
mod staff_names;
mod staff_names_schema;
pub mod tree_gate;

use serde_json::{json, Value};

use crate::checklist::store::ChecklistStore;
use panels::{tool_description, tool_parameters, INVOKE_PANEL_ACTION, LIST_PANELS, OPEN_PANEL};

pub const TOOL_PREFIX: &str = "refract_";
pub const RENDERER_TIMEOUT_MS: u64 = 10_000;
/// A file-changing action's window, for the renderer's `started` and again for its reply.
pub const MUTATION_TIMEOUT_MS: u64 = 30_000;
pub const MAX_RESULT_BYTES: usize = 8192;
const REGISTER_TIMEOUT_MS: u64 = 10_000;

/// Who a tool is registered for. Every launched Session is `Root`; #1859 keeps `Child` for the
/// empty row of spec 129.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Root,
    Child,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ToolAccess {
    pub role: Role,
    pub depth: u8,
    /// A Manager (#2673) never addresses the developer, so `refract_ask` is not registered for it.
    pub manager: bool,
    /// The developer's automatic-handoff setting when the Session launched; `refract_handoff` is
    /// registered only while it is on, and is not re-sent if the setting changes mid-Session.
    pub auto_handoff: bool,
}

impl ToolAccess {
    /// `Root` at any depth, since a child must be able to report to its parent. Rust enforces the
    /// tree limits from the registry, never from this.
    pub fn for_depth(depth: usize) -> Self {
        Self {
            role: Role::Root,
            depth: u8::try_from(depth).unwrap_or(u8::MAX),
            manager: false,
            auto_handoff: true,
        }
    }

    /// The access for Session `id`, from its depth and Manager flag in the registry rows.
    pub fn for_session(sessions: &[crate::store::registry::Session], id: &str) -> Self {
        Self {
            manager: sessions.iter().any(|s| s.id == id && s.manager),
            ..Self::for_depth(crate::store::session_tree::depth_of(sessions, id))
        }
    }
}

/// Tool names visible to a Session. The panel tools are available to every root Session.
pub fn tools_for(access: ToolAccess) -> Vec<&'static str> {
    match access.role {
        Role::Root => {
            let mut names = vec![LIST_PANELS, OPEN_PANEL, INVOKE_PANEL_ACTION];
            names.extend(sessions::SESSION_TOOLS);
            names.push(checklist_schema::CHECKLIST);
            if !access.manager {
                names.push(ask_schema::ASK);
            }
            names.push(staff_names_schema::STAFF_NAMES);
            if access.auto_handoff {
                names.push(handoff_tool_schema::REFRACT_HANDOFF);
            }
            names
        }
        Role::Child => Vec::new(),
    }
}

/// The `tools` array of omp's `set_host_tools`. `essential` keeps them in the model's tool list.
pub fn host_tool_defs(access: ToolAccess) -> Vec<Value> {
    tools_for(access)
        .into_iter()
        .map(|name| {
            let (description, parameters) = if sessions::is_session_tool(name) {
                (sessions::description(name), sessions::parameters(name))
            } else if name == checklist_schema::CHECKLIST {
                (
                    checklist_schema::description(),
                    checklist_schema::parameters(),
                )
            } else if name == ask_schema::ASK {
                (ask_schema::description(), ask_schema::parameters())
            } else if name == staff_names_schema::STAFF_NAMES {
                (
                    staff_names_schema::description(),
                    staff_names_schema::parameters(),
                )
            } else {
                (tool_description(name), tool_parameters(name))
            };
            json!({
                "name": name,
                "label": name,
                "description": description,
                "parameters": parameters,
                "loadMode": "essential",
            })
        })
        .collect()
}

/// Registers the tools for this launch. A later call replaces the set, so a relaunch never doubles.
/// A failure leaves the Session without Refract tools; it still works as a plain agent, and the
/// checklist store remembers the refusal so the panel can say so.
pub async fn register_host_tools(
    proc: &crate::omp::process::OmpProcess,
    access: ToolAccess,
    checklists: Option<(&ChecklistStore, &str)>,
) {
    let request = json!({ "type": "set_host_tools", "tools": host_tool_defs(access) });
    let ok = match proc.request(request, REGISTER_TIMEOUT_MS).await {
        Ok(response) => response.get("success").and_then(Value::as_bool) == Some(true),
        Err(_) => false,
    };
    if !ok {
        log::warn!("agent tools: omp did not accept set_host_tools");
    }
    if let Some((store, session_id)) = checklists {
        note_registration(store, session_id, ok);
    }
}

/// A refused registration marks the Session's checklist tool unavailable; an accepted one clears it.
fn note_registration(store: &ChecklistStore, session_id: &str, accepted: bool) {
    if accepted {
        store.clear_tool_unavailable(session_id);
    } else {
        store.set_tool_unavailable(session_id);
    }
}

/// The approval overlay as `--config` args, or a warning when it cannot be written.
pub async fn overlay_config(
    dir: &std::path::Path,
    access: ToolAccess,
) -> Option<std::path::PathBuf> {
    match overlay::write(dir, access).await {
        Ok(path) => Some(path),
        Err(err) => {
            log::warn!("agent tools: could not write the approval overlay ({err})");
            None
        }
    }
}

#[cfg(test)]
#[path = "mod.test.rs"]
mod tests;

#[cfg(test)]
#[path = "handoff_registration.test.rs"]
mod handoff_registration_tests;

// Per-launch omp `--config` overlay: pre-approves the Refract host tools (Refract raises its own
// card for mutating actions), turns native `ask` off (`refract_ask` replaces it), turns on RPC
// intent tracing, which omp v19 left off by default, and forces `collab.autoStart` off so a
// user's own `config.yml` can never make a Session host a collab room (#1639, FR-344).

use std::io;
use std::path::{Path, PathBuf};

use super::tools_for;
use super::ToolAccess;

const FILE_NAME: &str = "agent-tools-approval.yml";

/// A tool name is written as a bare YAML key, so only the registered `refract_` names go in.
pub fn render(access: ToolAccess) -> String {
    let mut out = String::from(
        "ask:\n  enabled: false\ncollab:\n  autoStart: \"off\"\ntools:\n  intentTracing: true\n  approval:\n",
    );
    for name in tools_for(access) {
        out.push_str(&format!("    {name}: allow\n"));
    }
    out
}

pub fn path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// Writes the overlay atomically, unchanged content left alone, and returns its path.
pub async fn write(dir: &Path, access: ToolAccess) -> io::Result<PathBuf> {
    let file = path(dir);
    crate::omp::token_guard::write_atomic_if_changed(&file, render(access).as_bytes()).await?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlay_allows_exactly_the_registered_tools() {
        assert_eq!(
            render(ToolAccess::for_depth(1)),
            "ask:\n  enabled: false\ncollab:\n  autoStart: \"off\"\ntools:\n  intentTracing: true\n  approval:\n    refract_list_panels: allow\n    refract_open_panel: allow\n    refract_invoke_panel_action: allow\n    refract_list_sessions: allow\n    refract_get_session_status: allow\n    refract_send_session_message: allow\n    refract_create_session: allow\n    refract_update_session: allow\n    refract_archive_session: allow\n    refract_unarchive_session: allow\n    refract_stop_session: allow\n    refract_pause_session: allow\n    refract_resume_session: allow\n    refract_delete_session: allow\n    refract_list_conversations: allow\n    refract_new_conversation: allow\n    refract_switch_conversation: allow\n    refract_checklist: allow\n    refract_ask: allow\n    refract_staff_names: allow\n    refract_handoff: allow\n"
        );
    }

    #[test]
    fn overlay_turns_intent_tracing_on_for_every_role() {
        let child = ToolAccess {
            role: super::super::Role::Child,
            depth: 1,
            manager: false,
            auto_handoff: true,
        };
        assert_eq!(
            render(child),
            "ask:\n  enabled: false\ncollab:\n  autoStart: \"off\"\ntools:\n  intentTracing: true\n  approval:\n"
        );
    }

    #[test]
    fn overlay_forces_collab_auto_start_off_for_every_role() {
        for access in [
            ToolAccess::for_depth(1),
            ToolAccess {
                role: super::super::Role::Child,
                depth: 1,
                manager: false,
                auto_handoff: true,
            },
        ] {
            // Parsed, not matched as text: an unquoted `off` is a boolean in YAML 1.1 readers, and
            // the setting must reach omp as the string `"off"`.
            let overlay: serde_norway::Value = serde_norway::from_str(&render(access)).unwrap();
            assert_eq!(
                overlay["collab"]["autoStart"],
                serde_norway::Value::String("off".to_string())
            );
        }
    }
}

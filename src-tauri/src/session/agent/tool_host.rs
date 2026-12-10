// Narrow access for `crate::agent_tools` into one Session (spec 124). Kept apart so the host tool
// channel needs no other `session::agent` internals.

use std::sync::{Arc, Weak};

use super::{PendingRequest, SessionAgent, SessionStatus};
use crate::agent_tools::router::ToolRouter;
use crate::events::EventSink;
use crate::omp::process::OmpProcess;
use crate::omp::transcript::RequestResolution;
use crate::session::SessionManager;
use crate::store::settings::ApprovalMode;

impl SessionAgent {
    pub fn attach_manager(&self, manager: Weak<SessionManager>) {
        let _ = self.manager.set(manager);
    }

    /// The owning manager, for the Session tools. `None` once the app is shutting down.
    pub fn tool_manager(&self) -> Option<Arc<SessionManager>> {
        self.manager.get().and_then(Weak::upgrade)
    }

    /// A receiver on the Session's status, for the avatar tap; it closes when the agent is dropped.
    pub(in crate::session) fn subscribe_status(
        &self,
    ) -> tokio::sync::watch::Receiver<SessionStatus> {
        self.status_tx.subscribe()
    }

    pub fn tool_router(&self) -> &ToolRouter {
        &self.agent_tools
    }

    pub fn tool_session_id(&self) -> &str {
        &self.session_id
    }

    /// The shared registry, for tools that create or change Session rows.
    pub fn tool_registry(&self) -> &super::SharedRegistry {
        self.registry()
    }

    pub fn tool_events(&self) -> &EventSink {
        &self.events
    }

    /// The state the IPC cores run on, so a tool shares the handlers' gates; `None` at shutdown.
    /// Tools never record, so this carries one idle voice service shared by every call rather than
    /// the app's; building it reads the disk, which a tool call must not do each time.
    pub fn tool_app_state(&self) -> Option<crate::ipc::AppState> {
        static TOOL_VOICE: std::sync::OnceLock<Arc<crate::voice::service::VoiceService>> =
            std::sync::OnceLock::new();
        let manager = self.tool_manager()?;
        let data_dir = crate::data_dir();
        let app_handle = self.events.app_handle_slot();
        let voice = TOOL_VOICE.get_or_init(|| {
            crate::ipc::voice::app_service(
                data_dir.clone(),
                app_handle.clone(),
                manager.registry.clone(),
            )
        });
        Some(crate::ipc::AppState {
            voice: Arc::clone(voice),
            data_dir,
            registry: manager.registry.clone(),
            settings: manager.settings.clone(),
            app_handle,
            session_manager: manager,
        })
    }

    pub async fn tool_process(&self) -> Option<Arc<OmpProcess>> {
        self.state.lock().await.process.clone()
    }

    /// Yolo skips Refract's own approval card, as it skips OMP's.
    pub async fn tool_is_yolo(&self) -> bool {
        self.state.lock().await.launched_mode == ApprovalMode::Auto
    }

    /// The `mcp__` tool names the developer opted in to for Director launches, from Settings > Sessions.
    pub(in crate::session) async fn director_mcp_allow(&self) -> Vec<String> {
        self.settings.lock().await.get().director.mcp_allow
    }

    /// Whether Use Managers is on, read from Settings > Sessions at the time of the call.
    pub(in crate::session) async fn use_managers(&self) -> bool {
        self.settings.lock().await.get().director.use_managers
    }

    /// A Refract host-tool card gets the same Away mode answer as a native approval.
    pub async fn tool_raise_approval(&self, request: PendingRequest) {
        self.raise_host_card(request).await;
    }

    /// A `refract_ask` card gets the same Away mode answer as a native ask.
    pub async fn tool_raise_ask(&self, request: PendingRequest) {
        self.raise_host_card(request).await;
    }

    async fn raise_host_card(&self, request: PendingRequest) {
        self.push_pending_request(request.clone()).await;
        crate::session::working_mode::away::on_request(self, request).await;
    }

    /// Closes a Refract-owned card whose call ended before the developer answered. A no-op when
    /// the card is already gone.
    pub async fn tool_resolve_approval(&self, request_id: &str, resolution: RequestResolution) {
        let became_working = {
            let mut state = self.state.lock().await;
            let before = state.pending.len();
            state.pending.retain(|r| r.request_id() != request_id);
            if state.pending.len() == before {
                return;
            }
            state.pending.is_empty() && state.status == SessionStatus::NeedsYou
        };
        self.upsert_request_row(request_id, Some(resolution)).await;
        self.events
            .emit_request_resolved(&self.session_id, request_id);
        if became_working {
            self.set_status(SessionStatus::Working, None, None).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::agent_tools::approval::needs_approval;
    use crate::store::settings::ApprovalMode;

    /// Only the yolo mode (`Auto`) skips Refract's own approval card; a read never asks in any mode.
    #[tokio::test]
    async fn the_approval_card_shows_for_a_mutating_call_in_every_mode_except_auto() {
        let fx = crate::session::subagents::test_support::agent_fixture(false).await;
        let table = [
            (ApprovalMode::Ask, true, true),
            (ApprovalMode::Ask, false, false),
            (ApprovalMode::AskAndRemember, true, true),
            (ApprovalMode::AskAndRemember, false, false),
            (ApprovalMode::EditFreely, true, true),
            (ApprovalMode::EditFreely, false, false),
            (ApprovalMode::Auto, true, false),
            (ApprovalMode::Auto, false, false),
        ];

        for (mode, mutates, card_shown) in table {
            fx.agent.state.lock().await.launched_mode = mode;
            let yolo = fx.agent.tool_is_yolo().await;
            assert_eq!(
                needs_approval(mutates, yolo),
                card_shown,
                "{mode:?} mutates={mutates}"
            );
        }
    }
}

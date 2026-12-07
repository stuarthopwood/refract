// The app's `Host` for `refract_checklist`: the calling Session's agent, registry and the
// manager's one shared checklist store.

use std::sync::Arc;

use serde_json::Value;

use super::approval;
use super::checklist_tool::{checklist_with, Host};
use super::router::ToolError;
use crate::checklist::store::ChecklistStore;
use crate::checklist::tree::TreeCaller;
use crate::checklist::tree_live::{audience_live, resolve_live};
use crate::store::session_tree;

struct AppHost {
    agent: Arc<crate::session::SessionAgent>,
    call_id: String,
    store: Arc<ChecklistStore>,
}

impl Host for AppHost {
    fn caller_id(&self) -> &str {
        self.agent.tool_session_id()
    }
    async fn tree_caller(&self) -> Option<TreeCaller> {
        let manager = self.agent.tool_manager()?;
        resolve_live(self.agent.tool_registry(), &manager, self.caller_id()).await
    }
    async fn audience(&self, owner: &str) -> Vec<String> {
        match self.agent.tool_manager() {
            Some(manager) => audience_live(self.agent.tool_registry(), &manager, owner).await,
            None => vec![owner.to_string()],
        }
    }
    async fn live_children(&self, home_id: &str) -> Vec<String> {
        let sessions = self.agent.tool_registry().lock().await.snapshot().sessions;
        session_tree::live_children(&sessions, home_id)
            .map(|s| s.id.clone())
            .collect()
    }
    fn store(&self) -> &Arc<ChecklistStore> {
        &self.store
    }
    async fn is_live(&self, id: &str) -> bool {
        let registry = self.agent.tool_registry().lock().await;
        registry.get_session(id).is_some()
    }
    fn is_deleting(&self, id: &str) -> bool {
        crate::ipc::sessions_lifecycle::delete_in_flight::is_deleting(id)
    }
    async fn ask(&self, card: crate::session::agent::PendingRequest) -> Result<(), ToolError> {
        let rx = self
            .agent
            .tool_router()
            .wait_for(&approval::request_id(&self.call_id));
        self.agent.tool_raise_approval(card).await;
        super::router::approval_outcome(rx.await.ok())
    }
    fn emitter(&self) -> impl Fn(Value) + Send + 'static + use<> {
        let events = self.agent.tool_events().clone();
        move |payload| events.emit_checklist_update(payload)
    }
}

/// Entry for the router: the store is the manager's one shared store.
pub async fn checklist(
    agent: &Arc<crate::session::SessionAgent>,
    call_id: &str,
    args: &Value,
) -> Result<Value, ToolError> {
    let manager = agent
        .tool_manager()
        .ok_or_else(|| ToolError::new("session_gone", "the app is shutting down"))?;
    let host = AppHost {
        agent: agent.clone(),
        call_id: call_id.to_string(),
        store: manager.checklists().clone(),
    };
    checklist_with(&host, call_id, args).await
}

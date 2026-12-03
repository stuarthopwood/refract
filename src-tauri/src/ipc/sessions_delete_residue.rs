// `sessions.deleteResidue` (#657, FR-557, FR-562): what each unfinished delete still holds.

use serde_json::Value;

use super::{AppState, Dispatcher, HandlerFuture};

pub fn register(d: &mut Dispatcher) {
    d.register("sessions.deleteResidue", sessions_delete_residue);
}

/// The rows a delete could not finish, with what is left of each. Retry is `sessions.delete`
/// with `{ confirmed: true }` on the same id; a `needs-confirm` row reopens the Delete dialog.
pub fn sessions_delete_residue(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let rows: Vec<Value> = state
            .registry
            .lock()
            .await
            .delete_pending_sessions()
            .into_iter()
            .filter_map(|s| {
                let pending = s.delete_pending?;
                (!pending.residue.is_empty())
                    .then(|| serde_json::json!({ "id": s.id, "residue": pending.residue }))
            })
            .collect();
        Ok(Value::from(rows))
    })
}

#[cfg(test)]
#[path = "sessions_delete_residue.test.rs"]
mod tests;

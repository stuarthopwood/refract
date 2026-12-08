// The automatic-handoff emitter (#2670); split from `events.rs` to hold the line cap.

use super::{EventSink, TOKEN_GUARD_AUTO_HANDOFF};

impl EventSink {
    /// `token-guard:auto-handoff`: where an automatic handoff is; `payload` is `auto_handoff_run::event_payload`.
    pub fn emit_token_guard_auto_handoff(&self, payload: serde_json::Value) {
        self.send(TOKEN_GUARD_AUTO_HANDOFF, payload);
    }
}

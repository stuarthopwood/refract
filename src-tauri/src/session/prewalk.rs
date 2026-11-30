// Prewalk state for the Session menu. omp exposes no prewalk state field, so only its own
// `/prewalk` replies and `source: prewalk` notices count; anything else leaves the claim unknown (#695).

use serde_json::Value;

use super::agent::SessionAgent;

/// The text of a `command_output` frame.
fn command_text(frame: &Value) -> Option<&str> {
    Some(
        frame
            .get("text")
            .and_then(Value::as_str)
            .or_else(|| frame.get("message").and_then(Value::as_str))?
            .trim(),
    )
}

/// `armed`, `off` or `unknown` for one frame, or `None` when the frame says nothing about prewalk.
fn state_from_frame(frame_type: &str, frame: &Value) -> Option<&'static str> {
    match frame_type {
        "command_output" => {
            let text = command_text(frame)?;
            if text.starts_with("Prewalk on:") {
                Some("armed")
            } else if text.starts_with("Prewalk off:") || text.starts_with("Prewalk already off") {
                Some("off")
            } else {
                None
            }
        }
        "notice" if frame.get("source").and_then(Value::as_str) == Some("prewalk") => {
            let message = frame.get("message").and_then(Value::as_str)?;
            if message.contains("disarmed") {
                Some("off")
            } else if message.starts_with("Prewalk: armed")
                || message.starts_with("Prewalk: already armed")
            {
                Some("armed")
            } else {
                // A handoff or any wording we have not verified: stop claiming "armed".
                Some("unknown")
            }
        }
        _ => None,
    }
}

/// The text of a `/prewalk` reply that neither armed nor disarmed it. omp answers `success: true` even for
/// an unknown model, so only the wording tells a failure apart; `success` is never read. Its replies are
/// one line that opens with "Prewalk", so a help listing that merely mentions `/prewalk` never matches. (#1865)
fn prewalk_failure(frame_type: &str, frame: &Value) -> Option<String> {
    if frame_type != "command_output" || state_from_frame(frame_type, frame).is_some() {
        return None;
    }
    let text = command_text(frame)?;
    let (head, rest) = text.split_at_checked("prewalk".len())?;
    let opens_with_the_word =
        head.eq_ignore_ascii_case("prewalk") && !rest.starts_with(char::is_alphanumeric);
    (opens_with_the_word && !text.contains('\n')).then(|| text.to_string())
}

pub(super) async fn on_frame(agent: &SessionAgent, frame_type: &str, frame: &Value) {
    if let Some(state) = state_from_frame(frame_type, frame) {
        agent
            .events()
            .emit_prewalk_update(agent.session_id(), state);
    } else if let Some(message) = prewalk_failure(frame_type, frame) {
        agent
            .events()
            .emit_prewalk_failed(agent.session_id(), &message);
    }
}

/// A fresh omp process has reported nothing yet.
pub(super) async fn on_launch(agent: &SessionAgent) {
    agent
        .events()
        .emit_prewalk_update(agent.session_id(), "unknown");
}

#[cfg(test)]
#[path = "prewalk.test.rs"]
mod tests;

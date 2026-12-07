// The usage-limit chip's data (#521): `get_state.usageLimit`. No OMP event carries it, so the settle
// re-sync reads it (a slash command is a prompt turn and settles too) and a slow poll re-reads it
// while a turn runs.

use serde_json::{json, Value};

use super::schedule_readout_update;
use crate::session::agent::SessionAgent;

const GET_STATE_TIMEOUT_MS: u64 = 5_000;

#[derive(Debug, Clone, PartialEq)]
pub(super) struct UsageLimitState {
    stage: String,
    resets_at_sec: i64,
    allowance_left_percent: Option<f64>,
}

impl UsageLimitState {
    pub(super) fn to_json(&self) -> Value {
        let mut value = json!({ "stage": self.stage, "resetsAtSec": self.resets_at_sec });
        if let Some(percent) = self.allowance_left_percent {
            value["allowanceLeftPercent"] = json!(percent);
        }
        value
    }
}

/// `None` when the field is absent or malformed, so a bad frame hides the chip rather than showing nonsense.
pub(super) fn parse_usage_limit(value: &Value) -> Option<UsageLimitState> {
    let stage = value.get("stage").and_then(Value::as_str)?;
    let resets_at = value.get("resetsAtSec").and_then(Value::as_f64)?;
    if stage.is_empty() || !resets_at.is_finite() {
        return None;
    }
    Some(UsageLimitState {
        stage: stage.to_string(),
        resets_at_sec: resets_at as i64,
        allowance_left_percent: value
            .get("allowanceLeftPercent")
            .and_then(Value::as_f64)
            .filter(|p| p.is_finite()),
    })
}

/// Re-reads only `usageLimit` while a turn runs: the full sync would write the registry and fetch
/// credits on every poll. A failed read keeps the last value, like the other readings.
pub(super) async fn refresh_while_running(agent: &SessionAgent) {
    if !agent
        .with_readout_state(|s| s.turn_started_at.is_some())
        .await
    {
        return;
    }
    let Ok(res) = agent
        .request_rpc(json!({ "type": "get_state" }), GET_STATE_TIMEOUT_MS)
        .await
    else {
        return;
    };
    if res.get("success").and_then(Value::as_bool) != Some(true) {
        return;
    }
    let limit = res
        .get("data")
        .and_then(|d| d.get("usageLimit"))
        .and_then(parse_usage_limit);
    agent.with_readout_state(|s| s.usage_limit = limit).await;
    schedule_readout_update(agent).await;
}

#[cfg(test)]
#[path = "readout_usage_limit.test.rs"]
mod tests;

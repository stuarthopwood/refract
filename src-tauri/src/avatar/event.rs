use serde::{Deserialize, Serialize};

use super::emotion::{AvatarEmotion, AvatarFrameKey, RestEmotion};

/// The `avatar:state` payload (contracts/avatar-ipc.md). `ttl_ms` only rides a reaction, and
/// `reason` is never set in v1 so no prompt, tool or error text can leave Rust (FR-020).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarStateEvent {
    pub agent_id: String,
    pub emotion: AvatarEmotion,
    pub rest_emotion: RestEmotion,
    pub frame_key: AvatarFrameKey,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ttl_ms: Option<u64>,
    pub seq: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn rest_event() -> AvatarStateEvent {
        AvatarStateEvent {
            agent_id: "s1".into(),
            emotion: AvatarEmotion::Thinking,
            rest_emotion: RestEmotion::Thinking,
            frame_key: AvatarFrameKey::Thinking,
            ttl_ms: None,
            seq: 3,
            reason: None,
        }
    }

    #[test]
    fn rest_event_wire_json_is_camel_case_without_optional_keys() {
        let wire: Value = serde_json::to_value(rest_event()).unwrap();
        assert_eq!(
            wire,
            json!({
                "agentId": "s1",
                "emotion": "thinking",
                "restEmotion": "thinking",
                "frameKey": "thinking",
                "seq": 3
            })
        );
        let object = wire.as_object().unwrap();
        assert!(!object.contains_key("ttlMs") && !object.contains_key("reason"));
    }

    #[test]
    fn reaction_event_carries_ttl_and_round_trips() {
        let event = AvatarStateEvent {
            emotion: AvatarEmotion::Excited,
            rest_emotion: RestEmotion::Idle,
            frame_key: AvatarFrameKey::Excited,
            ttl_ms: Some(2_800),
            ..rest_event()
        };
        let wire = serde_json::to_string(&event).unwrap();
        assert!(wire.contains("\"ttlMs\":2800"));
        assert_eq!(
            serde_json::from_str::<AvatarStateEvent>(&wire).unwrap(),
            event
        );
    }

    #[test]
    fn an_unknown_emotion_or_frame_in_a_payload_fails_to_parse() {
        let bad_emotion = r#"{"agentId":"s","emotion":"ecstatic","restEmotion":"idle","frameKey":"idle","seq":1}"#;
        let bad_frame =
            r#"{"agentId":"s","emotion":"idle","restEmotion":"idle","frameKey":"sleepy","seq":1}"#;
        assert!(serde_json::from_str::<AvatarStateEvent>(bad_emotion).is_err());
        assert!(serde_json::from_str::<AvatarStateEvent>(bad_frame).is_err());
    }
}

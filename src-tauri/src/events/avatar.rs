// `avatar:state` (#2512): the Personal Agent character's pose, sent only when it changes. Split from
// `events.rs` to hold the line cap. The payload is the contract's `AvatarStateEvent`, which holds no text.

use super::{EventSink, AVATAR_STATE};
use crate::avatar::event::AvatarStateEvent;

impl EventSink {
    /// `avatar:state`, sent only when the pose changes; the caller tracks Personal Agent Sessions only.
    pub fn emit_avatar_state(&self, event: &AvatarStateEvent) {
        self.send(AVATAR_STATE, event);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::avatar::emotion::{AvatarEmotion, AvatarFrameKey, RestEmotion};

    #[test]
    fn the_event_name_and_payload_fields_match_the_contract() {
        assert_eq!(AVATAR_STATE, "avatar:state");
        let event = AvatarStateEvent {
            agent_id: "s1".into(),
            emotion: AvatarEmotion::Working,
            rest_emotion: RestEmotion::Working,
            frame_key: AvatarFrameKey::Working,
            ttl_ms: None,
            seq: 4,
            reason: None,
        };
        let wire = serde_json::to_value(&event).unwrap();
        let mut keys: Vec<&str> = wire
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            ["agentId", "emotion", "frameKey", "restEmotion", "seq"]
        );
        assert_eq!(wire["restEmotion"], "working");
    }
}

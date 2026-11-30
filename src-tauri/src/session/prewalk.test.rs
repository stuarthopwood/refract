use super::*;
use serde_json::json;

fn output(text: &str) -> Value {
    json!({ "type": "command_output", "success": true, "text": text })
}

#[test]
fn an_unknown_model_reply_with_success_true_is_a_failure_and_not_armed() {
    let frame = output("Prewalk: unknown model \"nope\"");

    assert_eq!(state_from_frame("command_output", &frame), None);
    assert_eq!(
        prewalk_failure("command_output", &frame).as_deref(),
        Some("Prewalk: unknown model \"nope\"")
    );
}

#[test]
fn the_failure_text_is_read_from_the_message_field_too() {
    let frame = json!({ "type": "command_output", "message": "  Prewalk model missing  " });

    assert_eq!(
        prewalk_failure("command_output", &frame).as_deref(),
        Some("Prewalk model missing")
    );
}

#[test]
fn armed_off_and_already_off_replies_are_not_failures() {
    for (text, state) in [
        ("Prewalk on: fast-model", "armed"),
        ("Prewalk off: back to normal", "off"),
        ("Prewalk already off", "off"),
    ] {
        let frame = output(text);
        assert_eq!(state_from_frame("command_output", &frame), Some(state));
        assert_eq!(prewalk_failure("command_output", &frame), None, "{text}");
    }
}

#[test]
fn an_unrelated_command_output_is_not_a_failure() {
    assert_eq!(
        prewalk_failure("command_output", &output("Compacted 12 messages")),
        None
    );
    assert_eq!(prewalk_failure("command_output", &json!({})), None);
}

#[test]
fn only_a_command_output_frame_can_be_a_failure() {
    let frame = json!({ "type": "notice", "source": "prewalk", "message": "Prewalk: handoff" });

    assert_eq!(prewalk_failure("notice", &frame), None);
}

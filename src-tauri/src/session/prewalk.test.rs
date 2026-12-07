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

#[test]
fn help_text_that_only_mentions_prewalk_is_not_a_failure() {
    let listing = "Commands:\n/compact  Compact the context\n/prewalk <model>  Arm prewalk";
    for text in [
        listing,
        "Use /prewalk to arm it",
        "Prewalking is not a command",
    ] {
        assert_eq!(
            prewalk_failure("command_output", &output(text)),
            None,
            "{text}"
        );
    }
}

#[test]
fn a_failure_is_matched_whatever_the_case_of_the_opening_word() {
    assert_eq!(
        prewalk_failure("command_output", &output("prewalk: no model set")).as_deref(),
        Some("prewalk: no model set")
    );
}

use crate::events::goal::payloads_for_test as sent;

#[tokio::test]
async fn a_failed_prewalk_emits_one_failure_with_omps_text_and_no_state_update() {
    let fx = crate::session::subagents::test_support::agent_fixture(false).await;

    on_frame(
        &fx.agent,
        "command_output",
        &output("Prewalk: unknown model \"nope\""),
    )
    .await;

    assert_eq!(
        sent(&fx.id, crate::events::PREWALK_FAILED),
        [json!({ "sessionId": fx.id, "message": "Prewalk: unknown model \"nope\"" })]
    );
    assert!(sent(&fx.id, crate::events::PREWALK_UPDATE).is_empty());
}

#[tokio::test]
async fn an_armed_reply_emits_a_state_update_and_no_failure() {
    let fx = crate::session::subagents::test_support::agent_fixture(false).await;

    on_frame(&fx.agent, "command_output", &output("Prewalk on: fast")).await;

    assert_eq!(
        sent(&fx.id, crate::events::PREWALK_UPDATE),
        [json!({ "sessionId": fx.id, "state": "armed" })]
    );
    assert!(sent(&fx.id, crate::events::PREWALK_FAILED).is_empty());
}

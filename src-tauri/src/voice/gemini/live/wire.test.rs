use serde_json::json;

use super::*;

#[test]
fn realtime_input_serialises_with_camel_case_names() {
    let message = RealtimeInputMessage {
        realtime_input: RealtimeInput {
            audio: Blob {
                data: "AAA=".into(),
                mime_type: INPUT_AUDIO_MIME.into(),
            },
        },
    };
    assert_eq!(
        serde_json::to_value(&message).unwrap(),
        json!({"realtimeInput": {"audio": {"data": "AAA=", "mimeType": "audio/pcm;rate=16000"}}})
    );
}

#[test]
fn tool_response_omits_scheduling_unless_set() {
    let response = |scheduling: Option<&str>| ToolResponseMessage {
        tool_response: ToolResponse {
            function_responses: vec![FunctionResponse {
                id: "c1".into(),
                name: "ask_personal_agent".into(),
                response: json!({"result": "done"}),
                scheduling: scheduling.map(str::to_owned),
            }],
        },
    };
    let plain = serde_json::to_value(response(None)).unwrap();
    assert_eq!(
        plain,
        json!({"toolResponse": {"functionResponses": [
            {"id": "c1", "name": "ask_personal_agent", "response": {"result": "done"}}
        ]}})
    );
    let idle = serde_json::to_value(response(Some("WHEN_IDLE"))).unwrap();
    assert_eq!(
        idle["toolResponse"]["functionResponses"][0]["scheduling"],
        "WHEN_IDLE"
    );
}

#[test]
fn session_resumption_carries_a_handle_only_on_a_reconnect() {
    let fresh = serde_json::to_value(SessionResumption::default()).unwrap();
    assert_eq!(fresh, json!({}));
    let resumed = serde_json::to_value(SessionResumption {
        handle: Some("h1".into()),
    })
    .unwrap();
    assert_eq!(resumed, json!({"handle": "h1"}));
}

#[test]
fn a_setup_round_trips() {
    let setup = SetupMessage {
        setup: Setup {
            model: "models/m".into(),
            generation_config: GenerationConfig {
                response_modalities: vec!["AUDIO".into()],
                speech_config: SpeechConfig {
                    voice_config: VoiceConfig {
                        prebuilt_voice_config: PrebuiltVoiceConfig {
                            voice_name: "Orus".into(),
                        },
                    },
                },
                thinking_config: ThinkingConfig {
                    thinking_level: "MINIMAL".into(),
                },
            },
            system_instruction: Content {
                parts: vec![TextPart { text: "hi".into() }],
            },
            tools: vec![Tool {
                function_declarations: vec![FunctionDeclaration {
                    name: "f".into(),
                    description: "d".into(),
                    parameters: json!({"type": "OBJECT"}),
                    behavior: Some("NON_BLOCKING".into()),
                }],
            }],
            session_resumption: SessionResumption::default(),
            context_window_compression: ContextWindowCompression {
                trigger_tokens: "1".into(),
                sliding_window: SlidingWindow {
                    target_tokens: "2".into(),
                },
            },
            input_audio_transcription: Empty {},
            output_audio_transcription: Empty {},
        },
    };
    let text = serde_json::to_string(&setup).unwrap();
    assert!(text.contains("\"inputAudioTranscription\":{}"));
    assert!(text.contains("\"contextWindowCompression\""));
    assert_eq!(serde_json::from_str::<SetupMessage>(&text).unwrap(), setup);
}

#[test]
fn one_event_can_carry_several_parts_and_transcriptions() {
    let message = ServerMessage::parse(
        r#"{"serverContent":{"modelTurn":{"parts":[
            {"inlineData":{"data":"AQI=","mimeType":"audio/pcm;rate=24000"}},
            {"inlineData":{"data":"AwQ=","mimeType":"audio/pcm;rate=24000"}},
            {"text":"hello"}]},
          "inputTranscription":{"text":"hi"},"outputTranscription":{"text":"hello"},
          "turnComplete":true}}"#,
    )
    .unwrap();
    let content = message.server_content.unwrap();
    let parts = content.model_turn.unwrap().parts;
    assert_eq!(parts.len(), 3);
    assert_eq!(parts[1].inline_data.as_ref().unwrap().data, "AwQ=");
    assert_eq!(parts[2].text.as_deref(), Some("hello"));
    assert_eq!(content.input_transcription.unwrap().text, "hi");
    assert_eq!(content.output_transcription.unwrap().text, "hello");
    assert!(content.turn_complete && !content.interrupted);
}

#[test]
fn interrupted_and_setup_complete_parse() {
    let interrupted = ServerMessage::parse(r#"{"serverContent":{"interrupted":true}}"#).unwrap();
    assert!(interrupted.server_content.unwrap().interrupted);
    let ready = ServerMessage::parse(r#"{"setupComplete":{}}"#).unwrap();
    assert!(ready.setup_complete.is_some());
}

#[test]
fn tool_calls_and_cancellations_parse() {
    let call = ServerMessage::parse(
        r#"{"toolCall":{"functionCalls":[
            {"id":"a","name":"ask_personal_agent","args":{"request":"x"}},
            {"id":"b","name":"other","args":{}}]}}"#,
    )
    .unwrap()
    .tool_call
    .unwrap();
    assert_eq!(call.function_calls.len(), 2);
    assert_eq!(call.function_calls[0].args["request"], "x");
    let cancel = ServerMessage::parse(r#"{"toolCallCancellation":{"ids":["a"]}}"#)
        .unwrap()
        .tool_call_cancellation
        .unwrap();
    assert_eq!(cancel.ids, vec!["a"]);
}

#[test]
fn go_away_and_resumption_updates_parse() {
    let away = ServerMessage::parse(r#"{"goAway":{"timeLeft":"50.5s"}}"#)
        .unwrap()
        .go_away
        .unwrap();
    assert_eq!(
        away.time_left(),
        Some(std::time::Duration::from_millis(50_500))
    );
    let bad = GoAway {
        time_left: "soon".into(),
    };
    assert_eq!(bad.time_left(), None);
    let update =
        ServerMessage::parse(r#"{"sessionResumptionUpdate":{"newHandle":"h","resumable":true}}"#)
            .unwrap()
            .session_resumption_update
            .unwrap();
    assert_eq!(update.new_handle.as_deref(), Some("h"));
    assert!(update.resumable);
}

#[test]
fn usage_metadata_defaults_missing_counts_to_zero() {
    let usage =
        ServerMessage::parse(r#"{"usageMetadata":{"promptTokenCount":10,"totalTokenCount":15}}"#)
            .unwrap()
            .usage_metadata
            .unwrap();
    assert_eq!(usage.prompt_token_count, 10);
    assert_eq!(usage.response_token_count, 0);
    assert_eq!(usage.total_token_count, 15);
}

#[test]
fn unknown_server_fields_are_ignored() {
    assert!(ServerMessage::parse(r#"{"somethingNew":{"a":1}}"#).is_ok());
}

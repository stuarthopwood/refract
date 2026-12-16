use serde_json::json;

use super::*;

fn round_trip_command(command: Command) {
    let line = encode_line(&command).unwrap();
    assert_eq!(decode_line::<Command>(&line).unwrap(), command);
}

fn round_trip_event(event: Event) {
    let line = encode_line(&event).unwrap();
    assert_eq!(decode_line::<Event>(&line).unwrap(), event);
}

#[test]
fn every_command_round_trips() {
    round_trip_command(Command::Load {
        id: 1,
        model_dir: "C:\\Users\\a b\\voice".to_owned(),
        threads: 2,
    });
    round_trip_command(Command::Start {
        id: 2,
        device_id: None,
    });
    round_trip_command(Command::Start {
        id: 3,
        device_id: Some("mic-1".to_owned()),
    });
    round_trip_command(Command::Stop { id: 4 });
    round_trip_command(Command::Cancel { id: 5 });
    round_trip_command(Command::Devices { id: 6 });
    round_trip_command(Command::Shutdown { id: 7 });
}

#[test]
fn every_event_round_trips() {
    round_trip_event(Event::Ready {
        id: 1,
        load_ms: 3100,
    });
    round_trip_event(Event::Level { rms: 0.25 });
    round_trip_event(Event::Transcript {
        id: 4,
        text: "hello there".to_owned(),
        audio_ms: 1500,
        infer_ms: 800,
    });
    round_trip_event(Event::Devices {
        id: 6,
        list: vec![DeviceInfo {
            id: "mic-1".to_owned(),
            name: "Headset".to_owned(),
            is_default: true,
        }],
    });
    round_trip_event(Event::Error {
        id: Some(2),
        code: ErrorCode::Busy,
        message: "already recording".to_owned(),
    });
    round_trip_event(Event::Error {
        id: None,
        code: ErrorCode::MicDisconnected,
        message: "device removed".to_owned(),
    });
}

#[test]
fn every_spoken_reply_message_round_trips() {
    round_trip_command(Command::LoadTts {
        id: 10,
        dir: "C:\\Users\\a b\\voice\\tts".to_owned(),
        clip: "C:\\Users\\a b\\voice.wav".to_owned(),
        threads: 2,
    });
    round_trip_command(Command::Speak {
        id: 11,
        reply_id: "r-1".to_owned(),
        index: 3,
        text: "Hello there.".to_owned(),
    });
    round_trip_command(Command::SpeakStop { id: 12 });
    round_trip_event(Event::TtsReady {
        id: 10,
        load_ms: 900,
        sample_rate: 24_000,
    });
    round_trip_event(Event::SpeakStarted {
        reply_id: "r-1".to_owned(),
        index: 3,
        first_audio_ms: 640,
    });
    for reason in [
        SpeakDoneReason::Finished,
        SpeakDoneReason::Stopped,
        SpeakDoneReason::Error,
    ] {
        round_trip_event(Event::SpeakDone {
            reply_id: "r-1".to_owned(),
            index: 3,
            reason,
            audio_ms: 2100,
            infer_ms: 700,
        });
    }
}

#[test]
fn spoken_reply_wire_shape_matches_the_contract() {
    let line = encode_line(&Command::Speak {
        id: 4,
        reply_id: "r".to_owned(),
        index: 0,
        text: "t".to_owned(),
    })
    .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&line).unwrap(),
        json!({"v": 4, "type": "speak", "id": 4, "replyId": "r", "index": 0, "text": "t"})
    );
    let line = encode_line(&Command::LoadTts {
        id: 5,
        dir: "d".to_owned(),
        clip: "c".to_owned(),
        threads: 2,
    })
    .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&line).unwrap(),
        json!({"v": 4, "type": "loadTts", "id": 5, "dir": "d", "clip": "c", "threads": 2})
    );
    let line = encode_line(&Event::SpeakDone {
        reply_id: "r".to_owned(),
        index: 1,
        reason: SpeakDoneReason::Stopped,
        audio_ms: 5,
        infer_ms: 6,
    })
    .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&line).unwrap(),
        json!({"v": 4, "type": "speakDone", "replyId": "r", "index": 1, "reason": "stopped",
               "audioMs": 5, "inferMs": 6})
    );
}

#[test]
fn version_one_messages_still_decode_and_are_answered_in_version_one() {
    let (version, command) =
        decode_versioned::<Command>(r#"{"v":1,"type":"load","id":3,"modelDir":"m","threads":2}"#)
            .unwrap();
    assert_eq!(version, 1);
    assert_eq!(
        command,
        Command::Load {
            id: 3,
            model_dir: "m".to_owned(),
            threads: 2
        }
    );
    let reply = encode_line_at(&Event::Ready { id: 3, load_ms: 1 }, version).unwrap();
    assert!(reply.starts_with(r#"{"v":1,"#), "{reply}");
    let (v2, _) = decode_versioned::<Command>(r#"{"v":2,"type":"stop","id":3}"#).unwrap();
    assert_eq!(v2, 2);
}

#[test]
fn speak_without_a_reply_id_is_rejected() {
    let err = decode_line::<Command>(r#"{"v":2,"type":"speak","id":1,"index":0,"text":"hi"}"#)
        .unwrap_err();
    assert!(matches!(err, ProtocolError::Malformed(_)), "{err:?}");
    assert_eq!(err.code(), ErrorCode::Internal);
}

#[test]
fn speak_text_with_newlines_quotes_and_non_ascii_stays_one_line() {
    let text = "line one\nsays \"héllo\" – 你好 🙂\r\nend";
    let command = Command::Speak {
        id: 2,
        reply_id: "r".to_owned(),
        index: 0,
        text: text.to_owned(),
    };
    let line = encode_line(&command).unwrap();
    assert_eq!(line.matches('\n').count(), 1, "{line:?}");
    assert_eq!(decode_line::<Command>(&line).unwrap(), command);
}

#[test]
fn spoken_reply_messages_ignore_unknown_fields() {
    let command: Command =
        decode_line(r#"{"v":2,"type":"speakStop","id":8,"voice":"x","nested":{"a":1}}"#).unwrap();
    assert_eq!(command, Command::SpeakStop { id: 8 });
}

#[test]
fn speak_done_rejects_an_unknown_reason() {
    let err = decode_line::<Event>(
        r#"{"v":2,"type":"speakDone","replyId":"r","index":0,"reason":"paused","audioMs":1,"inferMs":1}"#,
    )
    .unwrap_err();
    assert!(matches!(err, ProtocolError::Malformed(_)), "{err:?}");
}

#[test]
fn wire_shape_matches_the_documented_field_names() {
    let line = encode_line(&Command::Load {
        id: 9,
        model_dir: "m".to_owned(),
        threads: 2,
    })
    .unwrap();
    let value: Value = serde_json::from_str(&line).unwrap();
    assert_eq!(
        value,
        json!({"v": 4, "type": "load", "id": 9, "modelDir": "m", "threads": 2})
    );

    let line = encode_line(&Event::Transcript {
        id: 9,
        text: "t".to_owned(),
        audio_ms: 10,
        infer_ms: 5,
    })
    .unwrap();
    let value: Value = serde_json::from_str(&line).unwrap();
    assert_eq!(
        value,
        json!({"v": 4, "type": "transcript", "id": 9, "text": "t", "audioMs": 10, "inferMs": 5})
    );
}

#[test]
fn every_error_code_uses_its_snake_case_name() {
    let names = [
        (ErrorCode::ModelMissing, "model_missing"),
        (ErrorCode::ModelCorrupt, "model_corrupt"),
        (ErrorCode::MicUnavailable, "mic_unavailable"),
        (ErrorCode::MicDisconnected, "mic_disconnected"),
        (ErrorCode::MicSilent, "mic_silent"),
        (ErrorCode::Busy, "busy"),
        (ErrorCode::Internal, "internal"),
        (ErrorCode::TtsModelMissing, "tts_model_missing"),
        (ErrorCode::TtsModelCorrupt, "tts_model_corrupt"),
        (ErrorCode::ClipMissing, "clip_missing"),
        (ErrorCode::ClipInvalid, "clip_invalid"),
        (
            ErrorCode::AudioOutputUnavailable,
            "audio_output_unavailable",
        ),
    ];
    for (code, name) in names {
        assert_eq!(serde_json::to_value(code).unwrap(), json!(name));
        assert_eq!(
            serde_json::from_value::<ErrorCode>(json!(name)).unwrap(),
            code
        );
    }
}

#[test]
fn unknown_version_is_rejected_as_internal() {
    for line in [
        r#"{"v":5,"type":"stop","id":1}"#,
        r#"{"v":0,"type":"stop","id":1}"#,
        r#"{"v":"1","type":"stop","id":1}"#,
        r#"{"type":"stop","id":1}"#,
    ] {
        let err = decode_line::<Command>(line).unwrap_err();
        assert!(
            matches!(err, ProtocolError::UnsupportedVersion { .. }),
            "{line}: {err:?}"
        );
        assert_eq!(err.code(), ErrorCode::Internal);
    }
}

#[test]
fn command_without_an_id_is_rejected() {
    let err = decode_line::<Command>(r#"{"v":1,"type":"stop"}"#).unwrap_err();
    assert!(matches!(err, ProtocolError::Malformed(_)), "{err:?}");
    assert_eq!(err.code(), ErrorCode::Internal);
}

#[test]
fn malformed_input_is_rejected_without_panicking() {
    for line in [
        "",
        "\n",
        "not json",
        "{",
        r#"{"v":1,"type":"stop","id":1"#,
        "[1,2]",
        "null",
        r#"{"v":1}"#,
        r#"{"v":1,"type":"launch","id":1}"#,
        r#"{"v":1,"type":"stop","id":"one"}"#,
    ] {
        let err = decode_line::<Command>(line).unwrap_err();
        assert_eq!(err.code(), ErrorCode::Internal, "{line}");
    }
}

#[test]
fn error_event_id_is_optional_on_the_wire() {
    let with_id: Event =
        decode_line(r#"{"v":1,"type":"error","id":3,"code":"busy","message":"m"}"#).unwrap();
    assert_eq!(
        with_id,
        Event::Error {
            id: Some(3),
            code: ErrorCode::Busy,
            message: "m".to_owned()
        }
    );
    let without_id: Event =
        decode_line(r#"{"v":1,"type":"error","code":"mic_silent","message":"m"}"#).unwrap();
    assert_eq!(
        without_id,
        Event::Error {
            id: None,
            code: ErrorCode::MicSilent,
            message: "m".to_owned()
        }
    );
    let line = encode_line(&without_id).unwrap();
    assert!(!line.contains("\"id\""), "{line}");
}

#[test]
fn unknown_fields_are_ignored() {
    let command: Command =
        decode_line(r#"{"v":1,"type":"stop","id":8,"futureFlag":true,"nested":{"a":1}}"#).unwrap();
    assert_eq!(command, Command::Stop { id: 8 });
    let event: Event = decode_line(r#"{"v":1,"type":"level","rms":0.5,"peak":0.9}"#).unwrap();
    assert_eq!(event, Event::Level { rms: 0.5 });
}

#[test]
fn transcript_with_newlines_and_quotes_stays_one_line() {
    let text = "line one\nline \"two\"\r\nback\\slash\ttab";
    let event = Event::Transcript {
        id: 1,
        text: text.to_owned(),
        audio_ms: 1,
        infer_ms: 1,
    };
    let line = encode_line(&event).unwrap();
    assert_eq!(line.matches('\n').count(), 1, "{line:?}");
    assert!(line.ends_with('\n'));
    assert_eq!(decode_line::<Event>(&line).unwrap(), event);
}

#[test]
fn command_id_accessor_returns_each_variants_id() {
    assert_eq!(Command::Shutdown { id: 11 }.id(), 11);
    assert_eq!(
        Command::Start {
            id: 12,
            device_id: None
        }
        .id(),
        12
    );
}

#[test]
fn every_live_audio_message_round_trips() {
    round_trip_command(Command::Hello);
    round_trip_command(Command::CaptureStream { id: 11 });
    round_trip_command(Command::CaptureStreamStop { id: 12 });
    round_trip_command(Command::PlayPcm {
        id: 13,
        pcm: "AAABAA==".to_owned(),
    });
    round_trip_command(Command::PlayStop { id: 14 });
    round_trip_event(Event::Hello { version: 4 });
    round_trip_event(Event::CaptureStreaming { id: 11 });
    round_trip_event(Event::CaptureChunk {
        id: 11,
        seq: 7,
        pcm: "AAABAA==".to_owned(),
    });
    round_trip_event(Event::CaptureStreamStopped { id: 12 });
}

#[test]
fn live_audio_wire_shape_matches_the_contract() {
    let value = |line: String| serde_json::from_str::<Value>(&line).unwrap();
    assert_eq!(
        value(encode_line(&Command::Hello).unwrap()),
        json!({"v": 4, "type": "hello"})
    );
    assert_eq!(
        value(encode_line(&Command::CaptureStream { id: 1 }).unwrap()),
        json!({"v": 4, "type": "captureStream", "id": 1})
    );
    assert_eq!(
        value(encode_line(&Command::CaptureStreamStop { id: 2 }).unwrap()),
        json!({"v": 4, "type": "captureStreamStop", "id": 2})
    );
    assert_eq!(
        value(
            encode_line(&Command::PlayPcm {
                id: 3,
                pcm: "AA==".to_owned()
            })
            .unwrap()
        ),
        json!({"v": 4, "type": "playPcm", "id": 3, "pcm": "AA=="})
    );
    assert_eq!(
        value(encode_line(&Command::PlayStop { id: 4 }).unwrap()),
        json!({"v": 4, "type": "playStop", "id": 4})
    );
    assert_eq!(
        value(encode_line(&Event::Hello { version: 4 }).unwrap()),
        json!({"v": 4, "type": "hello", "version": 4})
    );
    assert_eq!(
        value(encode_line(&Event::CaptureStreaming { id: 1 }).unwrap()),
        json!({"v": 4, "type": "captureStreaming", "id": 1})
    );
    assert_eq!(
        value(
            encode_line(&Event::CaptureChunk {
                id: 1,
                seq: 5,
                pcm: "AA==".to_owned()
            })
            .unwrap()
        ),
        json!({"v": 4, "type": "captureChunk", "id": 1, "seq": 5, "pcm": "AA=="})
    );
    assert_eq!(
        value(encode_line(&Event::CaptureStreamStopped { id: 2 }).unwrap()),
        json!({"v": 4, "type": "captureStreamStopped", "id": 2})
    );
}

#[test]
fn hello_decodes_from_a_bare_line_and_ignores_extra_fields() {
    assert_eq!(
        decode_line::<Command>(r#"{"v":4,"type":"hello"}"#).unwrap(),
        Command::Hello
    );
    assert_eq!(
        decode_line::<Command>(r#"{"v":4,"type":"hello","extra":1}"#).unwrap(),
        Command::Hello
    );
}

#[test]
fn version_five_is_still_refused() {
    let err = decode_line::<Command>(r#"{"v":5,"type":"hello"}"#).unwrap_err();
    assert!(
        matches!(err, ProtocolError::UnsupportedVersion { .. }),
        "{err:?}"
    );
}

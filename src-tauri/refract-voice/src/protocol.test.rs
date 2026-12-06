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
        json!({"v": 1, "type": "load", "id": 9, "modelDir": "m", "threads": 2})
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
        json!({"v": 1, "type": "transcript", "id": 9, "text": "t", "audioMs": 10, "inferMs": 5})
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
        r#"{"v":2,"type":"stop","id":1}"#,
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

use std::future::Future;
use std::time::Duration;

use refract_voice::protocol::{
    decode_line, decode_pcm16, encode_pcm16, CaptureMode, ErrorCode, AUDIO_CHUNK_BYTES,
};
use tokio::io::{duplex, DuplexStream, Lines};
use tokio::sync::mpsc::UnboundedReceiver;

use super::*;
use crate::voice::gemini::GeminiError;

/// The scripted sidecar: reads the commands the client sent and writes whatever events a test wants.
struct Fake {
    commands: Lines<BufReader<DuplexStream>>,
    out: DuplexStream,
}

impl Fake {
    async fn command(&mut self) -> Command {
        let line = self.commands.next_line().await.unwrap().unwrap();
        decode_line(&line).unwrap()
    }

    async fn send(&mut self, event: Event) {
        self.send_raw(encode_line(&event).unwrap().trim_end()).await;
    }

    async fn send_raw(&mut self, line: &str) {
        self.out.write_all(line.as_bytes()).await.unwrap();
        self.out.write_all(b"\n").await.unwrap();
    }
}

fn connect() -> (
    SidecarClient<DuplexStream>,
    UnboundedReceiver<SidecarEvent>,
    Fake,
) {
    let (client_writes, fake_reads) = duplex(4096);
    let (fake_writes, client_reads) = duplex(4096);
    let (client, events) = SidecarClient::new(client_reads, client_writes);
    let fake = Fake {
        commands: BufReader::new(fake_reads).lines(),
        out: fake_writes,
    };
    (client, events, fake)
}

async fn within<T>(future: impl Future<Output = T>) -> T {
    tokio::time::timeout(Duration::from_secs(5), future)
        .await
        .expect("timed out")
}

fn transcript(id: u64, text: &str) -> Event {
    Event::Transcript {
        id,
        text: text.to_owned(),
        audio_ms: 1200,
        infer_ms: 300,
    }
}

#[tokio::test]
async fn a_reply_reaches_the_request_with_its_id_when_replies_come_out_of_order() {
    let (client, _events, mut fake) = connect();
    let script = async {
        let first = fake.command().await;
        let second = fake.command().await;
        for command in [second, first] {
            match command {
                Command::Load {
                    id,
                    model_dir,
                    threads,
                } => {
                    assert_eq!((model_dir.as_str(), threads), ("model-dir", 2));
                    fake.send(Event::Ready { id, load_ms: 42 }).await;
                }
                Command::Stop { id } => fake.send(transcript(id, "hello")).await,
                other => panic!("unexpected command {other:?}"),
            }
        }
    };

    let (loaded, stopped, ()) = within(async {
        tokio::join!(
            client.load(Path::new("model-dir"), 2),
            client.stop(Duration::ZERO),
            script
        )
    })
    .await;

    assert_eq!(loaded, Ok(42));
    assert_eq!(
        stopped,
        Ok(Transcript {
            text: "hello".to_owned(),
            audio_ms: 1200,
            infer_ms: 300
        })
    );
}

#[tokio::test]
async fn an_error_with_an_id_fails_only_that_request() {
    let (client, _events, mut fake) = connect();
    let script = async {
        let first = fake.command().await;
        let second = fake.command().await;
        for command in [first, second] {
            match command {
                Command::Load { id, .. } => {
                    fake.send(Event::Error {
                        id: Some(id),
                        code: ErrorCode::ModelCorrupt,
                        message: "bad weights".to_owned(),
                    })
                    .await;
                }
                Command::Stop { id } => fake.send(transcript(id, "still fine")).await,
                other => panic!("unexpected command {other:?}"),
            }
        }
    };

    let (loaded, stopped, ()) = within(async {
        tokio::join!(
            client.load(Path::new("m"), 2),
            client.stop(Duration::ZERO),
            script
        )
    })
    .await;

    assert_eq!(
        loaded,
        Err(VoiceError::ModelCorrupt("bad weights".to_owned()))
    );
    assert_eq!(stopped.unwrap().text, "still fine");
}

#[tokio::test]
async fn end_of_output_while_a_request_waits_yields_internal_and_closes_the_client() {
    let (client, mut events, fake) = connect();
    let script = async move {
        let mut fake = fake;
        fake.command().await;
    };

    let (stopped, ()) = within(async { tokio::join!(client.stop(Duration::ZERO), script) }).await;

    assert!(
        matches!(stopped, Err(VoiceError::Internal(_))),
        "{stopped:?}"
    );
    assert_eq!(within(events.recv()).await, Some(SidecarEvent::Exited));
    let after = client.start(None).await;
    assert!(matches!(after, Err(VoiceError::Internal(_))), "{after:?}");
}

#[tokio::test]
async fn an_unsupported_protocol_version_fails_the_waiting_request() {
    let (client, _events, mut fake) = connect();
    let script = async {
        fake.command().await;
        fake.send_raw(r#"{"v":99,"type":"ready","id":1,"loadMs":1}"#)
            .await;
    };

    let (loaded, ()) = within(async { tokio::join!(client.load(Path::new("m"), 2), script) }).await;

    match loaded {
        Err(VoiceError::Internal(message)) => assert!(message.contains("version"), "{message}"),
        other => panic!("expected internal, got {other:?}"),
    }
}

#[tokio::test]
async fn unknown_event_types_and_malformed_lines_are_ignored() {
    let (_client, mut events, mut fake) = connect();
    fake.send_raw(r#"{"v":1,"type":"mystery","id":9}"#).await;
    fake.send_raw("not json at all").await;
    fake.send(Event::Ready { id: 77, load_ms: 5 }).await;

    assert_eq!(
        within(events.recv()).await,
        Some(SidecarEvent::Ready { id: 77, load_ms: 5 })
    );
}

#[tokio::test]
async fn level_events_never_reach_the_consumer() {
    let (_client, mut events, mut fake) = connect();
    fake.send(Event::Level { rms: 0.5 }).await;
    fake.send(Event::Level { rms: 0.9 }).await;
    fake.send(transcript(5, "after the levels")).await;

    assert_eq!(
        within(events.recv()).await,
        Some(SidecarEvent::Transcript {
            id: 5,
            text: "after the levels".to_owned(),
            audio_ms: 1200,
            infer_ms: 300
        })
    );
}

#[tokio::test]
async fn a_failed_start_reaches_the_consumer_with_the_id_start_returned() {
    let (client, mut events, mut fake) = connect();
    let script = async {
        let Command::Start { id, device_id, .. } = fake.command().await else {
            panic!("expected start");
        };
        assert_eq!(device_id.as_deref(), Some("mic-1"));
        fake.send(Event::Error {
            id: Some(id),
            code: ErrorCode::Busy,
            message: "already recording".to_owned(),
        })
        .await;
    };

    let (started, ()) =
        within(async { tokio::join!(client.start(Some("mic-1".to_owned())), script) }).await;

    assert_eq!(
        within(events.recv()).await,
        Some(SidecarEvent::Error {
            id: Some(started.unwrap()),
            error: VoiceError::Busy("already recording".to_owned()),
        })
    );
}

#[tokio::test]
async fn cancel_and_shutdown_send_their_commands_with_fresh_ids() {
    let (client, _events, mut fake) = connect();

    let cancel = client.cancel().await.unwrap();
    let shutdown = client.shutdown().await.unwrap();

    assert_ne!(cancel, shutdown);
    assert_eq!(fake.command().await, Command::Cancel { id: cancel });
    assert_eq!(fake.command().await, Command::Shutdown { id: shutdown });
}

#[test]
fn the_creation_flags_are_below_normal_priority_and_no_window() {
    assert_eq!(SIDECAR_CREATION_FLAGS, 0x0000_4000 | 0x0800_0000);
}

#[tokio::test]
async fn a_missing_executable_is_an_internal_error() {
    let dir = tempfile::tempdir().unwrap();

    let result = spawn_sidecar(&dir.path().join("no-such-sidecar.exe"), 2);

    assert!(
        matches!(result, Err(VoiceError::Internal(_))),
        "spawning a missing exe must fail with internal"
    );
}

fn chunk(id: u64, seq: u32, samples: &[i16]) -> Event {
    Event::AudioChunk {
        id,
        seq,
        pcm: encode_pcm16(samples),
    }
}

/// Plays a version 2 sidecar's reply, then waits until the client has taken it in.
async fn answer_below_version_three(fake: &mut Fake, events: &mut UnboundedReceiver<SidecarEvent>) {
    fake.send_raw(r#"{"v":2,"type":"level","rms":0.1}"#).await;
    fake.send(Event::Ready { id: 77, load_ms: 1 }).await;
    within(events.recv()).await;
}

#[tokio::test]
async fn an_audio_start_names_its_capture_and_a_local_start_does_not() {
    let (client, _events, mut fake) = connect();

    let audio = client
        .start_with(Some("mic".to_owned()), CaptureMode::Audio)
        .await
        .unwrap();
    let local = client.start(None).await.unwrap();

    assert_eq!(
        fake.command().await,
        Command::Start {
            id: audio,
            device_id: Some("mic".to_owned()),
            capture: CaptureMode::Audio
        }
    );
    let line = fake.commands.next_line().await.unwrap().unwrap();
    assert!(!line.contains("capture"), "{line}");
    assert_eq!(
        decode_line::<Command>(&line).unwrap(),
        Command::Start {
            id: local,
            device_id: None,
            capture: CaptureMode::Transcribe
        }
    );
}

#[tokio::test]
async fn stop_clip_collects_chunks_in_order_until_the_end() {
    let (client, _events, mut fake) = connect();
    let script = async {
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        fake.send(chunk(id, 0, &[1, 2])).await;
        fake.send(chunk(id, 1, &[-3])).await;
        fake.send(Event::AudioEnd { id, seconds: 1.5 }).await;
    };

    let (clip, ()) = within(async { tokio::join!(client.stop_clip(Duration::ZERO), script) }).await;

    let clip = clip.unwrap();
    assert_eq!(clip.pcm, [1, 0, 2, 0, 0xfd, 0xff]);
    assert_eq!(clip.seconds, 1.5);
}

#[tokio::test]
async fn a_chunk_and_an_end_with_no_pending_clip_reach_the_consumer_in_order() {
    let (_client, mut events, mut fake) = connect();
    fake.send(chunk(77, 0, &[1, 2])).await;
    fake.send(Event::AudioEnd {
        id: 77,
        seconds: 1.0,
    })
    .await;

    assert_eq!(
        within(events.recv()).await,
        Some(SidecarEvent::AudioChunk {
            id: 77,
            seq: 0,
            pcm: encode_pcm16(&[1, 2])
        })
    );
    assert_eq!(
        within(events.recv()).await,
        Some(SidecarEvent::AudioEnd { id: 77 })
    );
}

#[tokio::test]
async fn the_chunks_and_end_a_pending_clip_owns_are_not_forwarded_to_the_consumer() {
    let (client, mut events, mut fake) = connect();
    let script = async {
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        fake.send(chunk(id, 0, &[1, 2])).await;
        fake.send(chunk(id, 1, &[3])).await;
        fake.send(Event::AudioEnd { id, seconds: 1.0 }).await;
        // Events reach the consumer in wire order, so a forwarded chunk would precede this one.
        fake.send(Event::Ready { id: 9, load_ms: 1 }).await;
    };

    let (clip, ()) = within(async { tokio::join!(client.stop_clip(Duration::ZERO), script) }).await;

    assert_eq!(clip.unwrap().pcm, [1, 0, 2, 0, 3, 0]);
    assert_eq!(
        within(events.recv()).await,
        Some(SidecarEvent::Ready { id: 9, load_ms: 1 })
    );
}

#[tokio::test(start_paused = true)]
async fn a_clip_that_never_ends_fails_after_the_timeout_and_leaves_no_waiter() {
    let (client, _events, mut fake) = connect();
    let script = async {
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        fake.send(chunk(id, 0, &[1, 2])).await;
    };

    let (clip, ()) = tokio::join!(client.stop_clip(Duration::ZERO), script);

    assert!(matches!(clip, Err(VoiceError::Internal(_))), "{clip:?}");
    assert!(lock(&client.shared).clips.is_empty());
}

#[tokio::test]
async fn a_chunk_out_of_order_fails_the_clip() {
    let (client, _events, mut fake) = connect();
    let script = async {
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        fake.send(chunk(id, 1, &[1])).await;
    };

    let (clip, ()) = within(async { tokio::join!(client.stop_clip(Duration::ZERO), script) }).await;

    assert!(matches!(clip, Err(VoiceError::Internal(_))), "{clip:?}");
}

#[tokio::test]
async fn a_clip_over_the_byte_cap_fails_instead_of_growing() {
    let (client, _events, mut fake) = connect();
    let full = vec![0i16; AUDIO_CHUNK_BYTES / 2];
    let script = async {
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        for seq in 0..400 {
            fake.send(chunk(id, seq, &full)).await;
        }
        fake.send(Event::AudioEnd { id, seconds: 1.0 }).await;
    };

    let (clip, ()) = within(async { tokio::join!(client.stop_clip(Duration::ZERO), script) }).await;

    assert!(matches!(clip, Err(VoiceError::Internal(_))), "{clip:?}");
}

#[tokio::test]
async fn a_clip_longer_than_five_minutes_fails() {
    let (client, _events, mut fake) = connect();
    let script = async {
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        fake.send(chunk(id, 0, &[1])).await;
        fake.send(Event::AudioEnd { id, seconds: 300.5 }).await;
    };

    let (clip, ()) = within(async { tokio::join!(client.stop_clip(Duration::ZERO), script) }).await;

    assert!(matches!(clip, Err(VoiceError::Internal(_))), "{clip:?}");
}

#[tokio::test]
async fn an_error_for_the_stop_fails_the_clip_and_is_not_forwarded() {
    let (client, mut events, mut fake) = connect();
    let script = async {
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        fake.send(Event::Error {
            id: Some(id),
            code: ErrorCode::MicSilent,
            message: "nothing heard".to_owned(),
        })
        .await;
        fake.send(Event::Ready { id: 9, load_ms: 1 }).await;
    };

    let (clip, ()) = within(async { tokio::join!(client.stop_clip(Duration::ZERO), script) }).await;

    assert_eq!(clip, Err(VoiceError::MicSilent("nothing heard".to_owned())));
    assert_eq!(
        within(events.recv()).await,
        Some(SidecarEvent::Ready { id: 9, load_ms: 1 })
    );
}

#[tokio::test]
async fn a_sidecar_that_answers_below_version_three_refuses_cloud_audio() {
    let (client, mut events, mut fake) = connect();
    answer_below_version_three(&mut fake, &mut events).await;

    let capture = client.start_with(None, CaptureMode::Audio).await;
    let playback = client.play_audio("r", 0, 24_000, &[1], || true).await;

    assert_eq!(capture, Err(CloudAudioError::Outdated));
    assert_eq!(playback, Err(CloudAudioError::Outdated));
    assert_eq!(
        CloudAudioError::Outdated.gemini(),
        Some(GeminiError::SidecarOutdated)
    );
    assert!(
        client.start(None).await.is_ok(),
        "local capture still works"
    );
}

#[tokio::test]
async fn play_audio_chunks_a_sentence_under_one_reply_and_marks_the_last() {
    let (client, _events, mut fake) = connect();
    let per_chunk = AUDIO_CHUNK_BYTES / 2;
    let samples: Vec<i16> = (0..per_chunk * 2 + 5).map(|n| n as i16).collect();
    let script = async {
        let mut seen = Vec::new();
        for _ in 0..3 {
            let Command::PlayAudio {
                id,
                reply_id,
                index,
                sample_rate,
                seq,
                last,
                pcm,
            } = fake.command().await
            else {
                panic!("expected playAudio");
            };
            assert_eq!((reply_id.as_str(), index, sample_rate), ("r1", 4, 24_000));
            seen.push((id, seq, last, decode_pcm16(&pcm).unwrap()));
        }
        seen
    };

    let (first, seen) = within(async {
        tokio::join!(
            client.play_audio("r1", 4, 24_000, &samples, || true),
            script
        )
    })
    .await;

    assert_eq!(first.unwrap(), seen[0].0);
    assert_eq!(
        seen.iter()
            .map(|(_, seq, last, _)| (*seq, *last))
            .collect::<Vec<_>>(),
        [(0, false), (1, false), (2, true)]
    );
    let rejoined: Vec<i16> = seen.into_iter().flat_map(|(.., pcm)| pcm).collect();
    assert_eq!(rejoined, samples);
}

#[tokio::test]
async fn play_audio_stops_sending_when_the_caller_says_to_stop() {
    let (client, _events, mut fake) = connect();
    let samples = vec![7i16; AUDIO_CHUNK_BYTES / 2 * 3];

    let (sent, ()) = within(async {
        tokio::join!(
            client.play_audio("r", 0, 24_000, &samples, || false),
            async {
                assert!(matches!(
                    fake.command().await,
                    Command::PlayAudio {
                        seq: 0,
                        last: false,
                        ..
                    }
                ));
            }
        )
    })
    .await;

    assert!(sent.is_ok());
    let more = tokio::time::timeout(Duration::from_millis(100), fake.commands.next_line()).await;
    assert!(more.is_err(), "no chunk after the stop: {more:?}");
}

#[test]
fn the_stop_deadline_is_sixty_seconds_plus_the_recording_and_never_over_a_cap() {
    assert_eq!(stop_deadline(Duration::ZERO), Duration::from_secs(60));
    assert_eq!(
        stop_deadline(Duration::from_secs(90)),
        Duration::from_secs(150)
    );
    assert_eq!(
        stop_deadline(Duration::from_secs(300)),
        Duration::from_secs(180)
    );
}

#[tokio::test(start_paused = true)]
async fn a_slow_sidecar_that_answers_inside_the_deadline_still_transcribes() {
    let (client, _events, mut fake) = connect();
    let script = async {
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        tokio::time::sleep(Duration::from_secs(50)).await;
        fake.send(transcript(id, "late but fine")).await;
    };

    let (stopped, ()) = tokio::join!(client.stop(Duration::ZERO), script);

    assert_eq!(stopped.unwrap().text, "late but fine");
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_that_never_answers_stop_fails_at_the_deadline_and_is_told_to_cancel() {
    let (client, _events, mut fake) = connect();
    let began = tokio::time::Instant::now();
    let script = async {
        assert!(matches!(fake.command().await, Command::Stop { .. }));
        assert!(matches!(fake.command().await, Command::Cancel { .. }));
    };

    let (stopped, ()) = tokio::join!(client.stop(Duration::from_secs(30)), script);

    assert!(
        matches!(&stopped, Err(VoiceError::Internal(m)) if m == "transcription timed out"),
        "{stopped:?}"
    );
    assert_eq!(began.elapsed(), Duration::from_secs(90));
    assert!(lock(&client.shared).pending.is_empty());
}

#[tokio::test(start_paused = true)]
async fn a_transcript_arriving_after_the_timeout_is_discarded_and_leaves_the_next_stop_alone() {
    let (client, mut events, mut fake) = connect();
    let script = async {
        let Command::Stop { id: abandoned } = fake.command().await else {
            panic!("expected stop");
        };
        assert!(matches!(fake.command().await, Command::Cancel { .. }));
        fake.send(transcript(abandoned, "from the dead recording"))
            .await;
        fake.send(Event::Ready { id: 9, load_ms: 1 }).await;
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        fake.send(transcript(id, "the new recording")).await;
    };
    let client = &client;
    let sequence = async move {
        let first = client.stop(Duration::ZERO).await;
        // Events arrive in wire order, so `Ready` shows the late transcript was not forwarded.
        let next = events.recv().await;
        let second = client.stop(Duration::ZERO).await;
        (first, next, second)
    };

    let ((first, next, second), ()) = tokio::join!(sequence, script);

    assert!(matches!(first, Err(VoiceError::Internal(_))), "{first:?}");
    assert_eq!(next, Some(SidecarEvent::Ready { id: 9, load_ms: 1 }));
    assert_eq!(second.unwrap().text, "the new recording");
}

#[tokio::test(start_paused = true)]
async fn a_slow_clip_is_not_cut_off_at_the_old_thirty_second_limit() {
    let (client, _events, mut fake) = connect();
    let script = async {
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        tokio::time::sleep(Duration::from_secs(50)).await;
        fake.send(chunk(id, 0, &[1])).await;
        fake.send(Event::AudioEnd { id, seconds: 1.0 }).await;
    };

    let (clip, ()) = tokio::join!(client.stop_clip(Duration::ZERO), script);

    assert_eq!(clip.unwrap().pcm, [1, 0]);
}

#[tokio::test(start_paused = true)]
async fn a_clip_that_times_out_drops_its_late_chunks_instead_of_forwarding_them_as_live_audio() {
    let (client, mut events, mut fake) = connect();
    let script = async {
        let Command::Stop { id } = fake.command().await else {
            panic!("expected stop");
        };
        assert!(matches!(fake.command().await, Command::Cancel { .. }));
        fake.send(chunk(id, 0, &[1])).await;
        fake.send(Event::AudioEnd { id, seconds: 1.0 }).await;
        fake.send(Event::Ready { id: 9, load_ms: 1 }).await;
    };

    let (clip, ()) = tokio::join!(client.stop_clip(Duration::ZERO), script);

    assert!(matches!(clip, Err(VoiceError::Internal(_))), "{clip:?}");
    assert_eq!(
        events.recv().await,
        Some(SidecarEvent::Ready { id: 9, load_ms: 1 })
    );
}

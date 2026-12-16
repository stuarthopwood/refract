use std::future::Future;
use std::time::Duration;

use refract_voice::protocol::ErrorCode;
use tokio::io::{duplex, DuplexStream, Lines};
use tokio::sync::mpsc::UnboundedReceiver;

use super::*;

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
            client.stop(),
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

    let (loaded, stopped, ()) =
        within(async { tokio::join!(client.load(Path::new("m"), 2), client.stop(), script) }).await;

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

    let (stopped, ()) = within(async { tokio::join!(client.stop(), script) }).await;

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
        let Command::Start { id, device_id } = fake.command().await else {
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

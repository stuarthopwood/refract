use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use refract_voice::protocol::{decode_line, encode_line_at, encode_pcm16, Command, Event};
use tokio::io::{duplex, AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream};
use tokio::sync::Notify;

use super::*;
use crate::voice::error::VoiceError;
use crate::voice::events::EventSink;
use crate::voice::manager::VoiceManager;
use crate::voice::sidecar::CloudAudioError;
use crate::voice::spawn::Launched;

/// A sidecar that answers `load` at `ready_version` and `stop` with a one-and-a-half-second clip.
struct FakeSpawner {
    ready_version: u32,
}

impl Spawner for Arc<FakeSpawner> {
    type Writer = DuplexStream;

    fn spawn(&self) -> Result<Launched<DuplexStream>, VoiceError> {
        let (client_writes, fake_reads) = duplex(4096);
        let (fake_writes, client_reads) = duplex(4096);
        let (client, events) = SidecarClient::new(client_reads, client_writes);
        tokio::spawn(run_fake(fake_reads, fake_writes, self.ready_version));
        Ok(Launched {
            client,
            events,
            guard: Box::new(()),
        })
    }
}

async fn run_fake(reads: DuplexStream, mut out: DuplexStream, ready_version: u32) {
    let mut commands = BufReader::new(reads).lines();
    while let Ok(Some(line)) = commands.next_line().await {
        let lines = match decode_line::<Command>(&line).unwrap() {
            Command::Load { id, .. } => vec![encode_line_at(
                &Event::Ready { id, load_ms: 5 },
                ready_version,
            )],
            Command::Stop { id } => vec![
                encode_line_at(
                    &Event::AudioChunk {
                        id,
                        seq: 0,
                        pcm: encode_pcm16(&[1, 2, 3, 4]),
                    },
                    3,
                ),
                encode_line_at(&Event::AudioEnd { id, seconds: 1.5 }, 3),
            ],
            _ => Vec::new(),
        };
        for line in lines {
            out.write_all(line.unwrap().as_bytes()).await.unwrap();
        }
    }
}

#[derive(Default)]
struct Recorder(Mutex<Vec<VoiceEvent>>);

impl EventSink for Arc<Recorder> {
    fn emit(&self, event: VoiceEvent) {
        self.0.lock().unwrap().push(event);
    }
}

struct Harness {
    manager: Arc<VoiceManager<Arc<FakeSpawner>>>,
    events: Arc<Recorder>,
}

fn harness(ready_version: u32) -> Harness {
    let events = Arc::new(Recorder::default());
    let manager = VoiceManager::new(
        Arc::new(FakeSpawner { ready_version }),
        Arc::new(Arc::clone(&events)),
        PathBuf::from("model"),
    );
    Harness {
        manager: Arc::new(manager),
        events,
    }
}

impl Harness {
    /// Everything that ends a recording; each recording must produce exactly one.
    fn terminals(&self) -> Vec<VoiceEvent> {
        self.events
            .0
            .lock()
            .unwrap()
            .iter()
            .filter(|event| !matches!(event, VoiceEvent::State(_)))
            .cloned()
            .collect()
    }

    fn all(&self) -> Vec<VoiceEvent> {
        self.events.0.lock().unwrap().clone()
    }

    /// Records for a second, so the minimum hold has passed.
    async fn record(&self, transcribe: CloudTranscribe) -> Result<(), CloudAudioError> {
        let started = self
            .manager
            .start_recording_cloud("a".to_owned(), transcribe)
            .await;
        settle().await;
        tokio::time::advance(Duration::from_secs(1)).await;
        started
    }
}

/// Lets the fake sidecar and manager tasks run to quiescence without moving the clock.
async fn settle() {
    for _ in 0..50 {
        tokio::task::yield_now().await;
    }
}

fn answering(text: &'static str) -> CloudTranscribe {
    Arc::new(move |_clip| Box::pin(async move { Ok(text.to_owned()) }))
}

fn failing(error: GeminiError) -> CloudTranscribe {
    Arc::new(move |_clip| {
        let error = error.clone();
        Box::pin(async move { Err(error) })
    })
}

#[test]
fn a_transcript_event_has_the_shape_of_the_local_one() {
    assert_eq!(
        transcript_event("s".to_owned(), "hi".to_owned(), 1.5, 7),
        VoiceEvent::Transcript {
            session_id: "s".to_owned(),
            text: "hi".to_owned(),
            audio_ms: 1500,
            infer_ms: 7,
        }
    );
}

#[tokio::test(start_paused = true)]
async fn a_recorded_clip_is_transcribed_and_reported_like_a_local_dictation() {
    let h = harness(3);
    let seen = Arc::new(Mutex::new(None));
    let sink = Arc::clone(&seen);
    let transcribe: CloudTranscribe = Arc::new(move |clip| {
        *sink.lock().unwrap() = Some(clip.clone());
        Box::pin(async { Ok("hello gemini".to_owned()) })
    });

    h.record(transcribe).await.unwrap();
    h.manager.stop_recording().await;
    settle().await;

    let clip = seen.lock().unwrap().take().expect("the closure got the clip");
    assert_eq!(clip.pcm, vec![1, 0, 2, 0, 3, 0, 4, 0]);
    assert!(matches!(
        h.terminals().as_slice(),
        [VoiceEvent::Transcript { session_id, text, audio_ms: 1500, .. }]
            if session_id == "a" && text == "hello gemini"
    ));
    assert_eq!(h.all().last(), Some(&VoiceEvent::State(None)));
    assert!(h.manager.recording().is_none());
}

#[tokio::test(start_paused = true)]
async fn a_cancel_while_gemini_is_transcribing_emits_nothing_more() {
    let h = harness(3);
    let gate = Arc::new(Notify::new());
    let waiting = Arc::clone(&gate);
    let transcribe: CloudTranscribe = Arc::new(move |_clip| {
        let gate = Arc::clone(&waiting);
        Box::pin(async move {
            gate.notified().await;
            Ok("too late".to_owned())
        })
    });
    h.record(transcribe).await.unwrap();
    let stopping = tokio::spawn({
        let manager = Arc::clone(&h.manager);
        async move { manager.stop_recording().await }
    });
    settle().await;

    h.manager.cancel_recording().await;
    gate.notify_one();
    stopping.await.unwrap();
    settle().await;

    assert!(matches!(
        h.terminals().as_slice(),
        [VoiceEvent::Outcome {
            kind: Outcome::Cancelled,
            ..
        }]
    ));
}

#[tokio::test(start_paused = true)]
async fn a_gemini_failure_reports_its_code_and_no_transcript() {
    let h = harness(3);
    h.record(failing(GeminiError::InvalidKey)).await.unwrap();
    h.manager.stop_recording().await;
    settle().await;

    assert_eq!(
        h.terminals(),
        vec![error_event("a".to_owned(), &GeminiError::InvalidKey)]
    );
    let terminals = h.terminals();
    let VoiceEvent::GeminiError { code, message, .. } = &terminals[0] else {
        panic!("expected a gemini error");
    };
    assert_eq!(*code, "gemini_invalid_key");
    assert_eq!(message, "Google rejected the Gemini API key.");
    assert!(h.manager.recording().is_none());
}

#[tokio::test(start_paused = true)]
async fn a_blank_transcript_is_an_empty_outcome_not_a_transcript() {
    let h = harness(3);
    h.record(answering("  \n")).await.unwrap();
    h.manager.stop_recording().await;
    settle().await;

    assert!(matches!(
        h.terminals().as_slice(),
        [VoiceEvent::Outcome {
            kind: Outcome::Empty,
            ..
        }]
    ));
}

#[tokio::test(start_paused = true)]
async fn an_outdated_sidecar_refuses_the_cloud_start_with_the_outdated_code() {
    let h = harness(2);
    let error = h.record(answering("unused")).await.unwrap_err();

    assert_eq!(error, CloudAudioError::Outdated);
    assert_eq!(
        error.gemini().map(|e| e.code()),
        Some("gemini_sidecar_outdated")
    );
    assert!(h.terminals().is_empty());
    assert!(h.manager.recording().is_none());
}

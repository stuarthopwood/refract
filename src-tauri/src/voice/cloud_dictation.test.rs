use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use refract_voice::protocol::{
    decode_line, encode_line_at, encode_pcm16, Command, ErrorCode, Event,
};
use tokio::io::{duplex, AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream};
use tokio::sync::Notify;

use super::*;
use crate::usage::voice_recorder::{RowId, VoiceCounts, VoiceMode, VoiceProvider};
use crate::voice::cloud_usage::CloudUsage;
use crate::voice::error::VoiceError;
use crate::voice::events::EventSink;
use crate::voice::gemini::errors::FailureDetail;
use crate::voice::gemini::GeminiError;
use crate::voice::manager::VoiceManager;
use crate::voice::sidecar::CloudAudioError;
use crate::voice::spawn::Launched;
use crate::voice::test_support::{counting_usage, usage_metadata, FakeCloudUsage, UsageCall};

/// How a fake sidecar misbehaves; a healthy one has no fault.
#[derive(Clone)]
enum Fault {
    /// Never answers `devices`, like a sidecar that predates the version probe.
    SilentDevices,
    /// Answers `stop` with an error instead of the clip.
    RefusesStop,
    /// Delivers the clip, then exits once the signal fires.
    ExitsOnSignal(Arc<Notify>),
}

/// A sidecar that answers `load` at `ready_version` and `stop` with a one-and-a-half-second clip.
struct FakeSpawner {
    ready_version: u32,
    fault: Option<Fault>,
    log: Arc<Mutex<Vec<String>>>,
}

impl Spawner for Arc<FakeSpawner> {
    type Writer = DuplexStream;

    fn spawn(&self) -> Result<Launched<DuplexStream>, VoiceError> {
        let (client_writes, fake_reads) = duplex(4096);
        let (fake_writes, client_reads) = duplex(4096);
        let (client, events) = SidecarClient::new(client_reads, client_writes);
        tokio::spawn(run_fake(
            fake_reads,
            fake_writes,
            self.ready_version,
            self.fault.clone(),
            Arc::clone(&self.log),
        ));
        Ok(Launched {
            client,
            events,
            guard: Box::new(()),
        })
    }
}

async fn run_fake(
    reads: DuplexStream,
    mut out: DuplexStream,
    ready_version: u32,
    fault: Option<Fault>,
    log: Arc<Mutex<Vec<String>>>,
) {
    let mut commands = BufReader::new(reads).lines();
    while let Ok(Some(line)) = commands.next_line().await {
        let command = decode_line::<Command>(&line).unwrap();
        let name = match &command {
            Command::Load { .. } => "load",
            Command::Start { .. } => "start",
            Command::Stop { .. } => "stop",
            Command::Devices { .. } => "devices",
            _ => "other",
        };
        log.lock().unwrap().push(name.to_owned());
        let stopped = matches!(command, Command::Stop { .. });
        let lines = match command {
            Command::Load { id, .. } => vec![encode_line_at(
                &Event::Ready { id, load_ms: 5 },
                ready_version,
            )],
            Command::Stop { id } if matches!(fault, Some(Fault::RefusesStop)) => {
                vec![encode_line_at(
                    &Event::Error {
                        id: Some(id),
                        code: ErrorCode::Internal,
                        message: "the microphone stopped".to_owned(),
                    },
                    3,
                )]
            }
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
            Command::Devices { .. } if matches!(fault, Some(Fault::SilentDevices)) => Vec::new(),
            Command::Devices { id } => vec![encode_line_at(
                &Event::Devices {
                    id,
                    list: Vec::new(),
                },
                ready_version,
            )],
            _ => Vec::new(),
        };
        for line in lines {
            out.write_all(line.unwrap().as_bytes()).await.unwrap();
        }
        if let (true, Some(Fault::ExitsOnSignal(signal))) = (stopped, &fault) {
            signal.notified().await;
            return;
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
    spawner: Arc<FakeSpawner>,
    events: Arc<Recorder>,
}

fn harness(ready_version: u32) -> Harness {
    build(ready_version, None, None)
}

/// A harness whose manager counts its Gemini use on the returned fake.
fn counted_harness(ready_version: u32) -> (Harness, Arc<FakeCloudUsage>) {
    let (fake, sink) = counting_usage();
    (build(ready_version, None, Some(sink)), fake)
}

/// A counted harness whose version 3 sidecar misbehaves as `fault` says.
fn faulty_harness(fault: Fault) -> (Harness, Arc<FakeCloudUsage>) {
    let (fake, sink) = counting_usage();
    (build(3, Some(fault), Some(sink)), fake)
}

fn build(ready_version: u32, fault: Option<Fault>, usage: Option<Arc<dyn CloudUsage>>) -> Harness {
    let events = Arc::new(Recorder::default());
    let spawner = Arc::new(FakeSpawner {
        ready_version,
        fault,
        log: Arc::default(),
    });
    let mut manager = VoiceManager::new(
        Arc::clone(&spawner),
        Arc::new(Arc::clone(&events)),
        PathBuf::from("model"),
    );
    if let Some(usage) = usage {
        manager = manager.with_cloud_usage(usage);
    }
    Harness {
        manager: Arc::new(manager),
        spawner,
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

    /// The command names the fake sidecar has read, in order.
    fn commands(&self) -> Vec<String> {
        self.spawner.log.lock().unwrap().clone()
    }

    /// Records for a second, so the minimum hold has passed.
    async fn record(&self, transcribe: CloudTranscribe) -> Result<(), CloudAudioError> {
        let started = self
            .manager
            .start_recording_cloud("a".to_owned(), transcribe, "gemini-test".to_owned())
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

fn transcript(text: &str) -> Transcript {
    Transcript {
        text: text.to_owned(),
        model: "m".to_owned(),
        audio_seconds: 1.5,
        usage_metadata: None,
    }
}

fn answering(text: &'static str) -> CloudTranscribe {
    Arc::new(move |_clip| Box::pin(async move { Ok(transcript(text)) }))
}

fn failing(error: GeminiError) -> CloudTranscribe {
    failing_call(FailedCall::unsent(error, "m"))
}

fn failing_call(failed: FailedCall) -> CloudTranscribe {
    Arc::new(move |_clip| {
        let failed = failed.clone();
        Box::pin(async move { Err(failed) })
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
        Box::pin(async { Ok(transcript("hello gemini")) })
    });

    h.record(transcribe).await.unwrap();
    h.manager.stop_recording().await;
    settle().await;

    let clip = seen
        .lock()
        .unwrap()
        .take()
        .expect("the closure got the clip");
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
            Ok(transcript("too late"))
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
async fn each_gemini_error_class_emits_one_dictation_error_and_drops_the_buffer() {
    let cases = [
        (GeminiError::MissingKey, "gemini_missing_key"),
        (GeminiError::InvalidKey, "gemini_invalid_key"),
        (GeminiError::Offline, "gemini_offline"),
        (
            GeminiError::RateLimited {
                reason: "quota".to_owned(),
            },
            "gemini_rate_limited",
        ),
    ];
    for (error, expected_code) in cases {
        let h = harness(3);
        h.record(failing(error.clone())).await.unwrap();
        h.manager.stop_recording().await;
        settle().await;

        let terminals = h.terminals();
        assert_eq!(
            terminals,
            vec![error_event(
                "a".to_owned(),
                &FailedCall::unsent(error.clone(), "m")
            )],
            "{expected_code}"
        );
        let [VoiceEvent::GeminiError { code, message, .. }] = terminals.as_slice() else {
            panic!("expected exactly one gemini error for {expected_code}");
        };
        assert_eq!(*code, expected_code);
        assert!(message.starts_with(&error.to_string()), "{message}");
        assert_eq!(h.all().last(), Some(&VoiceEvent::State(None)));
        assert!(
            h.manager.recording().is_none(),
            "{expected_code}: buffer dropped"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_dictation_failure_names_the_model_the_status_and_googles_reason() {
    let h = harness(3);
    let failed = FailedCall::unsent(GeminiError::Other { status: 503 }, "gemini-9-transcribe")
        .with_detail(FailureDetail {
            status: Some(503),
            reason: Some("The model is overloaded".to_owned()),
        });
    h.record(failing_call(failed)).await.unwrap();
    h.manager.stop_recording().await;
    settle().await;

    let terminals = h.terminals();
    let [VoiceEvent::GeminiError { code, message, .. }] = terminals.as_slice() else {
        panic!("expected exactly one gemini error");
    };
    assert_eq!(*code, "gemini_error");
    assert_eq!(
        message,
        "Gemini returned an error (status 503). Model gemini-9-transcribe, status 503. Google said: The model is overloaded."
    );
}

#[tokio::test(start_paused = true)]
async fn a_cancel_while_gemini_is_transcribing_aborts_the_in_flight_call() {
    struct Dropped(Arc<Mutex<bool>>);
    impl Drop for Dropped {
        fn drop(&mut self) {
            *self.0.lock().unwrap() = true;
        }
    }
    let h = harness(3);
    let dropped = Arc::new(Mutex::new(false));
    let flag = Arc::clone(&dropped);
    let transcribe: CloudTranscribe = Arc::new(move |_clip| {
        let guard = Dropped(Arc::clone(&flag));
        Box::pin(async move {
            let _guard = guard;
            std::future::pending::<()>().await;
            Ok(transcript("never"))
        })
    });
    h.record(transcribe).await.unwrap();
    let stopping = tokio::spawn({
        let manager = Arc::clone(&h.manager);
        async move { manager.stop_recording().await }
    });
    settle().await;
    assert!(!*dropped.lock().unwrap(), "the call is in flight");

    let ended = tokio::time::timeout(Duration::from_secs(5), async {
        h.manager.cancel_recording().await;
        stopping.await.unwrap();
    })
    .await;
    assert!(
        ended.is_ok(),
        "cancel ended the stop that was waiting on Gemini"
    );
    settle().await;

    assert!(*dropped.lock().unwrap(), "cancel dropped the pending call");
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
    let (h, usage) = counted_harness(2);
    let error = h.record(answering("unused")).await.unwrap_err();

    assert_eq!(error, CloudAudioError::Outdated);
    assert_eq!(
        error.gemini().map(|e| e.code()),
        Some("gemini_sidecar_outdated")
    );
    assert!(h.terminals().is_empty());
    assert!(h.manager.recording().is_none());
    assert!(usage.calls().is_empty(), "no Gemini call, so no row");
}

#[tokio::test(start_paused = true)]
async fn a_cloud_start_never_loads_the_local_model() {
    let h = harness(3);
    h.record(answering("hi")).await.unwrap();
    h.manager.stop_recording().await;
    settle().await;

    let commands = h.commands();
    assert!(!commands.iter().any(|c| c == "load"), "{commands:?}");
    assert!(commands.iter().any(|c| c == "start"), "{commands:?}");
    assert_eq!(h.terminals().len(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_gemini_recording_stops_itself_at_300_s_and_uploads_the_clip() {
    let (h, usage) = counted_harness(3);
    let uploaded = Arc::new(Mutex::new(0usize));
    let count = Arc::clone(&uploaded);
    let transcribe: CloudTranscribe = Arc::new(move |_clip| {
        *count.lock().unwrap() += 1;
        Box::pin(async { Ok(transcript("long note")) })
    });
    h.manager
        .start_recording_cloud("a".to_owned(), transcribe, "gemini-test".to_owned())
        .await
        .unwrap();
    settle().await;

    tokio::time::advance(Duration::from_secs(299)).await;
    settle().await;
    assert!(
        h.manager.recording().is_some(),
        "still recording past the local 120 s cap"
    );
    assert_eq!(*uploaded.lock().unwrap(), 0);

    tokio::time::advance(Duration::from_secs(2)).await;
    settle().await;

    assert_eq!(*uploaded.lock().unwrap(), 1);
    assert!(matches!(
        h.terminals().as_slice(),
        [VoiceEvent::Transcript { text, .. }] if text == "long note"
    ));
    assert!(h.manager.recording().is_none());
    assert_eq!(
        usage.calls(),
        [
            opened(),
            heard(),
            closed(1.5, VoiceCounts::default(), EndReason::Limit)
        ]
    );
}

fn opened() -> UsageCall {
    UsageCall::Start {
        row: RowId::for_test(1),
        mode: VoiceMode::Dictation,
        provider: VoiceProvider::Gemini,
        model: "gemini-test".to_owned(),
    }
}

fn closed(audio_seconds: f64, counts: VoiceCounts, reason: EndReason) -> UsageCall {
    UsageCall::Finish {
        row: RowId::for_test(1),
        audio_seconds,
        counts,
        reason,
    }
}

/// The clip's own length, kept on the row before the transcription call completes.
fn heard() -> UsageCall {
    UsageCall::Update {
        row: RowId::for_test(1),
        audio_seconds: 1.5,
        counts: VoiceCounts::default(),
    }
}

#[tokio::test(start_paused = true)]
async fn a_gemini_dictation_counts_one_row_and_closes_it_with_the_transcripts_usage() {
    let (h, usage) = counted_harness(3);
    let counts = VoiceCounts {
        input_audio: 40,
        output_audio: 0,
        input_text: 7,
        output_text: 15,
    };
    let transcribe: CloudTranscribe = Arc::new(move |_clip| {
        Box::pin(async move {
            Ok(Transcript {
                audio_seconds: 2.25,
                usage_metadata: Some(usage_metadata(counts)),
                ..transcript("hello")
            })
        })
    });

    h.record(transcribe).await.unwrap();
    h.manager.stop_recording().await;
    settle().await;

    assert_eq!(
        usage.calls(),
        [opened(), heard(), closed(2.25, counts, EndReason::Normal)]
    );
}

#[tokio::test(start_paused = true)]
async fn a_gemini_error_closes_the_row_as_an_error_with_what_the_call_spent() {
    let (h, usage) = counted_harness(3);
    let counts = VoiceCounts {
        input_audio: 12,
        input_text: 3,
        ..VoiceCounts::default()
    };
    let failed = FailedCall {
        error: GeminiError::Offline,
        model: "m".to_owned(),
        audio_seconds: 2.0,
        usage_metadata: Some(usage_metadata(counts)),
        detail: FailureDetail::default(),
    };
    let transcribe: CloudTranscribe = Arc::new(move |_clip| {
        let failed = failed.clone();
        Box::pin(async move { Err(failed) })
    });

    h.record(transcribe).await.unwrap();
    h.manager.stop_recording().await;
    settle().await;

    assert_eq!(
        usage.calls(),
        [opened(), heard(), closed(2.0, counts, EndReason::Error)]
    );
}

#[tokio::test(start_paused = true)]
async fn a_cancel_while_listening_records_no_usage() {
    let (h, usage) = counted_harness(3);

    h.record(answering("unused")).await.unwrap();
    h.manager.cancel_recording().await;
    settle().await;

    assert!(usage.calls().is_empty());
}

fn hanging() -> CloudTranscribe {
    Arc::new(|_clip| Box::pin(std::future::pending::<Result<Transcript, FailedCall>>()))
}

impl Harness {
    /// Ends the recording on a task of its own, so the test can act while Gemini is pending.
    fn stop_in_background(&self) -> tokio::task::JoinHandle<()> {
        let manager = Arc::clone(&self.manager);
        tokio::spawn(async move { manager.stop_recording().await })
    }
}

#[tokio::test(start_paused = true)]
async fn a_cancel_while_gemini_is_pending_closes_the_row_once_as_normal_with_the_clip_seconds() {
    let (h, usage) = counted_harness(3);
    h.record(hanging()).await.unwrap();
    let stopping = h.stop_in_background();
    settle().await;

    h.manager.cancel_recording().await;
    stopping.await.unwrap();
    settle().await;

    assert_eq!(
        usage.calls(),
        [
            opened(),
            heard(),
            closed(1.5, VoiceCounts::default(), EndReason::Normal)
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_clip_the_sidecar_refuses_to_deliver_records_no_usage() {
    let (h, usage) = faulty_harness(Fault::RefusesStop);

    h.record(answering("unused")).await.unwrap();
    h.manager.stop_recording().await;
    settle().await;

    assert!(matches!(
        h.terminals().as_slice(),
        [VoiceEvent::Error { .. }]
    ));
    assert!(usage.calls().is_empty(), "nothing reached Gemini");
    assert!(h.manager.recording().is_none());
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_that_exits_while_gemini_is_pending_closes_the_row_as_an_error() {
    let signal = Arc::new(Notify::new());
    let (h, usage) = faulty_harness(Fault::ExitsOnSignal(Arc::clone(&signal)));
    h.record(hanging()).await.unwrap();
    let stopping = h.stop_in_background();
    settle().await;

    signal.notify_one();
    stopping.await.unwrap();
    settle().await;

    assert!(matches!(
        h.terminals().as_slice(),
        [VoiceEvent::Error { .. }]
    ));
    assert_eq!(
        usage.calls(),
        [
            opened(),
            heard(),
            closed(1.5, VoiceCounts::default(), EndReason::Error)
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_blank_transcript_closes_the_row_as_normal_with_its_usage() {
    let (h, usage) = counted_harness(3);
    let counts = VoiceCounts {
        input_audio: 40,
        input_text: 7,
        ..VoiceCounts::default()
    };
    let transcribe: CloudTranscribe = Arc::new(move |_clip| {
        Box::pin(async move {
            Ok(Transcript {
                usage_metadata: Some(usage_metadata(counts)),
                ..transcript("  \n")
            })
        })
    });

    h.record(transcribe).await.unwrap();
    h.manager.stop_recording().await;
    settle().await;

    assert!(matches!(
        h.terminals().as_slice(),
        [VoiceEvent::Outcome {
            kind: Outcome::Empty,
            ..
        }]
    ));
    assert_eq!(
        usage.calls(),
        [opened(), heard(), closed(1.5, counts, EndReason::Normal)]
    );
}

#[tokio::test(start_paused = true)]
async fn a_too_short_hold_records_no_usage() {
    let (h, usage) = counted_harness(3);

    h.manager
        .start_recording_cloud(
            "a".to_owned(),
            answering("unused"),
            "gemini-test".to_owned(),
        )
        .await
        .unwrap();
    settle().await;
    h.manager.stop_recording().await;
    settle().await;

    assert!(matches!(
        h.terminals().as_slice(),
        [VoiceEvent::Outcome {
            kind: Outcome::TooShort,
            ..
        }]
    ));
    assert!(!h.commands().iter().any(|c| c == "stop"));
    assert!(usage.calls().is_empty());
}

/// Starts a Gemini recording on a task of its own, so the test can act while the start is pending.
fn start_in_background(h: &Harness) -> tokio::task::JoinHandle<Result<(), CloudAudioError>> {
    let manager = Arc::clone(&h.manager);
    tokio::spawn(async move {
        manager
            .start_recording_cloud("a".to_owned(), answering("hi"), "gemini-test".to_owned())
            .await
    })
}

#[tokio::test(start_paused = true)]
async fn a_cancel_while_the_recording_is_starting_records_no_usage() {
    let (h, usage) = faulty_harness(Fault::SilentDevices);
    let starting = start_in_background(&h);
    settle().await;

    h.manager.cancel_recording().await;
    tokio::time::advance(Duration::from_secs(5)).await;
    settle().await;

    starting.await.unwrap().unwrap();
    assert!(matches!(
        h.terminals().as_slice(),
        [VoiceEvent::Outcome {
            kind: Outcome::Cancelled,
            ..
        }]
    ));
    assert!(h.manager.recording().is_none());
    assert!(usage.calls().is_empty());
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_that_never_answers_the_probe_is_assumed_current_after_5_s() {
    let h = build(3, Some(Fault::SilentDevices), None);
    let starting = start_in_background(&h);
    settle().await;

    tokio::time::advance(Duration::from_secs(4)).await;
    settle().await;
    assert!(!starting.is_finished(), "still waiting for the probe");
    assert_eq!(h.commands(), ["devices"]);

    tokio::time::advance(Duration::from_secs(1)).await;
    settle().await;

    starting.await.unwrap().unwrap();
    assert_eq!(h.commands(), ["devices", "start"]);
    assert!(h.manager.recording().is_some());
}

#[tokio::test(start_paused = true)]
async fn a_healthy_sidecar_is_probed_once_across_recordings() {
    let h = harness(3);

    for _ in 0..2 {
        h.record(answering("hi")).await.unwrap();
        h.manager.stop_recording().await;
        settle().await;
    }

    assert_eq!(h.commands(), ["devices", "start", "stop", "start", "stop"]);
    assert_eq!(h.terminals().len(), 2);
}

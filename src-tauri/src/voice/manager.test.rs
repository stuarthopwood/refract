use std::sync::atomic::{AtomicUsize, Ordering};

use refract_voice::protocol::{decode_line, encode_line, Command, Event};
use tokio::io::{duplex, AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream};
use tokio::sync::oneshot;

use super::super::idle::IDLE_SHUTDOWN;
use super::super::test_support::FakeUsage;
use super::*;

type Log = Arc<Mutex<Vec<(usize, Instant, String)>>>;

/// How the fake sidecar answers `stop`.
#[derive(Clone, Copy)]
enum StopMode {
    Answer,
    /// Answers after this long, as a sidecar under memory pressure does.
    Delay(Duration),
    Silent,
}

/// Plays the sidecar for each spawn: answers `load` and `stop` and logs every command it reads.
struct FakeSpawner {
    spawns: AtomicUsize,
    log: Log,
    text: Arc<Mutex<String>>,
    stop_mode: Arc<Mutex<StopMode>>,
    crashes: Mutex<Vec<oneshot::Sender<()>>>,
}

impl FakeSpawner {
    fn new() -> Self {
        Self {
            spawns: AtomicUsize::new(0),
            log: Log::default(),
            text: Arc::new(Mutex::new("hello world".to_owned())),
            stop_mode: Arc::new(Mutex::new(StopMode::Answer)),
            crashes: Mutex::new(Vec::new()),
        }
    }
}

impl Spawner for Arc<FakeSpawner> {
    type Writer = DuplexStream;

    fn spawn(&self) -> Result<Launched<DuplexStream>, VoiceError> {
        let index = self.spawns.fetch_add(1, Ordering::SeqCst);
        let (client_writes, fake_reads) = duplex(4096);
        let (fake_writes, client_reads) = duplex(4096);
        let (client, events) = SidecarClient::new(client_reads, client_writes);
        let (crash, crashed) = oneshot::channel();
        self.crashes.lock().unwrap().push(crash);
        tokio::spawn(run_fake(
            index,
            fake_reads,
            fake_writes,
            Arc::clone(&self.log),
            Arc::clone(&self.text),
            Arc::clone(&self.stop_mode),
            crashed,
        ));
        Ok(Launched {
            client,
            events,
            guard: Box::new(()),
        })
    }
}

async fn run_fake(
    index: usize,
    reads: DuplexStream,
    mut out: DuplexStream,
    log: Log,
    text: Arc<Mutex<String>>,
    stop_mode: Arc<Mutex<StopMode>>,
    mut crashed: oneshot::Receiver<()>,
) {
    let mut commands = BufReader::new(reads).lines();
    loop {
        let line = tokio::select! {
            _ = &mut crashed => return,
            line = commands.next_line() => line,
        };
        let Ok(Some(line)) = line else { return };
        let command: Command = decode_line(&line).unwrap();
        let name = match &command {
            Command::Load { .. } => "load",
            Command::Start { .. } => "start",
            Command::Stop { .. } => "stop",
            Command::Cancel { .. } => "cancel",
            Command::Shutdown { .. } => "shutdown",
            _ => "other",
        };
        log.lock()
            .unwrap()
            .push((index, Instant::now(), name.to_owned()));
        let mode = *stop_mode.lock().unwrap();
        let reply = match command {
            Command::Load { id, .. } => Some(Event::Ready { id, load_ms: 5 }),
            Command::Stop { .. } if matches!(mode, StopMode::Silent) => None,
            Command::Stop { id } => {
                if let StopMode::Delay(wait) = mode {
                    tokio::time::sleep(wait).await;
                }
                Some(Event::Transcript {
                    id,
                    text: text.lock().unwrap().clone(),
                    audio_ms: 900,
                    infer_ms: 100,
                })
            }
            _ => None,
        };
        if let Some(reply) = reply {
            let line = encode_line(&reply).unwrap();
            out.write_all(line.as_bytes()).await.unwrap();
        }
        if name == "shutdown" {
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
    manager: VoiceManager<Arc<FakeSpawner>>,
    spawner: Arc<FakeSpawner>,
    events: Arc<Recorder>,
    usage: Arc<FakeUsage>,
}

fn harness() -> Harness {
    let spawner = Arc::new(FakeSpawner::new());
    let events = Arc::new(Recorder::default());
    let usage = Arc::new(FakeUsage::default());
    let manager = VoiceManager::new(
        Arc::clone(&spawner),
        Arc::new(Arc::clone(&events)),
        PathBuf::from("model"),
    )
    .with_usage(Arc::new(Arc::clone(&usage)));
    Harness {
        manager,
        spawner,
        events,
        usage,
    }
}

impl Harness {
    async fn start(&self, session: &str) -> Result<(), VoiceError> {
        let result = self.manager.start_recording(session.to_owned(), true).await;
        settle().await;
        result
    }

    async fn stop(&self) {
        self.manager.stop_recording().await;
        settle().await;
    }

    fn commands(&self, name: &str) -> Vec<(usize, Instant)> {
        self.spawner
            .log
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, _, command)| command == name)
            .map(|(index, at, _)| (*index, *at))
            .collect()
    }

    fn spawns(&self) -> usize {
        self.spawner.spawns.load(Ordering::SeqCst)
    }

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
}

/// Lets the spawned fake sidecar and manager tasks run to quiescence without moving the clock.
async fn settle() {
    for _ in 0..50 {
        tokio::task::yield_now().await;
    }
}

async fn advance(by: Duration) {
    tokio::time::advance(by).await;
    settle().await;
}

#[tokio::test(start_paused = true)]
async fn idle_shutdown_is_sent_exactly_120_s_after_the_last_stop_and_not_earlier() {
    let h = harness();
    h.start("a").await.unwrap();
    advance(Duration::from_secs(1)).await;
    h.stop().await;
    let stopped = Instant::now();

    advance(IDLE_SHUTDOWN - Duration::from_millis(1)).await;
    assert!(h.commands("shutdown").is_empty());

    advance(Duration::from_millis(1)).await;
    let shutdowns = h.commands("shutdown");
    assert_eq!(shutdowns.len(), 1);
    assert_eq!(shutdowns[0].1 - stopped, IDLE_SHUTDOWN);
}

#[tokio::test(start_paused = true)]
async fn a_new_start_cancels_the_idle_timer_and_the_next_stop_rearms_it() {
    let h = harness();
    h.start("a").await.unwrap();
    advance(Duration::from_secs(1)).await;
    h.stop().await;

    advance(Duration::from_secs(100)).await;
    h.start("a").await.unwrap();
    advance(Duration::from_secs(110)).await;
    assert!(
        h.commands("shutdown").is_empty(),
        "the original deadline passed while recording"
    );
    h.stop().await;
    let stopped = Instant::now();

    advance(IDLE_SHUTDOWN).await;
    let shutdowns = h.commands("shutdown");
    assert_eq!(shutdowns.len(), 1);
    assert_eq!(shutdowns[0].1 - stopped, IDLE_SHUTDOWN);
}

#[tokio::test(start_paused = true)]
async fn a_start_119_s_after_a_stop_reuses_the_process() {
    let h = harness();
    h.start("a").await.unwrap();
    advance(Duration::from_secs(1)).await;
    h.stop().await;

    advance(Duration::from_secs(119)).await;
    h.start("b").await.unwrap();

    assert_eq!(h.spawns(), 1);
    assert_eq!(h.commands("load").len(), 1, "the model stays loaded");
    assert_eq!(h.commands("start").len(), 2);
}

#[tokio::test(start_paused = true)]
async fn a_start_after_shutdown_respawns_and_reloads() {
    let h = harness();
    h.start("a").await.unwrap();
    advance(Duration::from_secs(1)).await;
    h.stop().await;
    advance(IDLE_SHUTDOWN).await;
    assert_eq!(h.commands("shutdown").len(), 1);

    h.start("b").await.unwrap();

    assert_eq!(h.spawns(), 2);
    assert_eq!(h.commands("load").len(), 2);
    assert_eq!(h.manager.recording().unwrap().session_id, "b");
}

#[tokio::test(start_paused = true)]
async fn the_120_s_cap_stops_and_transcribes() {
    let h = harness();
    h.start("a").await.unwrap();
    let started = Instant::now();

    advance(MAX_RECORDING - Duration::from_millis(1)).await;
    assert!(h.commands("stop").is_empty());
    advance(Duration::from_millis(1)).await;

    let stops = h.commands("stop");
    assert_eq!(stops.len(), 1);
    assert_eq!(stops[0].1 - started, MAX_RECORDING);
    assert_eq!(
        h.terminals(),
        vec![VoiceEvent::Transcript {
            session_id: "a".to_owned(),
            text: "hello world".to_owned(),
            audio_ms: 900,
            infer_ms: 100,
        }]
    );
    assert_eq!(h.manager.recording(), None);
}

#[tokio::test(start_paused = true)]
async fn a_transcript_records_one_local_dictation_row_of_its_audio_length() {
    let h = harness();
    h.start("a").await.unwrap();
    advance(MAX_RECORDING).await;

    assert_eq!(h.usage.rows(), [(VoiceMode::Dictation, 900)]);
}

#[tokio::test(start_paused = true)]
async fn a_cancelled_recording_records_no_usage() {
    let h = harness();
    h.start("a").await.unwrap();
    h.manager.cancel_recording().await;
    settle().await;

    assert!(h.usage.rows().is_empty());
}

#[tokio::test(start_paused = true)]
async fn a_second_session_is_busy_and_leaves_the_first_recording_intact() {
    let h = harness();
    h.start("a").await.unwrap();

    let err = h.start("b").await.unwrap_err();

    assert!(matches!(err, VoiceError::Busy(_)));
    assert_eq!(h.manager.recording().unwrap().session_id, "a");
    assert_eq!(h.commands("start").len(), 1);
    assert!(h.commands("cancel").is_empty());
    advance(Duration::from_secs(1)).await;
    h.stop().await;
    assert_eq!(h.terminals().len(), 1);
    assert!(matches!(
        &h.terminals()[0],
        VoiceEvent::Transcript { session_id, .. } if session_id == "a"
    ));
}

#[tokio::test(start_paused = true)]
async fn a_200_ms_hold_is_too_short_and_the_sidecar_is_told_to_cancel() {
    let h = harness();
    h.start("a").await.unwrap();
    advance(Duration::from_millis(200)).await;

    h.stop().await;

    assert_eq!(
        h.terminals(),
        vec![VoiceEvent::Outcome {
            session_id: "a".to_owned(),
            kind: Outcome::TooShort,
        }]
    );
    assert_eq!(h.commands("cancel").len(), 1);
    assert!(h.commands("stop").is_empty());
    assert_eq!(h.manager.recording(), None);
}

#[tokio::test(start_paused = true)]
async fn an_unexpected_sidecar_exit_reports_one_internal_error_and_the_next_start_respawns() {
    let h = harness();
    h.start("a").await.unwrap();
    advance(Duration::from_secs(1)).await;

    h.spawner
        .crashes
        .lock()
        .unwrap()
        .remove(0)
        .send(())
        .unwrap();
    settle().await;

    let terminals = h.terminals();
    assert_eq!(terminals.len(), 1);
    assert!(matches!(
        &terminals[0],
        VoiceEvent::Error { session_id: Some(id), error: VoiceError::Internal(_) } if id == "a"
    ));
    assert_eq!(h.manager.recording(), None);

    h.start("b").await.unwrap();
    assert_eq!(h.spawns(), 2);
    assert_eq!(h.manager.recording().unwrap().session_id, "b");
}

#[tokio::test(start_paused = true)]
async fn disabled_voice_returns_voice_disabled_without_spawning() {
    let h = harness();

    let err = h
        .manager
        .start_recording("a".to_owned(), false)
        .await
        .unwrap_err();

    assert!(matches!(err, VoiceError::VoiceDisabled(_)));
    assert_eq!(h.spawns(), 0);
    assert!(h.terminals().is_empty());
}

#[tokio::test(start_paused = true)]
async fn an_empty_transcript_is_an_empty_outcome_not_a_transcript() {
    let h = harness();
    *h.spawner.text.lock().unwrap() = "   ".to_owned();
    h.start("a").await.unwrap();
    advance(Duration::from_secs(1)).await;

    h.stop().await;

    assert_eq!(
        h.terminals(),
        vec![VoiceEvent::Outcome {
            session_id: "a".to_owned(),
            kind: Outcome::Empty,
        }]
    );
}

#[tokio::test(start_paused = true)]
async fn cancel_reports_cancelled_once_and_never_asks_for_a_transcript() {
    let h = harness();
    h.start("a").await.unwrap();
    advance(Duration::from_secs(1)).await;

    h.manager.cancel_recording().await;
    settle().await;
    h.manager.cancel_recording().await;
    settle().await;

    assert_eq!(
        h.terminals(),
        vec![VoiceEvent::Outcome {
            session_id: "a".to_owned(),
            kind: Outcome::Cancelled,
        }]
    );
    assert_eq!(h.commands("cancel").len(), 1);
    assert!(h.commands("stop").is_empty());
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_that_never_answers_stop_ends_in_an_error_and_the_next_start_succeeds() {
    let h = harness();
    *h.spawner.stop_mode.lock().unwrap() = StopMode::Silent;
    h.start("a").await.unwrap();
    advance(Duration::from_secs(10)).await;
    let stopping = Instant::now();

    h.stop().await;

    assert_eq!(Instant::now() - stopping, Duration::from_secs(70));
    let terminals = h.terminals();
    assert_eq!(terminals.len(), 1);
    assert!(matches!(
        &terminals[0],
        VoiceEvent::Error { session_id: Some(id), error: VoiceError::Internal(m) }
            if id == "a" && m == "transcription timed out"
    ));
    assert_eq!(h.manager.recording(), None);
    assert_eq!(h.commands("cancel").len(), 1);

    *h.spawner.stop_mode.lock().unwrap() = StopMode::Answer;
    h.start("b").await.unwrap();
    assert_eq!(h.manager.recording().unwrap().session_id, "b");
    advance(Duration::from_secs(1)).await;
    h.stop().await;
    assert!(matches!(
        h.terminals().last(),
        Some(VoiceEvent::Transcript { session_id, .. }) if session_id == "b"
    ));
}

#[tokio::test(start_paused = true)]
async fn a_timed_out_stop_rearms_idle_shutdown() {
    let h = harness();
    *h.spawner.stop_mode.lock().unwrap() = StopMode::Silent;
    h.start("a").await.unwrap();
    advance(Duration::from_secs(1)).await;
    h.stop().await;
    let timed_out = Instant::now();

    advance(IDLE_SHUTDOWN).await;

    let shutdowns = h.commands("shutdown");
    assert_eq!(shutdowns.len(), 1);
    assert_eq!(shutdowns[0].1 - timed_out, IDLE_SHUTDOWN);
}

#[tokio::test(start_paused = true)]
async fn a_slow_sidecar_inside_the_deadline_still_delivers_the_transcript() {
    let h = harness();
    *h.spawner.stop_mode.lock().unwrap() = StopMode::Delay(Duration::from_secs(50));
    h.start("a").await.unwrap();
    advance(Duration::from_secs(1)).await;

    h.stop().await;

    assert!(matches!(
        &h.terminals()[..],
        [VoiceEvent::Transcript { session_id, .. }] if session_id == "a"
    ));
    assert!(h.commands("cancel").is_empty());
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_exit_while_transcribing_errors_at_once_not_at_the_deadline() {
    let h = harness();
    *h.spawner.stop_mode.lock().unwrap() = StopMode::Silent;
    h.start("a").await.unwrap();
    advance(Duration::from_secs(1)).await;
    let inner = h.manager.inner();
    tokio::spawn(async move { inner.stop(None).await });
    settle().await;
    let crashed_at = Instant::now();

    h.spawner
        .crashes
        .lock()
        .unwrap()
        .remove(0)
        .send(())
        .unwrap();
    settle().await;

    assert_eq!(Instant::now(), crashed_at);
    let terminals = h.terminals();
    assert_eq!(terminals.len(), 1);
    assert!(matches!(
        &terminals[0],
        VoiceEvent::Error { session_id: Some(id), error: VoiceError::Internal(_) } if id == "a"
    ));
    assert_eq!(h.manager.recording(), None);
}

fn live_holds(h: &Harness) -> usize {
    h.manager.inner().lock().live_holds
}

#[tokio::test(start_paused = true)]
async fn dropping_the_live_port_releases_the_hold_and_rearms_idle_shutdown() {
    let h = harness();
    let port = h.manager.live_port().unwrap();
    assert_eq!(live_holds(&h), 1);
    advance(IDLE_SHUTDOWN * 2).await;
    assert!(
        h.commands("shutdown").is_empty(),
        "a held sidecar is never idled out"
    );

    drop(port);
    let released = Instant::now();
    assert_eq!(live_holds(&h), 0);
    advance(IDLE_SHUTDOWN).await;

    let shutdowns = h.commands("shutdown");
    assert_eq!(shutdowns.len(), 1);
    assert_eq!(shutdowns[0].1 - released, IDLE_SHUTDOWN);
}

#[tokio::test(start_paused = true)]
async fn a_released_live_hold_lets_dictation_start_and_a_refused_port_takes_no_hold() {
    let h = harness();
    let failed_live = h.manager.live_port().unwrap();
    drop(failed_live);

    h.start("a").await.unwrap();
    assert_eq!(live_holds(&h), 0);
    assert!(matches!(
        h.manager.live_port().err(),
        Some(VoiceError::RecordingActive(_))
    ));
    assert_eq!(live_holds(&h), 0);
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_exit_under_a_live_hold_still_releases_it_when_the_port_drops() {
    let h = harness();
    let port = h.manager.live_port().unwrap();
    settle().await;

    h.spawner
        .crashes
        .lock()
        .unwrap()
        .remove(0)
        .send(())
        .unwrap();
    settle().await;
    drop(port);

    assert_eq!(live_holds(&h), 0);
    h.start("a").await.unwrap();
    assert_eq!(h.spawns(), 2);
    assert_eq!(h.manager.recording().unwrap().session_id, "a");
}

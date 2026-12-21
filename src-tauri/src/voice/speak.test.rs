use std::io;
use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
use std::sync::Mutex;
use std::task::{Context, Poll, Waker};

use refract_voice::protocol::{decode_line, encode_line, Command, ErrorCode, Event};
use tokio::io::{duplex, AsyncBufReadExt, AsyncWrite, AsyncWriteExt, BufReader, DuplexStream};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::time::Instant;

use super::super::events::{EventSink, VoiceEvent};
use super::super::idle::IDLE_SHUTDOWN;
use super::super::sidecar::SidecarClient;
use super::super::spawn::Launched;
use super::super::test_support::{small_manifest, FakeUsage};
use super::*;

const SENTENCE: &str = "a sentence the log must never repeat";

type Log = Arc<Mutex<Vec<(usize, Instant, String)>>>;

/// What a test pushes into the fake sidecar's output, or how it makes the process die.
enum Inject {
    Event(Event),
    /// A line the sidecar writes verbatim, for a reply at another protocol version.
    Raw(String),
    Crash,
}

/// Plays the sidecar for each spawn. Sentences stay queued until a test finishes them, so what is
/// "speaking" is always the test's choice.
struct FakeSpawner {
    spawns: AtomicUsize,
    log: Log,
    injectors: Mutex<Vec<UnboundedSender<Inject>>>,
    /// The (reply, index) the sidecar refuses with an error naming its command.
    refuse: Arc<Mutex<Option<(String, u32)>>>,
    /// Signalled each time the fake logs a command, so a test waits for it instead of polling.
    logged: Arc<tokio::sync::Notify>,
    /// Holds one write of the command pipe while a test decides when it completes.
    hold: Arc<Hold>,
}

impl Spawner for Arc<FakeSpawner> {
    type Writer = GatedWriter;

    fn spawn(&self) -> Result<Launched<GatedWriter>, VoiceError> {
        let index = self.spawns.fetch_add(1, AtomicOrdering::SeqCst);
        let (client_writes, fake_reads) = duplex(4096);
        let (fake_writes, client_reads) = duplex(4096);
        let writer = GatedWriter {
            pipe: client_writes,
            hold: Arc::clone(&self.hold),
        };
        let (client, events) = SidecarClient::new(client_reads, writer);
        let (inject, injected) = unbounded_channel();
        self.injectors.lock().unwrap().push(inject);
        tokio::spawn(run_fake(
            index,
            fake_reads,
            fake_writes,
            Arc::clone(&self.log),
            Arc::clone(&self.logged),
            Arc::clone(&self.refuse),
            injected,
        ));
        Ok(Launched {
            client,
            events,
            guard: Box::new(()),
        })
    }
}

/// Holds the next write on the command pipe until a test releases it. The write stays mid-flight
/// however much the pipe buffers, so a test can act while a sentence is half sent.
#[derive(Default)]
struct Hold {
    state: Mutex<HoldState>,
    reached: tokio::sync::Notify,
}

#[derive(Default)]
struct HoldState {
    armed: bool,
    released: bool,
    waker: Option<Waker>,
}

impl Hold {
    fn arm(&self) {
        let mut state = self.state.lock().unwrap();
        state.armed = true;
        state.released = false;
    }

    fn release(&self) {
        let mut state = self.state.lock().unwrap();
        state.released = true;
        if let Some(waker) = state.waker.take() {
            waker.wake();
        }
    }
}

struct GatedWriter {
    pipe: DuplexStream,
    hold: Arc<Hold>,
}

impl AsyncWrite for GatedWriter {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        let this = self.get_mut();
        {
            let mut state = this.hold.state.lock().unwrap();
            if state.armed {
                if !state.released {
                    state.waker = Some(cx.waker().clone());
                    this.hold.reached.notify_one();
                    return Poll::Pending;
                }
                state.armed = false;
            }
        }
        Pin::new(&mut this.pipe).poll_write(cx, buf)
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.get_mut().pipe).poll_flush(cx)
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.get_mut().pipe).poll_shutdown(cx)
    }
}

async fn send(out: &mut DuplexStream, event: &Event) {
    let line = encode_line(event).unwrap();
    out.write_all(line.as_bytes()).await.unwrap();
}

enum Step {
    Line(std::io::Result<Option<String>>),
    Inject(Option<Inject>),
}

async fn run_fake(
    index: usize,
    reads: DuplexStream,
    mut out: DuplexStream,
    log: Log,
    logged: Arc<tokio::sync::Notify>,
    refuse: Arc<Mutex<Option<(String, u32)>>>,
    mut injected: UnboundedReceiver<Inject>,
) {
    let mut commands = BufReader::new(reads).lines();
    loop {
        let step = tokio::select! {
            line = commands.next_line() => Step::Line(line),
            inject = injected.recv() => Step::Inject(inject),
        };
        let line = match step {
            Step::Inject(Some(Inject::Event(event))) => {
                send(&mut out, &event).await;
                continue;
            }
            Step::Inject(Some(Inject::Raw(line))) => {
                out.write_all(format!("{line}\n").as_bytes()).await.unwrap();
                continue;
            }
            Step::Inject(Some(Inject::Crash) | None) => return,
            Step::Line(Ok(Some(line))) => line,
            Step::Line(_) => return,
        };
        let command: Command = decode_line(&line).unwrap();
        let name = match &command {
            Command::Load { .. } => "load".to_owned(),
            Command::Start { .. } => "start".to_owned(),
            Command::Shutdown { .. } => "shutdown".to_owned(),
            Command::LoadTts { .. } => "loadTts".to_owned(),
            Command::SpeakStop { .. } => "speakStop".to_owned(),
            Command::Speak {
                reply_id, index, ..
            } => format!("speak:{reply_id}:{index}"),
            Command::PlayAudio {
                reply_id,
                index,
                seq,
                ..
            } => format!("play:{reply_id}:{index}:{seq}"),
            _ => "other".to_owned(),
        };
        log.lock().unwrap().push((index, Instant::now(), name));
        logged.notify_one();
        match command {
            Command::Load { id, .. } => send(&mut out, &Event::Ready { id, load_ms: 5 }).await,
            Command::LoadTts { id, .. } => {
                let ready = Event::TtsReady {
                    id,
                    load_ms: 5,
                    sample_rate: 24_000,
                };
                send(&mut out, &ready).await;
            }
            Command::Speak {
                id,
                reply_id,
                index,
                ..
            } => {
                let refused = refuse.lock().unwrap().as_ref() == Some(&(reply_id, index));
                if refused {
                    let error = Event::Error {
                        id: Some(id),
                        code: ErrorCode::Internal,
                        message: "refused".to_owned(),
                    };
                    send(&mut out, &error).await;
                }
            }
            Command::SpeakStop { .. } => {
                let done = Event::SpeakDone {
                    reply_id: String::new(),
                    index: 0,
                    reason: SpeakDoneReason::Stopped,
                    audio_ms: 0,
                    infer_ms: 0,
                };
                send(&mut out, &done).await;
            }
            Command::Shutdown { .. } => return,
            _ => {}
        }
    }
}

struct Muted;

impl EventSink for Muted {
    fn emit(&self, _event: VoiceEvent) {}
}

#[derive(Default)]
struct Spoken {
    events: Mutex<Vec<SpeakEvent>>,
    emitted: tokio::sync::Notify,
}

impl SpeakSink for Arc<Spoken> {
    fn emit(&self, event: SpeakEvent) {
        self.events.lock().unwrap().push(event);
        self.emitted.notify_one();
    }
}

struct Harness {
    voice: VoiceManager<Arc<FakeSpawner>>,
    speak: SpeakManager<Arc<FakeSpawner>>,
    spawner: Arc<FakeSpawner>,
    spoken: Arc<Spoken>,
    usage: Arc<FakeUsage>,
}

fn kinds() -> KindLookup {
    Arc::new(
        |id: String| -> Pin<Box<dyn Future<Output = Option<SessionKind>> + Send>> {
            Box::pin(async move {
                match id.as_str() {
                    "personal" => Some(SessionKind::Personal),
                    "project" => Some(SessionKind::Project),
                    _ => None,
                }
            })
        },
    )
}

/// A harness whose model folder and clip are on disk, so only the sidecar is faked.
fn harness() -> Harness {
    let dir = crate::test_scratch::path("pockettts");
    std::fs::create_dir_all(&dir).unwrap();
    let manifest = small_manifest();
    for file in &manifest.files {
        let path = dir.join(&file.path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, vec![0u8; usize::try_from(file.bytes).unwrap()]).unwrap();
    }
    let clip = crate::test_scratch::path("voice.wav");
    std::fs::write(&clip, b"RIFF").unwrap();
    harness_with(dir, manifest, clip)
}

fn harness_with(dir: PathBuf, manifest: Manifest, clip: PathBuf) -> Harness {
    let spawner = Arc::new(FakeSpawner {
        spawns: AtomicUsize::new(0),
        log: Log::default(),
        injectors: Mutex::new(Vec::new()),
        refuse: Arc::default(),
        logged: Arc::default(),
        hold: Arc::default(),
    });
    let usage = Arc::new(FakeUsage::default());
    let voice = VoiceManager::new(
        Arc::clone(&spawner),
        Arc::new(Muted),
        PathBuf::from("model"),
    )
    .with_usage(Arc::new(Arc::clone(&usage)));
    let spoken = Arc::new(Spoken::default());
    let speak = SpeakManager::new(
        &voice,
        Arc::new(Arc::clone(&spoken)),
        kinds(),
        dir.clone(),
        manifest,
        clip,
        dir.join("default.wav"),
    );
    Harness {
        voice,
        speak,
        spawner,
        spoken,
        usage,
    }
}

impl Harness {
    async fn say(&self, reply: &str, index: u32) -> Result<(), VoiceError> {
        let result = self
            .speak
            .speak(
                "personal".to_owned(),
                reply.to_owned(),
                index,
                SENTENCE.to_owned(),
                true,
            )
            .await;
        settle().await;
        result
    }

    /// The names the fake sidecar received, in order.
    fn names(&self) -> Vec<String> {
        self.spawner
            .log
            .lock()
            .unwrap()
            .iter()
            .map(|(_, _, name)| name.clone())
            .collect()
    }

    fn count(&self, name: &str) -> usize {
        self.names().iter().filter(|n| *n == name).count()
    }

    fn shutdowns(&self) -> Vec<Instant> {
        self.spawner
            .log
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, _, name)| name == "shutdown")
            .map(|(_, at, _)| *at)
            .collect()
    }

    fn spawns(&self) -> usize {
        self.spawner.spawns.load(AtomicOrdering::SeqCst)
    }

    fn send_to_latest(&self, inject: Inject) {
        let injectors = self.spawner.injectors.lock().unwrap();
        injectors.last().unwrap().send(inject).unwrap();
    }

    async fn inject(&self, event: Event) {
        self.send_to_latest(Inject::Event(event));
        settle().await;
    }

    async fn crash(&self) {
        self.send_to_latest(Inject::Crash);
        settle().await;
    }

    async fn finish(&self, reply: &str, index: u32) {
        let done = Event::SpeakDone {
            reply_id: reply.to_owned(),
            index,
            reason: SpeakDoneReason::Finished,
            audio_ms: 900,
            infer_ms: 100,
        };
        self.inject(done).await;
    }

    fn events(&self) -> Vec<SpeakEvent> {
        self.spoken.events.lock().unwrap().clone()
    }

    fn errors(&self) -> Vec<SpeakEvent> {
        self.events()
            .into_iter()
            .filter(|event| matches!(event, SpeakEvent::Error { .. }))
            .collect()
    }

    /// Resolves once the fake sidecar has logged `name`. The clock is paused, so the bound is
    /// virtual time and only trips when the command never arrives.
    async fn logged(&self, name: &str) {
        let seen = async {
            while self.count(name) == 0 {
                self.spawner.logged.notified().await;
            }
        };
        let arrived = tokio::time::timeout(Duration::from_secs(5), seen).await;
        assert!(arrived.is_ok(), "the fake sidecar never received {name}");
    }

    /// Arms the pipe so the next write stops mid-flight until `release_write`.
    fn hold_next_write(&self) {
        self.spawner.hold.arm();
    }

    async fn write_held(&self) {
        let reached =
            tokio::time::timeout(Duration::from_secs(5), self.spawner.hold.reached.notified())
                .await;
        assert!(reached.is_ok(), "the write never reached the hold");
    }

    fn release_write(&self) {
        self.spawner.hold.release();
    }

    /// Resolves once the manager has reported an error to the sink.
    async fn error_reported(&self) {
        let seen = async {
            while self.errors().is_empty() {
                self.spoken.emitted.notified().await;
            }
        };
        let reported = tokio::time::timeout(Duration::from_secs(5), seen).await;
        assert!(reported.is_ok(), "the refusal's error was never reported");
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
async fn a_project_session_is_refused_and_the_sidecar_received_nothing() {
    let h = harness();

    let refused = h
        .speak
        .speak(
            "project".to_owned(),
            "r".to_owned(),
            0,
            SENTENCE.to_owned(),
            true,
        )
        .await;
    let unknown = h
        .speak
        .speak(
            "nobody".to_owned(),
            "r".to_owned(),
            0,
            SENTENCE.to_owned(),
            true,
        )
        .await;
    settle().await;

    assert!(matches!(refused, Err(VoiceError::NotPersonalAgent(_))));
    assert!(matches!(unknown, Err(VoiceError::NotPersonalAgent(_))));
    assert_eq!(h.spawns(), 0);
    assert!(h.names().is_empty());
}

#[tokio::test(start_paused = true)]
async fn a_disabled_setting_refuses_without_spawning() {
    let h = harness();

    let refused = h
        .speak
        .speak(
            "personal".to_owned(),
            "r".to_owned(),
            0,
            SENTENCE.to_owned(),
            false,
        )
        .await;

    assert!(matches!(refused, Err(VoiceError::RepliesDisabled(_))));
    assert_eq!(h.spawns(), 0);
}

#[tokio::test(start_paused = true)]
async fn a_missing_model_is_reported_without_spawning() {
    let empty = crate::test_scratch::path("empty-model");
    std::fs::create_dir_all(&empty).unwrap();
    let clip = crate::test_scratch::path("voice.wav");
    std::fs::write(&clip, b"RIFF").unwrap();
    let no_model = harness_with(empty, small_manifest(), clip);

    let missing_model = no_model.say("r", 0).await;

    assert!(matches!(missing_model, Err(VoiceError::TtsModelMissing(_))));
    assert_eq!(no_model.spawns(), 0);
}

#[tokio::test(start_paused = true)]
async fn without_a_user_clip_the_reply_still_speaks_in_the_default_voice() {
    let h = harness();
    std::fs::remove_file(&h.speak.clip).unwrap();

    h.say("r", 0).await.unwrap();

    assert_eq!(h.names(), ["loadTts", "speak:r:0"]);
}

#[tokio::test(start_paused = true)]
async fn the_first_sentence_loads_the_model_and_the_second_only_speaks() {
    let h = harness();

    h.say("r", 0).await.unwrap();
    h.say("r", 1).await.unwrap();

    assert_eq!(h.names(), ["loadTts", "speak:r:0", "speak:r:1"]);
    assert_eq!(h.spawns(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_clip_change_loads_the_model_again_before_the_next_sentence() {
    let h = harness();
    h.say("r", 0).await.unwrap();

    h.speak.clip_changed();
    h.say("r", 1).await.unwrap();

    assert_eq!(h.names(), ["loadTts", "speak:r:0", "loadTts", "speak:r:1"]);
    assert_eq!(h.spawns(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_repeated_or_late_index_is_dropped_and_never_reaches_the_sidecar() {
    let h = harness();

    h.say("r", 0).await.unwrap();
    h.say("r", 1).await.unwrap();
    h.say("r", 1).await.unwrap();
    h.say("r", 0).await.unwrap();
    h.say("r", 2).await.unwrap();

    assert_eq!(
        h.names(),
        ["loadTts", "speak:r:0", "speak:r:1", "speak:r:2"]
    );
}

#[tokio::test(start_paused = true)]
async fn speech_is_announced_at_first_audio_and_ends_when_the_queue_drains() {
    let h = harness();
    h.say("r", 0).await.unwrap();
    h.say("r", 1).await.unwrap();

    h.inject(Event::SpeakStarted {
        reply_id: "r".to_owned(),
        index: 0,
        first_audio_ms: 40,
    })
    .await;
    h.finish("r", 0).await;
    assert_eq!(h.events().len(), 1);

    h.finish("r", 1).await;

    let state = |speaking| SpeakEvent::State {
        session_id: "personal".to_owned(),
        reply_id: "r".to_owned(),
        speaking,
    };
    assert_eq!(h.events(), [state(true), state(false)]);
}

#[tokio::test(start_paused = true)]
async fn a_reply_records_one_local_row_summing_its_sentences_when_the_queue_drains() {
    let h = harness();
    h.say("r", 0).await.unwrap();
    h.say("r", 1).await.unwrap();

    h.finish("r", 0).await;
    assert!(h.usage.rows().is_empty());
    h.finish("r", 1).await;

    assert_eq!(h.usage.rows(), [(VoiceMode::Replies, 1800)]);
}

#[tokio::test(start_paused = true)]
async fn two_replies_record_one_row_each() {
    let h = harness();
    h.say("r", 0).await.unwrap();
    h.finish("r", 0).await;
    h.say("s", 0).await.unwrap();
    h.finish("s", 0).await;

    assert_eq!(
        h.usage.rows(),
        [(VoiceMode::Replies, 900), (VoiceMode::Replies, 900)]
    );
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_error_ends_the_reply_with_one_report_and_a_new_reply_still_speaks() {
    let h = harness();
    *h.spawner.refuse.lock().unwrap() = Some(("r".to_owned(), 1));
    h.say("r", 0).await.unwrap();
    h.finish("r", 0).await;

    h.say("r", 1).await.unwrap();
    h.say("r", 2).await.unwrap();
    h.say("s", 0).await.unwrap();

    let errors = h.errors();
    assert_eq!(errors.len(), 1);
    assert!(matches!(
        &errors[0],
        SpeakEvent::Error { reply_id, error: VoiceError::Internal(_), .. } if reply_id == "r"
    ));
    assert_eq!(h.count("speak:r:2"), 0);
    assert_eq!(h.count("speak:s:0"), 1);
    assert_eq!(h.count("loadTts"), 1);
}

#[tokio::test(start_paused = true)]
async fn stopping_a_reply_waits_for_the_acknowledgement_and_ignores_its_later_sentences() {
    let h = harness();
    h.say("r", 0).await.unwrap();
    h.say("r", 1).await.unwrap();

    h.speak.stop_speaking().await;
    h.say("r", 2).await.unwrap();
    h.say("s", 0).await.unwrap();

    assert_eq!(h.count("speakStop"), 1);
    assert_eq!(h.count("speak:r:2"), 0);
    assert_eq!(h.count("speak:s:0"), 1);
    assert!(h.errors().is_empty());
}

#[tokio::test(start_paused = true)]
async fn stopping_when_nothing_is_speaking_sends_nothing() {
    let h = harness();

    h.speak.stop_speaking().await;
    h.say("r", 0).await.unwrap();
    h.finish("r", 0).await;
    h.speak.stop_speaking().await;
    settle().await;

    assert_eq!(h.count("speakStop"), 0);
}

#[tokio::test(start_paused = true)]
async fn stopping_one_reply_leaves_a_queued_reply_and_sends_no_stop() {
    let h = harness();
    h.say("r", 0).await.unwrap();
    h.say("s", 0).await.unwrap();

    h.speak.stop_reply("r").await;
    h.say("r", 1).await.unwrap();
    h.say("s", 1).await.unwrap();

    assert_eq!(h.count("speakStop"), 0);
    assert_eq!(h.count("speak:r:1"), 0);
    assert_eq!(h.count("speak:s:1"), 1);
    assert!(h.errors().is_empty());
}

#[tokio::test(start_paused = true)]
async fn stopping_the_only_queued_reply_silences_the_sidecar_and_drops_its_later_sentences() {
    let h = harness();
    h.say("r", 0).await.unwrap();

    h.speak.stop_reply("r").await;
    h.say("r", 1).await.unwrap();
    h.say("s", 0).await.unwrap();

    assert_eq!(h.count("speakStop"), 1);
    assert_eq!(h.count("speak:r:1"), 0);
    assert_eq!(h.count("speak:s:0"), 1);
}

#[tokio::test(start_paused = true)]
async fn stopping_a_reply_that_already_finished_sends_nothing_and_spares_the_next_reply() {
    let h = harness();
    h.say("sample", 0).await.unwrap();
    h.finish("sample", 0).await;
    h.say("r", 0).await.unwrap();

    h.speak.stop_reply("sample").await;
    h.say("r", 1).await.unwrap();

    assert_eq!(h.count("speakStop"), 0);
    assert_eq!(h.count("speak:r:1"), 1);
}

#[tokio::test(start_paused = true)]
async fn the_sidecar_is_shut_down_120_s_after_the_last_sentence_and_never_while_one_is_queued() {
    let h = harness();
    h.say("r", 0).await.unwrap();
    h.say("r", 1).await.unwrap();

    advance(IDLE_SHUTDOWN * 2).await;
    assert!(h.shutdowns().is_empty());

    h.finish("r", 0).await;
    advance(IDLE_SHUTDOWN * 2).await;
    assert!(h.shutdowns().is_empty());

    h.finish("r", 1).await;
    let done_at = Instant::now();
    advance(IDLE_SHUTDOWN - Duration::from_millis(1)).await;
    assert!(h.shutdowns().is_empty());

    advance(Duration::from_millis(1)).await;
    let shutdowns = h.shutdowns();
    assert_eq!(shutdowns.len(), 1);
    assert_eq!(shutdowns[0] - done_at, IDLE_SHUTDOWN);
}

#[tokio::test(start_paused = true)]
async fn a_new_sentence_cancels_the_idle_timer_and_the_next_drain_rearms_it() {
    let h = harness();
    h.say("r", 0).await.unwrap();
    h.finish("r", 0).await;
    advance(Duration::from_secs(100)).await;

    h.say("s", 0).await.unwrap();
    advance(Duration::from_secs(100)).await;
    assert!(h.shutdowns().is_empty());

    h.finish("s", 0).await;
    advance(IDLE_SHUTDOWN).await;
    assert_eq!(h.shutdowns().len(), 1);
    assert_eq!(h.spawns(), 1);
}

#[tokio::test(start_paused = true)]
async fn starting_a_recording_stops_speech_first_and_then_starts() {
    let h = harness();
    h.say("r", 0).await.unwrap();

    h.voice
        .start_recording("personal".to_owned(), true)
        .await
        .unwrap();
    settle().await;

    let names = h.names();
    let at = |name: &str| names.iter().position(|n| n == name).unwrap();
    assert!(at("speak:r:0") < at("speakStop"));
    assert!(at("speakStop") < at("start"));
    assert_eq!(h.count("speakStop"), 1);
    assert_eq!(h.spawns(), 1);
    assert!(
        h.events().is_empty(),
        "a stop the user asked for is not an error and nothing was announced"
    );
}

#[tokio::test(start_paused = true)]
async fn a_sentence_during_a_recording_is_refused_and_not_sent() {
    let h = harness();
    h.voice
        .start_recording("personal".to_owned(), true)
        .await
        .unwrap();
    settle().await;

    let refused = h.say("r", 0).await;

    assert!(matches!(refused, Err(VoiceError::RecordingActive(_))));
    assert_eq!(h.count("speak:r:0"), 0);
    assert_eq!(h.count("loadTts"), 0);
}

#[tokio::test(start_paused = true)]
async fn the_sidecar_ending_mid_speech_reports_one_internal_error_and_the_next_reply_respawns() {
    let h = harness();
    h.say("r", 0).await.unwrap();
    h.say("r", 1).await.unwrap();

    h.crash().await;

    let errors = h.errors();
    assert_eq!(errors.len(), 1);
    assert!(matches!(
        &errors[0],
        SpeakEvent::Error { reply_id, error: VoiceError::Internal(_), .. } if reply_id == "r"
    ));

    h.say("s", 0).await.unwrap();

    assert_eq!(h.spawns(), 2);
    assert_eq!(h.count("loadTts"), 2);
    assert_eq!(h.count("speak:s:0"), 1);
    assert_eq!(h.errors().len(), 1);
}

/// A reply that fails while its sentence is still being written dies alone; the late-stop cleanup
/// that follows must not drop another reply's queued sentence. The write is held so the refusal
/// lands while it is in flight.
#[tokio::test(start_paused = true)]
async fn a_text_reply_that_fails_mid_send_is_silenced_without_cutting_off_another() {
    let h = harness();
    h.say("s", 0).await.unwrap();
    h.logged("speak:s:0").await;
    h.hold_next_write();

    let failing = h
        .speak
        .speak(
            "personal".to_owned(),
            "r".to_owned(),
            0,
            SENTENCE.to_owned(),
            true,
        );
    let refusal = async {
        h.write_held().await;
        h.send_to_latest(Inject::Event(Event::Error {
            id: Some(9_999),
            code: ErrorCode::Internal,
            message: "refused".to_owned(),
        }));
        h.error_reported().await;
        h.release_write();
    };
    let bound = Duration::from_secs(5);
    let joined = tokio::time::timeout(bound, async { tokio::join!(failing, refusal) });
    let (sent, ()) = joined
        .await
        .expect("r's send never finished after the refusal");
    sent.unwrap();
    assert_eq!(h.count("speakStop"), 0);

    h.say("s", 1).await.unwrap();

    assert_eq!(h.count("speak:s:1"), 1);
}

#[path = "speak_audio.test.rs"]
mod cloud_audio;

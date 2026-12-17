use std::path::Path;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;
use std::time::Duration;

use super::*;
use crate::playback::{FakeEvent, FakeOutput};

const TIMEOUT: Duration = Duration::from_secs(5);
const QUIET: Duration = Duration::from_millis(200);
const RATE: u32 = 24_000;
const SECRET: &str = "the-secret-sentence";

/// Called with the sentence text and the index of the chunk about to be produced.
type Hook = Arc<dyn Fn(&str, usize) + Send + Sync>;

#[derive(Default)]
struct FakeSynth {
    spoken: Arc<Mutex<Vec<String>>>,
    hook: Option<Hook>,
    load_error: Option<EngineError>,
}

impl Synthesizer for FakeSynth {
    fn load(&mut self, _: &Path, _: &Path, _: u32) -> Result<TtsLoadInfo, EngineError> {
        match self.load_error.take() {
            Some(error) => Err(error),
            None => Ok(TtsLoadInfo {
                load_ms: 7,
                sample_rate: RATE,
            }),
        }
    }

    fn speak(
        &mut self,
        text: &str,
        on_chunk: &mut dyn FnMut(&[f32]) -> bool,
    ) -> Result<SpeakStats, EngineError> {
        self.spoken.lock().unwrap().push(text.to_owned());
        if text == "boom" {
            return Err(EngineError::internal("the model failed"));
        }
        let mut stopped = false;
        for chunk in 0..3 {
            if let Some(hook) = &self.hook {
                hook(text, chunk);
            }
            if !on_chunk(&[0.25; 4]) {
                stopped = true;
                break;
            }
        }
        Ok(SpeakStats {
            first_audio_ms: Some(1),
            audio_ms: 100,
            infer_ms: 40,
            stopped,
        })
    }
}

struct Rig {
    speech: Speech,
    output: Arc<FakeOutput>,
    events: Receiver<Event>,
    notes: Arc<Mutex<Vec<String>>>,
    spoken: Arc<Mutex<Vec<String>>>,
    built: Arc<Mutex<u32>>,
}

impl Rig {
    fn new() -> Self {
        Self::with(None, None, FakeOutput::default())
    }

    fn with(hook: Option<Hook>, load_error: Option<EngineError>, output: FakeOutput) -> Self {
        let output = Arc::new(output);
        let (tx, events) = channel();
        let tx = Mutex::new(tx);
        let emit: Emit = Arc::new(move |event| {
            let _ = tx.lock().unwrap().send(event);
        });
        let notes = Arc::new(Mutex::new(Vec::new()));
        let note: Note = {
            let notes = Arc::clone(&notes);
            Arc::new(move |line| notes.lock().unwrap().push(line.to_owned()))
        };
        let spoken = Arc::new(Mutex::new(Vec::new()));
        let built = Arc::new(Mutex::new(0));
        let mut load_error = load_error;
        let speech = Speech::new(
            {
                let spoken = Arc::clone(&spoken);
                let built = Arc::clone(&built);
                move || {
                    *built.lock().unwrap() += 1;
                    Ok(FakeSynth {
                        spoken: Arc::clone(&spoken),
                        hook: hook.clone(),
                        load_error: load_error.take(),
                    })
                }
            },
            Arc::clone(&output) as Arc<dyn Output>,
            emit,
            note,
        )
        .expect("the speech thread starts");
        Self {
            speech,
            output,
            events,
            notes,
            spoken,
            built,
        }
    }

    fn loaded(self) -> Self {
        self.speech.load(1, "model".into(), "clip.wav".into(), 2);
        assert_eq!(
            self.next(),
            Event::TtsReady {
                id: 1,
                load_ms: 7,
                sample_rate: RATE
            }
        );
        self
    }

    fn say(&self, id: u64, index: u32, text: &str) {
        self.speech.speak(id, "r".into(), index, text.into());
    }

    fn next(&self) -> Event {
        self.events.recv_timeout(TIMEOUT).expect("an event")
    }

    fn assert_quiet(&self) {
        assert_eq!(self.events.recv_timeout(QUIET).ok(), None);
    }
}

fn started(index: u32) -> impl Fn(&Event) -> bool {
    move |event| matches!(event, Event::SpeakStarted { index: i, .. } if *i == index)
}

fn done(index: u32, reason: SpeakDoneReason) -> impl Fn(&Event) -> bool {
    move |event| matches!(event, Event::SpeakDone { index: i, reason: r, .. } if *i == index && *r == reason)
}

#[test]
fn three_sentences_play_in_order_with_one_started_each() {
    let rig = Rig::new().loaded();
    for (index, text) in ["one", "two", "three"].into_iter().enumerate() {
        rig.say(2, index as u32, text);
    }
    let mut events = Vec::new();
    while events.len() < 6 {
        events.push(rig.next());
    }
    assert!(started(0)(&events[0]) && done(0, SpeakDoneReason::Finished)(&events[1]));
    assert!(started(1)(&events[2]) && done(1, SpeakDoneReason::Finished)(&events[3]));
    assert!(started(2)(&events[4]) && done(2, SpeakDoneReason::Finished)(&events[5]));
    assert_eq!(*rig.spoken.lock().unwrap(), ["one", "two", "three"]);
    let chunks = rig
        .output
        .events()
        .iter()
        .filter(|e| matches!(e, FakeEvent::Chunk(_)))
        .count();
    assert_eq!(chunks, 9);
}

#[test]
fn a_finished_reply_waits_for_the_speaker_to_drain() {
    let rig = Rig::new().loaded();
    rig.say(2, 0, "one");
    assert!(done(0, SpeakDoneReason::Finished)(&{
        rig.next();
        rig.next()
    }));
    assert_eq!(rig.output.events().last(), Some(&FakeEvent::Drain));
}

#[test]
fn stop_during_the_second_sentence_drops_the_third_and_silences_the_output() {
    let (entered_tx, entered) = channel();
    let (gate, gate_rx) = channel::<()>();
    let entered_tx = Mutex::new(entered_tx);
    let gate_rx = Mutex::new(gate_rx);
    let hook: Hook = Arc::new(move |text, chunk| {
        if text == "two" && chunk == 1 {
            entered_tx.lock().unwrap().send(()).unwrap();
            gate_rx.lock().unwrap().recv_timeout(TIMEOUT).unwrap();
        }
    });
    let rig = Rig::with(Some(hook), None, FakeOutput::default()).loaded();
    for (index, text) in ["one", "two", "three"].into_iter().enumerate() {
        rig.say(2, index as u32, text);
    }
    entered.recv_timeout(TIMEOUT).unwrap();
    rig.speech.stop();
    gate.send(()).unwrap();

    let mut events = Vec::new();
    while !events.iter().any(done(1, SpeakDoneReason::Stopped)) {
        events.push(rig.next());
    }
    assert_eq!(
        events
            .iter()
            .filter(|e| matches!(e, Event::SpeakDone { .. }))
            .count(),
        2,
        "sentence 1 finished, sentence 2 stopped: {events:?}"
    );
    rig.assert_quiet();
    assert_eq!(*rig.spoken.lock().unwrap(), ["one", "two"]);
    let output = rig.output.events();
    let first_clear = output
        .iter()
        .position(|e| *e == FakeEvent::Clear)
        .expect("stop cleared the output");
    assert!(
        output[first_clear..]
            .iter()
            .all(|e| !matches!(e, FakeEvent::Chunk(_))),
        "audio reached the output after the stop: {output:?}"
    );
}

#[test]
fn stop_with_nothing_playing_is_still_acknowledged() {
    let rig = Rig::new().loaded();
    rig.speech.stop();
    assert!(matches!(
        rig.next(),
        Event::SpeakDone {
            reason: SpeakDoneReason::Stopped,
            ..
        }
    ));
    rig.assert_quiet();
}

#[test]
fn speak_before_load_is_refused_with_the_commands_id() {
    let rig = Rig::new();
    rig.say(9, 0, "hello");
    assert_eq!(
        rig.next(),
        Event::Error {
            id: Some(9),
            code: ErrorCode::TtsModelMissing,
            message: "the speech model is not loaded".into(),
        }
    );
    assert_eq!(*rig.built.lock().unwrap(), 0);
}

#[test]
fn a_synthesizer_error_ends_that_sentence_and_the_next_one_still_plays() {
    let rig = Rig::new().loaded();
    rig.say(2, 0, "boom");
    rig.say(3, 1, "fine");
    assert!(matches!(
        rig.next(),
        Event::Error {
            id: None,
            code: ErrorCode::Internal,
            ..
        }
    ));
    assert!(done(0, SpeakDoneReason::Error)(&rig.next()));
    assert!(started(1)(&rig.next()));
    assert!(done(1, SpeakDoneReason::Finished)(&rig.next()));
}

#[test]
fn the_thirty_third_queued_sentence_is_busy() {
    let (entered_tx, entered) = channel();
    let (gate, gate_rx) = channel::<()>();
    let entered_tx: Mutex<Sender<()>> = Mutex::new(entered_tx);
    let gate_rx = Mutex::new(gate_rx);
    let hook: Hook = Arc::new(move |text, chunk| {
        if text == "head" && chunk == 0 {
            entered_tx.lock().unwrap().send(()).unwrap();
            gate_rx.lock().unwrap().recv_timeout(TIMEOUT).unwrap();
        }
    });
    let rig = Rig::with(Some(hook), None, FakeOutput::default()).loaded();
    rig.say(2, 0, "head");
    entered.recv_timeout(TIMEOUT).unwrap();
    for index in 1..=MAX_QUEUED as u32 {
        rig.say(3, index, "queued");
    }
    rig.say(99, 33, "one too many");
    assert_eq!(
        rig.next(),
        Event::Error {
            id: Some(99),
            code: ErrorCode::Busy,
            message: "too many sentences are waiting".into(),
        }
    );
    rig.speech.stop();
    gate.send(()).unwrap();
}

#[test]
fn logs_carry_lengths_and_never_the_sentence() {
    let rig = Rig::new().loaded();
    rig.say(2, 0, SECRET);
    rig.say(3, 1, "boom");
    let mut events = Vec::new();
    while events
        .iter()
        .filter(|e| matches!(e, Event::SpeakDone { .. }))
        .count()
        < 2
    {
        events.push(rig.next());
    }
    let notes = rig.notes.lock().unwrap().join("\n");
    assert!(
        notes.contains(&format!("({} chars)", SECRET.len())),
        "{notes}"
    );
    assert!(!notes.contains(SECRET), "{notes}");
    assert!(!format!("{events:?}").contains(SECRET));
}

#[test]
fn a_failed_load_is_reported_with_its_id_and_later_speech_is_refused() {
    let error = EngineError::new(ErrorCode::ClipMissing, "no clip");
    let rig = Rig::with(None, Some(error), FakeOutput::default());
    rig.speech.load(4, "model".into(), "gone.wav".into(), 2);
    assert_eq!(
        rig.next(),
        Event::Error {
            id: Some(4),
            code: ErrorCode::ClipMissing,
            message: "no clip".into(),
        }
    );
    rig.say(5, 0, "hello");
    assert!(matches!(
        rig.next(),
        Event::Error {
            id: Some(5),
            code: ErrorCode::TtsModelMissing,
            ..
        }
    ));
}

#[test]
fn a_missing_speaker_fails_the_load() {
    let output = FakeOutput::failing(EngineError::new(
        ErrorCode::AudioOutputUnavailable,
        "no speaker",
    ));
    let rig = Rig::with(None, None, output);
    rig.speech.load(4, "model".into(), "clip.wav".into(), 2);
    assert!(matches!(
        rig.next(),
        Event::Error {
            id: Some(4),
            code: ErrorCode::AudioOutputUnavailable,
            ..
        }
    ));
}

#[test]
fn dropping_the_speech_silences_the_output() {
    let rig = Rig::new().loaded();
    let output = Arc::clone(&rig.output);
    drop(rig);
    assert_eq!(output.events().last(), Some(&FakeEvent::Clear));
}

// The contract leaves dropping duplicate and out-of-order sends to the backend; the sidecar plays
// every sentence it is sent, in arrival order, and reports each under the index it was sent with.
#[test]
fn out_of_order_and_repeated_indices_play_in_arrival_order_under_their_own_index() {
    let rig = Rig::new().loaded();
    for (index, text) in [(2, "two"), (0, "zero"), (0, "again")] {
        rig.say(2, index, text);
    }
    let events: Vec<Event> = (0..6).map(|_| rig.next()).collect();
    assert!(started(2)(&events[0]) && done(2, SpeakDoneReason::Finished)(&events[1]));
    assert!(started(0)(&events[2]) && done(0, SpeakDoneReason::Finished)(&events[3]));
    assert!(started(0)(&events[4]) && done(0, SpeakDoneReason::Finished)(&events[5]));
    assert_eq!(*rig.spoken.lock().unwrap(), ["two", "zero", "again"]);
    rig.assert_quiet();
}

#[test]
fn a_panic_while_speaking_ends_that_sentence_and_drops_the_synthesizer() {
    let hook: Hook = Arc::new(|text, _| assert_ne!(text, "panic", "the fake synthesizer panics"));
    let rig = Rig::with(Some(hook), None, FakeOutput::default()).loaded();
    rig.say(2, 0, "panic");
    assert!(matches!(
        rig.next(),
        Event::Error {
            id: None,
            code: ErrorCode::Internal,
            ..
        }
    ));
    assert!(done(0, SpeakDoneReason::Error)(&rig.next()));
    assert!(!rig.speech.is_active());
    rig.say(3, 1, "fine");
    assert!(matches!(
        rig.next(),
        Event::Error {
            id: Some(3),
            code: ErrorCode::TtsModelMissing,
            ..
        }
    ));
    rig.speech.load(4, "model".into(), "clip.wav".into(), 2);
    assert!(matches!(rig.next(), Event::TtsReady { id: 4, .. }));
    assert_eq!(*rig.built.lock().unwrap(), 2);
    rig.say(5, 2, "fine");
    assert!(started(2)(&rig.next()));
    assert!(done(2, SpeakDoneReason::Finished)(&rig.next()));
}

#[test]
fn a_panicking_factory_fails_the_load_with_its_id_and_later_speech_is_refused() {
    let (tx, events) = channel();
    let tx = Mutex::new(tx);
    let speech = Speech::new(
        || -> Result<FakeSynth, EngineError> { panic!("the fake factory panics") },
        Arc::new(FakeOutput::default()),
        Arc::new(move |event| {
            let _ = tx.lock().unwrap().send(event);
        }),
        Arc::new(|_: &str| {}),
    )
    .expect("the speech thread starts");
    speech.load(4, "model".into(), "clip.wav".into(), 2);
    assert!(matches!(
        events.recv_timeout(TIMEOUT).unwrap(),
        Event::Error {
            id: Some(4),
            code: ErrorCode::Internal,
            ..
        }
    ));
    speech.speak(5, "r".into(), 0, "hello".into());
    assert!(matches!(
        events.recv_timeout(TIMEOUT).unwrap(),
        Event::Error {
            id: Some(5),
            code: ErrorCode::TtsModelMissing,
            ..
        }
    ));
    assert!(!speech.is_active());
}

/// Produces one chunk of a second of audio, as PocketTTS does for a short sentence.
struct LongChunkSynth;

impl Synthesizer for LongChunkSynth {
    fn load(&mut self, _: &Path, _: &Path, _: u32) -> Result<TtsLoadInfo, EngineError> {
        Ok(TtsLoadInfo {
            load_ms: 7,
            sample_rate: RATE,
        })
    }

    fn speak(
        &mut self,
        _: &str,
        on_chunk: &mut dyn FnMut(&[f32]) -> bool,
    ) -> Result<SpeakStats, EngineError> {
        let stopped = !on_chunk(&vec![0.25; RATE as usize]);
        Ok(SpeakStats {
            first_audio_ms: Some(1),
            audio_ms: 1_000,
            infer_ms: 40,
            stopped,
        })
    }
}

/// A speaker that buffers a fifth of a second: a push that would overfill it waits for `release`.
struct FullSpeaker {
    pushes: Mutex<Vec<usize>>,
    release: Mutex<Receiver<()>>,
}

impl Output for FullSpeaker {
    fn open(&self, _: u32) -> Result<(), EngineError> {
        Ok(())
    }

    fn push(&self, samples: &[f32]) -> Result<(), EngineError> {
        let buffered = {
            let mut pushes = self.pushes.lock().unwrap();
            pushes.push(samples.len());
            pushes.iter().sum::<usize>()
        };
        if buffered > RATE as usize / 5 {
            let _ = self.release.lock().unwrap().recv_timeout(TIMEOUT);
        }
        Ok(())
    }

    fn clear(&self) {}

    fn drain(&self) {}
}

#[test]
fn a_long_first_chunk_reports_started_while_the_speaker_is_still_buffering_it() {
    let (release_tx, release) = channel();
    let output = Arc::new(FullSpeaker {
        pushes: Mutex::new(Vec::new()),
        release: Mutex::new(release),
    });
    let (tx, events) = channel();
    let tx = Mutex::new(tx);
    let speech = Speech::new(
        || Ok(LongChunkSynth),
        Arc::clone(&output) as Arc<dyn Output>,
        Arc::new(move |event| {
            let _ = tx.lock().unwrap().send(event);
        }),
        Arc::new(|_: &str| {}),
    )
    .expect("the speech thread starts");
    speech.load(1, "model".into(), "clip.wav".into(), 2);
    assert!(matches!(
        events.recv_timeout(TIMEOUT).unwrap(),
        Event::TtsReady { id: 1, .. }
    ));
    speech.speak(2, "r".into(), 0, "one".into());
    // Arrives while the rest of the chunk is still waiting for room in the speaker.
    assert!(started(0)(&events.recv_timeout(TIMEOUT).unwrap()));
    release_tx.send(()).unwrap();
    assert!(done(0, SpeakDoneReason::Finished)(
        &events.recv_timeout(TIMEOUT).unwrap()
    ));
    let pushes = output.pushes.lock().unwrap().clone();
    assert_eq!(pushes.iter().sum::<usize>(), RATE as usize);
    assert!(pushes[0] < RATE as usize / 10, "{pushes:?}");
}

/// Produces one chunk of `samples` samples.
struct OneChunkSynth(usize);

impl Synthesizer for OneChunkSynth {
    fn load(&mut self, _: &Path, _: &Path, _: u32) -> Result<TtsLoadInfo, EngineError> {
        Ok(TtsLoadInfo {
            load_ms: 7,
            sample_rate: RATE,
        })
    }

    fn speak(
        &mut self,
        _: &str,
        on_chunk: &mut dyn FnMut(&[f32]) -> bool,
    ) -> Result<SpeakStats, EngineError> {
        let stopped = !on_chunk(&vec![0.25; self.0]);
        Ok(SpeakStats {
            first_audio_ms: Some(1),
            audio_ms: 50,
            infer_ms: 40,
            stopped,
        })
    }
}

fn pushed_lengths(output: &FakeOutput) -> Vec<usize> {
    output
        .events()
        .iter()
        .filter_map(|event| match event {
            FakeEvent::Chunk(samples) => Some(samples.len()),
            _ => None,
        })
        .collect()
}

#[test]
fn a_first_chunk_no_longer_than_the_lead_starts_and_finishes_without_a_remainder() {
    let output = Arc::new(FakeOutput::default());
    let (tx, events) = channel();
    let tx = Mutex::new(tx);
    let lead = RATE as usize / 20;
    let speech = Speech::new(
        move || Ok(OneChunkSynth(lead)),
        Arc::clone(&output) as Arc<dyn Output>,
        Arc::new(move |event| {
            let _ = tx.lock().unwrap().send(event);
        }),
        Arc::new(|_: &str| {}),
    )
    .expect("the speech thread starts");
    speech.load(1, "model".into(), "clip.wav".into(), 2);
    assert!(matches!(
        events.recv_timeout(TIMEOUT).unwrap(),
        Event::TtsReady { id: 1, .. }
    ));
    speech.speak(2, "r".into(), 0, "one".into());
    assert!(started(0)(&events.recv_timeout(TIMEOUT).unwrap()));
    assert!(done(0, SpeakDoneReason::Finished)(
        &events.recv_timeout(TIMEOUT).unwrap()
    ));
    assert_eq!(pushed_lengths(&output), [lead]);
}

#[test]
fn a_stop_between_the_lead_and_the_remainder_never_buffers_the_remainder() {
    let output = Arc::new(FakeOutput::default());
    let (tx, events) = channel();
    let tx = Mutex::new(tx);
    let (at_start, start_seen) = channel();
    let at_start = Mutex::new(at_start);
    let (gate, gate_rx) = channel::<()>();
    let gate_rx = Mutex::new(gate_rx);
    let speech = Speech::new(
        || Ok(LongChunkSynth),
        Arc::clone(&output) as Arc<dyn Output>,
        Arc::new(move |event| {
            let is_start = started(0)(&event);
            let _ = tx.lock().unwrap().send(event);
            if is_start {
                // Holds the worker after the lead is pushed and `speakStarted` is out.
                at_start.lock().unwrap().send(()).unwrap();
                gate_rx.lock().unwrap().recv_timeout(TIMEOUT).unwrap();
            }
        }),
        Arc::new(|_: &str| {}),
    )
    .expect("the speech thread starts");
    speech.load(1, "model".into(), "clip.wav".into(), 2);
    assert!(matches!(
        events.recv_timeout(TIMEOUT).unwrap(),
        Event::TtsReady { id: 1, .. }
    ));
    speech.speak(2, "r".into(), 0, "one".into());
    start_seen.recv_timeout(TIMEOUT).unwrap();
    speech.stop();
    gate.send(()).unwrap();

    assert!(started(0)(&events.recv_timeout(TIMEOUT).unwrap()));
    assert!(done(0, SpeakDoneReason::Stopped)(
        &events.recv_timeout(TIMEOUT).unwrap()
    ));
    assert_eq!(pushed_lengths(&output), [RATE as usize / 20]);
}

fn play(rig: &Rig, index: u32, seq: u32, last: bool, pcm: Vec<i16>) -> Result<(), String> {
    rig.speech
        .play_audio(7, "r".into(), index, RATE, seq, last, pcm)
}

fn chunks(output: &FakeOutput) -> Vec<Vec<f32>> {
    output
        .events()
        .into_iter()
        .filter_map(|event| match event {
            FakeEvent::Chunk(samples) => Some(samples),
            _ => None,
        })
        .collect()
}

#[test]
fn cloud_audio_plays_in_order_under_one_reply_without_a_load() {
    let rig = Rig::new();
    play(&rig, 0, 0, false, vec![16_384; 4]).unwrap();
    play(&rig, 0, 1, true, vec![-32_768; 4]).unwrap();
    play(&rig, 1, 0, true, vec![0; 2]).unwrap();

    assert!(started(0)(&rig.next()));
    assert!(done(0, SpeakDoneReason::Finished)(&rig.next()));
    assert!(started(1)(&rig.next()));
    assert!(done(1, SpeakDoneReason::Finished)(&rig.next()));
    assert_eq!(
        chunks(&rig.output),
        [
            vec![0.5, 0.5, 0.5, 0.5, -1.0, -1.0, -1.0, -1.0],
            vec![0.0, 0.0]
        ]
    );
    assert_eq!(rig.output.events().last(), Some(&FakeEvent::Drain));
    assert_eq!(*rig.built.lock().unwrap(), 0);
}

#[test]
fn a_long_cloud_sentence_is_one_started_and_one_done() {
    let rig = Rig::new();
    let samples = RATE as usize / 2;
    play(&rig, 0, 0, true, vec![1_000; samples]).unwrap();

    assert!(started(0)(&rig.next()));
    assert!(matches!(
        rig.next(),
        Event::SpeakDone {
            reason: SpeakDoneReason::Finished,
            audio_ms: 500,
            infer_ms: 0,
            ..
        }
    ));
    rig.assert_quiet();
    let lengths: Vec<usize> = chunks(&rig.output).iter().map(Vec::len).collect();
    assert!(lengths.len() > 1, "{lengths:?}");
    assert_eq!(lengths.iter().sum::<usize>(), samples);
}

#[test]
fn stop_drops_queued_cloud_audio_and_the_one_in_flight_ends_stopped() {
    let (entered_tx, entered) = channel();
    let (gate, gate_rx) = channel::<()>();
    let entered_tx = Mutex::new(entered_tx);
    let gate_rx = Mutex::new(gate_rx);
    let hook: Hook = Arc::new(move |text, chunk| {
        if text == "head" && chunk == 0 {
            entered_tx.lock().unwrap().send(()).unwrap();
            gate_rx.lock().unwrap().recv_timeout(TIMEOUT).unwrap();
        }
    });
    let rig = Rig::with(Some(hook), None, FakeOutput::default()).loaded();
    rig.say(2, 0, "head");
    entered.recv_timeout(TIMEOUT).unwrap();
    play(&rig, 1, 0, true, vec![1; 8]).unwrap();
    play(&rig, 2, 0, true, vec![1; 8]).unwrap();
    assert!(rig.speech.is_active());
    rig.speech.stop();
    gate.send(()).unwrap();

    assert!(done(0, SpeakDoneReason::Stopped)(&rig.next()));
    rig.assert_quiet();
    assert!(chunks(&rig.output).is_empty());
    assert!(!rig.speech.is_active());
}

#[test]
fn stop_drops_a_half_assembled_cloud_sentence_and_is_acknowledged_once() {
    let rig = Rig::new();
    play(&rig, 3, 0, false, vec![1; 4]).unwrap();
    assert!(rig.speech.is_active());
    rig.speech.stop();

    assert!(done(3, SpeakDoneReason::Stopped)(&rig.next()));
    rig.assert_quiet();
    assert!(!rig.speech.is_active());
    assert!(play(&rig, 3, 1, true, vec![1; 4]).is_err());
    rig.assert_quiet();
    assert!(chunks(&rig.output).is_empty());
}

#[test]
fn refused_cloud_chunks_are_errors_for_the_caller_and_play_nothing() {
    let rig = Rig::new();
    assert!(rig
        .speech
        .play_audio(7, "r".into(), 0, 0, 0, true, vec![1])
        .is_err());
    assert!(play(&rig, 0, 1, true, vec![1]).is_err());
    play(&rig, 0, 0, false, vec![1]).unwrap();
    assert!(rig
        .speech
        .play_audio(7, "r".into(), 0, 48_000, 1, true, vec![1])
        .is_err());
    assert!(!rig.speech.is_active());
    rig.assert_quiet();
    assert!(chunks(&rig.output).is_empty());
}

#[test]
fn a_stop_after_the_cloud_lead_never_buffers_the_remainder() {
    let output = Arc::new(FakeOutput::default());
    let (tx, events) = channel();
    let tx = Mutex::new(tx);
    let (at_start, start_seen) = channel();
    let at_start = Mutex::new(at_start);
    let (gate, gate_rx) = channel::<()>();
    let gate_rx = Mutex::new(gate_rx);
    let speech = Speech::new(
        || Ok(LongChunkSynth),
        Arc::clone(&output) as Arc<dyn Output>,
        Arc::new(move |event| {
            let is_start = started(0)(&event);
            let _ = tx.lock().unwrap().send(event);
            if is_start {
                at_start.lock().unwrap().send(()).unwrap();
                gate_rx.lock().unwrap().recv_timeout(TIMEOUT).unwrap();
            }
        }),
        Arc::new(|_: &str| {}),
    )
    .expect("the speech thread starts");
    speech
        .play_audio(7, "r".into(), 0, RATE, 0, true, vec![100; RATE as usize])
        .unwrap();
    start_seen.recv_timeout(TIMEOUT).unwrap();
    speech.stop();
    gate.send(()).unwrap();

    assert!(started(0)(&events.recv_timeout(TIMEOUT).unwrap()));
    assert!(done(0, SpeakDoneReason::Stopped)(
        &events.recv_timeout(TIMEOUT).unwrap()
    ));
    assert_eq!(pushed_lengths(&output), [RATE as usize / 20]);
}

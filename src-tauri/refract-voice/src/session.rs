//! The sidecar's command loop. The loop thread owns the microphone and stdout; the recogniser
//! lives on its own thread (see `worker`). Audio is cut into phrases at pauses while the key is
//! held and each phrase is queued for transcription at once, so `stop` waits only for the last one.

use std::fmt::Display;
use std::io::{self, BufRead, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use thiserror::Error;

use crate::capture::Capture;
use crate::engine::{EngineError, Recognizer};
use crate::input::{read_commands, Msg, MAX_LINE_BYTES};
use crate::protocol::{
    decode_pcm16, decode_versioned, encode_line_at, CaptureMode, Command, ErrorCode, Event,
    ProtocolError,
};
use crate::resample::TARGET_RATE;
use crate::segment::rms;
use crate::speak::{Emit, Note, Speech};
use crate::worker::{worker, Job, Reply};
use crate::PROTOCOL_VERSION;
#[path = "live.rs"]
mod live;

/// Threads handed to the model when neither the command line nor `load` names a count.
pub const DEFAULT_THREADS: u32 = 2;

/// A command line the sidecar cannot start with. `main` maps every one of these to exit code 2.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum ArgError {
    #[error("--num-threads needs a whole number of at least 1, got `{0}`")]
    BadThreads(String),
    #[error("--num-threads needs a value")]
    MissingValue,
    #[error("unknown argument `{0}`")]
    Unknown(String),
}

/// Reads `--num-threads=N` (or `--num-threads N`) from the arguments after the program name.
pub fn parse_args<I: IntoIterator<Item = String>>(args: I) -> Result<u32, ArgError> {
    let mut threads = DEFAULT_THREADS;
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let value = if let Some(value) = arg.strip_prefix("--num-threads=") {
            value.to_owned()
        } else if arg == "--num-threads" {
            args.next().ok_or(ArgError::MissingValue)?
        } else {
            return Err(ArgError::Unknown(arg));
        };
        threads = value
            .parse::<u32>()
            .ok()
            .filter(|n| *n > 0)
            .ok_or(ArgError::BadThreads(value))?;
    }
    Ok(threads)
}

/// Tunables the loop reads; tests shorten the level interval.
#[derive(Debug, Clone, Copy)]
pub struct Settings {
    /// Used when a `load` command carries `threads: 0`.
    pub default_threads: u32,
    pub level_interval: Duration,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            default_threads: DEFAULT_THREADS,
            level_interval: Duration::from_millis(100),
        }
    }
}

/// Why the loop ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// `shutdown` or end of input.
    Clean,
    /// The recogniser panicked; its in-memory state is unusable.
    EngineCrashed,
}

impl Outcome {
    pub fn exit_code(self) -> u8 {
        match self {
            Outcome::Clean => 0,
            Outcome::EngineCrashed => 1,
        }
    }
}

fn audio_ms(samples: usize) -> u64 {
    samples as u64 * 1000 / u64::from(TARGET_RATE)
}

#[path = "recording.rs"]
mod recording;
use recording::Recording;

struct Session<C, O, L> {
    capture: C,
    out: O,
    log: L,
    jobs: Sender<Job>,
    /// Highest take the worker must not run segments for.
    cancelled: Arc<AtomicU64>,
    speech: Option<Speech>,
    live: live::Live,
    next_take: u64,
    settings: Settings,
    recording: Option<Recording>,
    next_level: Instant,
    /// Version of the newest command, which every reply is written in so a version 1 host never
    /// sees a version 2 line.
    version: u32,
}

/// `run_with_speech` without spoken replies: `loadTts`, `speak` and `speakStop` are answered with
/// an error, which is what a version 1 session expects of a build that cannot speak.
pub fn run<R, C, I, O, L>(
    settings: Settings,
    make_recognizer: impl FnOnce() -> Result<R, EngineError> + Send + 'static,
    capture: C,
    input: I,
    output: O,
    log: L,
) -> io::Result<Outcome>
where
    R: Recognizer + 'static,
    C: Capture,
    I: BufRead + Send + 'static,
    O: Write,
    L: Write,
{
    run_with_speech(
        settings,
        make_recognizer,
        None::<fn(Emit, Note) -> io::Result<Speech>>,
        capture,
        input,
        output,
        log,
    )
}

/// Runs the command loop until `shutdown`, end of `input`, or a recogniser crash. The recogniser is
/// built on its own thread by `make_recognizer`, so it need not be `Send`. `make_speech` receives
/// the callbacks that route the speech worker's events and log lines through this loop, the only
/// writer of `output` and `log`; if it fails, speech commands are answered with an error. Log lines
/// carry counts and timings only, never audio or text.
pub fn run_with_speech<R, C, I, O, L>(
    settings: Settings,
    make_recognizer: impl FnOnce() -> Result<R, EngineError> + Send + 'static,
    make_speech: Option<impl FnOnce(Emit, Note) -> io::Result<Speech>>,
    capture: C,
    input: I,
    output: O,
    log: L,
) -> io::Result<Outcome>
where
    R: Recognizer + 'static,
    C: Capture,
    I: BufRead + Send + 'static,
    O: Write,
    L: Write,
{
    let (messages, inbox) = mpsc::channel();
    let (jobs, job_queue) = mpsc::channel();
    let cancelled = Arc::new(AtomicU64::new(0));
    let reader_messages = messages.clone();
    thread::spawn(move || read_commands(input, reader_messages));
    thread::spawn({
        let cancelled = Arc::clone(&cancelled);
        let messages = messages.clone();
        move || {
            worker(make_recognizer, job_queue, cancelled, move |reply| {
                messages.send(Msg::Worker(reply)).is_ok()
            });
        }
    });
    let speech = make_speech.map(|make| {
        let events = messages.clone();
        let notes = messages;
        make(
            Arc::new(move |event| {
                let _ = events.send(Msg::Speech(event));
            }),
            Arc::new(move |text| {
                let _ = notes.send(Msg::Note(text.to_owned()));
            }),
        )
    });
    let mut session = Session {
        capture,
        out: output,
        log,
        jobs,
        cancelled,
        speech: None,
        next_take: 1,
        settings,
        recording: None,
        next_level: Instant::now(),
        live: live::Live::default(),
        version: PROTOCOL_VERSION,
    };
    match speech {
        Some(Ok(speech)) => session.speech = Some(speech),
        Some(Err(e)) => session.note(format_args!("speech worker failed to start: {e}")),
        None => {}
    }
    session.event_loop(&inbox)
}

impl<C: Capture, O: Write, L: Write> Session<C, O, L> {
    fn event_loop(&mut self, inbox: &Receiver<Msg>) -> io::Result<Outcome> {
        loop {
            let received = if self.polling() {
                let wait = self.next_wake().saturating_duration_since(Instant::now());
                match inbox.recv_timeout(wait) {
                    Ok(msg) => Some(msg),
                    Err(RecvTimeoutError::Timeout) => None,
                    Err(RecvTimeoutError::Disconnected) => return Ok(self.close(Outcome::Clean)),
                }
            } else {
                match inbox.recv() {
                    Ok(msg) => Some(msg),
                    Err(_) => return Ok(self.close(Outcome::Clean)),
                }
            };
            if let Some(msg) = received {
                if let Some(outcome) = self.handle(msg)? {
                    return Ok(outcome);
                }
            }
            if self.recording.is_some() && Instant::now() >= self.next_level {
                self.tick()?;
                self.next_level = Instant::now() + self.settings.level_interval;
            }
            self.live_pump()?;
        }
    }

    fn close(&mut self, outcome: Outcome) -> Outcome {
        self.recording = None;
        // Dropping the speech silences the speaker, drops the queue and the model, and joins.
        self.speech = None;
        self.capture.stop();
        outcome
    }

    fn handle(&mut self, msg: Msg) -> io::Result<Option<Outcome>> {
        match msg {
            Msg::InputClosed => Ok(Some(self.close(Outcome::Clean))),
            Msg::Line(bytes) => self.command(&bytes),
            Msg::OverlongLine => {
                let e = ProtocolError::Malformed(format!(
                    "command line longer than {MAX_LINE_BYTES} bytes"
                ));
                self.error(None, e.code(), e.to_string())?;
                Ok(None)
            }
            Msg::Worker(reply) => self.reply(reply),
            // Speech events are always written at the newest version, so a later version 1
            // command never downgrades them.
            Msg::Speech(event) => {
                self.emit_at(&event, PROTOCOL_VERSION)?;
                Ok(None)
            }
            Msg::Note(text) => {
                self.note(text);
                Ok(None)
            }
        }
    }

    fn command(&mut self, bytes: &[u8]) -> io::Result<Option<Outcome>> {
        let text = String::from_utf8_lossy(bytes);
        if text.trim().is_empty() {
            return Ok(None);
        }
        let command = match decode_versioned::<Command>(&text) {
            Ok((version, command)) => {
                self.version = version;
                command
            }
            Err(e) => {
                self.error(None, e.code(), e.to_string())?;
                return Ok(None);
            }
        };
        let id = command.id();
        match command {
            Command::Load {
                model_dir, threads, ..
            } => {
                let threads = if threads == 0 {
                    self.settings.default_threads
                } else {
                    threads
                };
                return self.submit(
                    id,
                    Job::Load {
                        id,
                        dir: model_dir.into(),
                        threads,
                    },
                );
            }
            Command::Start {
                device_id, capture, ..
            } => self.start(id, device_id.as_deref(), capture)?,
            Command::Stop { .. } if self.live.capturing() => self.live_stop()?,
            Command::Stop { .. } => return self.stop(id),
            // Only a live recording is cancelled; a take already stopped still delivers its transcript.
            Command::Cancel { .. } => {
                if let Some(recording) = self.recording.take() {
                    self.capture.stop();
                    self.abandon(recording.take);
                    self.note("recording cancelled");
                }
            }
            Command::Devices { .. } => match self.capture.devices() {
                Ok(list) => self.emit(&Event::Devices { id, list })?,
                Err(e) => self.error(Some(id), e.code, e.message)?,
            },
            Command::Shutdown { .. } => return Ok(Some(self.close(Outcome::Clean))),
            Command::LoadTts {
                dir, clip, threads, ..
            } => {
                let threads = if threads == 0 {
                    self.settings.default_threads
                } else {
                    threads
                };
                self.speech_command(id, |speech| {
                    speech.load(id, dir.into(), clip.into(), threads)
                })?;
            }
            // A recording and speech never overlap, so the speaker cannot leak into the take.
            Command::Speak { .. } if self.recording.is_some() => {
                self.error(Some(id), ErrorCode::Busy, "a recording is in progress")?
            }
            Command::Speak {
                reply_id,
                index,
                text,
                ..
            } => self.speech_command(id, |speech| speech.speak(id, reply_id, index, text))?,
            Command::SpeakStop { .. } => self.speech_command(id, Speech::stop)?,
            Command::PlayAudio { .. } if self.recording.is_some() => {
                self.error(Some(id), ErrorCode::Busy, "a recording is in progress")?
            }
            Command::PlayAudio {
                reply_id,
                index,
                sample_rate,
                seq,
                last,
                pcm,
                ..
            } => {
                let played = match (decode_pcm16(&pcm), self.speech.as_mut()) {
                    (Err(message), _) => Err(message),
                    (Ok(_), None) => Err("spoken replies are not available".to_owned()),
                    (Ok(samples), Some(speech)) => {
                        speech.play_audio(id, reply_id, index, sample_rate, seq, last, samples)
                    }
                };
                if let Err(message) = played {
                    self.error(Some(id), ErrorCode::Internal, message)?;
                }
            }
            live => self.live_command(live)?,
        }
        Ok(None)
    }

    fn speech_command(&mut self, id: u64, run: impl FnOnce(&Speech)) -> io::Result<()> {
        match &self.speech {
            Some(speech) => {
                run(speech);
                Ok(())
            }
            None => self.error(
                Some(id),
                ErrorCode::Internal,
                "spoken replies are not available",
            ),
        }
    }

    fn start(&mut self, id: u64, device_id: Option<&str>, capture: CaptureMode) -> io::Result<()> {
        if self.recording.is_some() || self.live.capturing() {
            return self.error(
                Some(id),
                ErrorCode::Busy,
                "a recording is already in progress",
            );
        }
        if self.speech.as_ref().is_some_and(Speech::is_active) {
            return self.error(Some(id), ErrorCode::Busy, "speech is playing");
        }
        match self.capture.start(device_id) {
            Ok(()) => {
                self.recording = Some(Recording::new(self.next_take, capture));
                self.next_take += 1;
                self.next_level = Instant::now() + self.settings.level_interval;
                self.note("recording started");
                Ok(())
            }
            Err(e) => self.error(Some(id), e.code, e.message),
        }
    }

    fn stop(&mut self, id: u64) -> io::Result<Option<Outcome>> {
        let Some(mut recording) = self.recording.take() else {
            self.error(Some(id), ErrorCode::Internal, "no recording in progress")?;
            return Ok(None);
        };
        let tail = self.capture.stop();
        let (_, closed) = recording.absorb(&tail);
        let take = recording.take;
        self.queue(take, closed);
        if recording.disconnected {
            self.abandon(take);
            self.error(
                Some(id),
                ErrorCode::MicDisconnected,
                "the microphone was disconnected",
            )?;
            return Ok(None);
        }
        if recording.reported_silent && !recording.heard_sound {
            self.abandon(take);
            self.error(
                Some(id),
                ErrorCode::MicSilent,
                "the microphone delivered only silence",
            )?;
            return Ok(None);
        }
        let audio_ms = audio_ms(recording.total_samples);
        self.note(format_args!(
            "recording stopped after {audio_ms} ms of audio"
        ));
        if recording.keeps_clip() {
            for event in recording.clip_events(id) {
                self.emit_at(&event, PROTOCOL_VERSION)?;
            }
            return Ok(None);
        }
        self.submit(
            id,
            Job::Finish {
                id,
                take,
                tail: recording.segmenter.finish(),
                audio_ms,
            },
        )
    }

    /// Queues closed phrases for transcription while the key is still held.
    fn queue(&mut self, take: u64, segments: Vec<Vec<f32>>) {
        for samples in segments {
            self.note(format_args!(
                "phrase of {} ms queued",
                audio_ms(samples.len())
            ));
            // A send fails only after the worker has exited, and it reports a crash first.
            let _ = self.jobs.send(Job::Segment { take, samples });
        }
    }

    /// Tells the worker to skip what it has not yet run of `take`.
    fn abandon(&self, take: u64) {
        self.cancelled.fetch_max(take, Ordering::Release);
    }

    fn submit(&mut self, id: u64, job: Job) -> io::Result<Option<Outcome>> {
        if self.jobs.send(job).is_ok() {
            return Ok(None);
        }
        self.error(Some(id), ErrorCode::Internal, "the speech engine stopped")?;
        Ok(Some(self.close(Outcome::EngineCrashed)))
    }

    fn reply(&mut self, reply: Reply) -> io::Result<Option<Outcome>> {
        match reply {
            Reply::Loaded(id, Ok(info)) => {
                self.note(format_args!("model loaded in {} ms", info.load_ms));
                self.emit(&Event::Ready {
                    id,
                    load_ms: info.load_ms,
                })?;
            }
            Reply::Transcribed {
                id,
                audio_ms,
                result: Ok(transcript),
            } => {
                self.note(format_args!(
                    "transcribed {audio_ms} ms of audio in {} ms",
                    transcript.infer_ms
                ));
                self.emit(&Event::Transcript {
                    id,
                    text: transcript.text,
                    audio_ms,
                    infer_ms: transcript.infer_ms,
                })?;
            }
            Reply::Loaded(id, Err(e))
            | Reply::Transcribed {
                id, result: Err(e), ..
            } => {
                self.error(Some(id), e.code, e.message)?;
            }
            Reply::Crashed(id) => {
                self.error(id, ErrorCode::Internal, "the speech engine crashed")?;
                return Ok(Some(self.close(Outcome::EngineCrashed)));
            }
        }
        Ok(None)
    }

    /// Pulls what the device has produced since the last tick and reports its level.
    fn tick(&mut self) -> io::Result<()> {
        let Some(recording) = self.recording.as_mut() else {
            return Ok(());
        };
        if recording.disconnected {
            return Ok(());
        }
        match self.capture.drain() {
            Ok(chunk) => {
                let (silent, closed) = recording.absorb(&chunk);
                let take = recording.take;
                self.queue(take, closed);
                self.emit(&Event::Level { rms: rms(&chunk) })?;
                if silent {
                    self.error(
                        None,
                        ErrorCode::MicSilent,
                        "the microphone delivered only silence",
                    )?;
                }
                Ok(())
            }
            Err(e) => {
                recording.disconnected = true;
                self.error(None, e.code, e.message)
            }
        }
    }

    fn error(
        &mut self,
        id: Option<u64>,
        code: ErrorCode,
        message: impl Into<String>,
    ) -> io::Result<()> {
        self.emit(&Event::Error {
            id,
            code,
            message: message.into(),
        })
    }

    fn emit(&mut self, event: &Event) -> io::Result<()> {
        self.emit_at(event, self.version)
    }

    fn emit_at(&mut self, event: &Event, version: u32) -> io::Result<()> {
        let line = encode_line_at(event, version).map_err(|e| io::Error::other(e.to_string()))?;
        self.out.write_all(line.as_bytes())?;
        self.out.flush()
    }

    fn note(&mut self, text: impl Display) {
        // A closed stderr must not stop dictation.
        let _ = writeln!(self.log, "refract-voice: {text}");
    }
}

#[cfg(test)]
#[path = "session.test.rs"]
mod tests;

#[cfg(test)]
#[path = "session_speech.test.rs"]
mod speech_tests;

#[cfg(test)]
#[path = "session_audio.test.rs"]
mod audio_tests;

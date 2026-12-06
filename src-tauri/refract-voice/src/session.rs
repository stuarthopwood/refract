//! The sidecar's command loop. The loop thread owns the microphone and stdout. The recogniser lives
//! on its own thread, so a `start` that arrives while the model is still loading begins recording
//! at once and the audio waits in the job queue behind the load.

use std::fmt::Display;
use std::io::{self, BufRead, Write};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread;
use std::time::{Duration, Instant};

use thiserror::Error;

use crate::capture::Capture;
use crate::engine::{EngineError, LoadInfo, Recognizer, Transcript};
use crate::protocol::{decode_line, encode_line, Command, ErrorCode, Event};
use crate::resample::TARGET_RATE;
use crate::silence::SilenceDetector;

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

enum Job {
    Load {
        id: u64,
        dir: PathBuf,
        threads: u32,
    },
    Transcribe {
        id: u64,
        samples: Vec<f32>,
        audio_ms: u64,
    },
}

impl Job {
    fn id(&self) -> u64 {
        match self {
            Job::Load { id, .. } | Job::Transcribe { id, .. } => *id,
        }
    }
}

enum Reply {
    Loaded(u64, Result<LoadInfo, EngineError>),
    Transcribed {
        id: u64,
        audio_ms: u64,
        result: Result<Transcript, EngineError>,
    },
    Crashed(u64),
}

enum Msg {
    Line(Vec<u8>),
    InputClosed,
    Worker(Reply),
}

fn copy_error(error: &EngineError) -> EngineError {
    EngineError::new(error.code, error.message.clone())
}

fn run_job<R: Recognizer>(recognizer: &mut Result<R, EngineError>, job: Job) -> Reply {
    match (job, recognizer) {
        (Job::Load { id, dir, threads }, Ok(r)) => Reply::Loaded(id, r.load(&dir, threads)),
        (Job::Load { id, .. }, Err(e)) => Reply::Loaded(id, Err(copy_error(e))),
        (
            Job::Transcribe {
                id,
                samples,
                audio_ms,
            },
            Ok(r),
        ) => Reply::Transcribed {
            id,
            audio_ms,
            result: r.transcribe(&samples),
        },
        (Job::Transcribe { id, audio_ms, .. }, Err(e)) => Reply::Transcribed {
            id,
            audio_ms,
            result: Err(copy_error(e)),
        },
    }
}

fn worker<R: Recognizer>(
    make: impl FnOnce() -> Result<R, EngineError>,
    jobs: Receiver<Job>,
    replies: Sender<Msg>,
) {
    let mut recognizer = make();
    for job in jobs {
        let id = job.id();
        let reply = catch_unwind(AssertUnwindSafe(|| run_job(&mut recognizer, job)))
            .unwrap_or(Reply::Crashed(id));
        let crashed = matches!(reply, Reply::Crashed(_));
        if replies.send(Msg::Worker(reply)).is_err() || crashed {
            return;
        }
    }
}

fn read_commands(mut input: impl BufRead, messages: Sender<Msg>) {
    let mut line = Vec::new();
    loop {
        match input.read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                if messages.send(Msg::Line(std::mem::take(&mut line))).is_err() {
                    return;
                }
            }
        }
    }
    let _ = messages.send(Msg::InputClosed);
}

fn rms(chunk: &[f32]) -> f32 {
    if chunk.is_empty() {
        return 0.0;
    }
    (chunk.iter().map(|s| s * s).sum::<f32>() / chunk.len() as f32).sqrt()
}

fn audio_ms(samples: usize) -> u64 {
    samples as u64 * 1000 / u64::from(TARGET_RATE)
}

struct Recording {
    samples: Vec<f32>,
    silence: SilenceDetector,
    heard_sound: bool,
    reported_silent: bool,
    disconnected: bool,
}

impl Recording {
    fn new() -> Self {
        Self {
            samples: Vec::new(),
            silence: SilenceDetector::new(),
            heard_sound: false,
            reported_silent: false,
            disconnected: false,
        }
    }

    /// Keeps `chunk` and returns whether it completed a second of digital silence.
    fn absorb(&mut self, chunk: &[f32]) -> bool {
        self.heard_sound |= chunk.iter().any(|s| *s != 0.0);
        let tripped = self.silence.feed(chunk);
        self.reported_silent |= tripped;
        self.samples.extend_from_slice(chunk);
        tripped
    }
}

struct Session<C, O, L> {
    capture: C,
    out: O,
    log: L,
    jobs: Sender<Job>,
    settings: Settings,
    recording: Option<Recording>,
    next_level: Instant,
}

/// Runs the command loop until `shutdown`, end of `input`, or a recogniser crash. The recogniser is
/// built on its own thread by `make_recognizer`, so it need not be `Send`. Log lines carry counts
/// and timings only, never audio or text.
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
    let (messages, inbox) = mpsc::channel();
    let (jobs, job_queue) = mpsc::channel();
    let reader_messages = messages.clone();
    thread::spawn(move || read_commands(input, reader_messages));
    thread::spawn(move || worker(make_recognizer, job_queue, messages));
    let mut session = Session {
        capture,
        out: output,
        log,
        jobs,
        settings,
        recording: None,
        next_level: Instant::now(),
    };
    session.event_loop(&inbox)
}

impl<C: Capture, O: Write, L: Write> Session<C, O, L> {
    fn event_loop(&mut self, inbox: &Receiver<Msg>) -> io::Result<Outcome> {
        loop {
            let received = if self.recording.is_some() {
                let wait = self.next_level.saturating_duration_since(Instant::now());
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
        }
    }

    fn close(&mut self, outcome: Outcome) -> Outcome {
        self.recording = None;
        self.capture.stop();
        outcome
    }

    fn handle(&mut self, msg: Msg) -> io::Result<Option<Outcome>> {
        match msg {
            Msg::InputClosed => Ok(Some(self.close(Outcome::Clean))),
            Msg::Line(bytes) => self.command(&bytes),
            Msg::Worker(reply) => self.reply(reply),
        }
    }

    fn command(&mut self, bytes: &[u8]) -> io::Result<Option<Outcome>> {
        let text = String::from_utf8_lossy(bytes);
        if text.trim().is_empty() {
            return Ok(None);
        }
        let command = match decode_line::<Command>(&text) {
            Ok(command) => command,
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
                return self.submit(Job::Load {
                    id,
                    dir: model_dir.into(),
                    threads,
                });
            }
            Command::Start { device_id, .. } => self.start(id, device_id.as_deref())?,
            Command::Stop { .. } => return self.stop(id),
            Command::Cancel { .. } => {
                if self.recording.take().is_some() {
                    self.capture.stop();
                    self.note("recording cancelled");
                }
            }
            Command::Devices { .. } => match self.capture.devices() {
                Ok(list) => self.emit(&Event::Devices { id, list })?,
                Err(e) => self.error(Some(id), e.code, e.message)?,
            },
            Command::Shutdown { .. } => return Ok(Some(self.close(Outcome::Clean))),
        }
        Ok(None)
    }

    fn start(&mut self, id: u64, device_id: Option<&str>) -> io::Result<()> {
        if self.recording.is_some() {
            return self.error(
                Some(id),
                ErrorCode::Busy,
                "a recording is already in progress",
            );
        }
        match self.capture.start(device_id) {
            Ok(()) => {
                self.recording = Some(Recording::new());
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
        recording.absorb(&tail);
        if recording.disconnected {
            self.error(
                Some(id),
                ErrorCode::MicDisconnected,
                "the microphone was disconnected",
            )?;
            return Ok(None);
        }
        if recording.reported_silent && !recording.heard_sound {
            self.error(
                Some(id),
                ErrorCode::MicSilent,
                "the microphone delivered only silence",
            )?;
            return Ok(None);
        }
        let audio_ms = audio_ms(recording.samples.len());
        self.note(format_args!(
            "recording stopped after {audio_ms} ms of audio"
        ));
        self.submit(Job::Transcribe {
            id,
            samples: recording.samples,
            audio_ms,
        })
    }

    fn submit(&mut self, job: Job) -> io::Result<Option<Outcome>> {
        let id = job.id();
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
                self.error(Some(id), ErrorCode::Internal, "the speech engine crashed")?;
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
                let silent = recording.absorb(&chunk);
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
        let line = encode_line(event).map_err(|e| io::Error::other(e.to_string()))?;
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

//! The recogniser's own thread. A `start` that arrives while the model is still loading begins
//! recording at once and the audio waits in the job queue behind the load. Segments of a take are
//! transcribed as they close; the take's one reply comes when its `Finish` job runs.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::Receiver;
use std::sync::Arc;

use crate::engine::{EngineError, LoadInfo, Recognizer, Transcript};

pub(crate) enum Job {
    Load {
        id: u64,
        dir: PathBuf,
        threads: u32,
    },
    /// A phrase closed while the key was held. Produces no reply.
    Segment {
        take: u64,
        samples: Vec<f32>,
    },
    /// Key released: transcribe the tail and answer `stop`, `id`, with every segment joined.
    Finish {
        id: u64,
        take: u64,
        tail: Vec<f32>,
        audio_ms: u64,
    },
}

impl Job {
    /// The command a crash while running this job should be reported against; a segment belongs
    /// to a recording that has no `stop` yet.
    fn id(&self) -> Option<u64> {
        match self {
            Job::Load { id, .. } | Job::Finish { id, .. } => Some(*id),
            Job::Segment { .. } => None,
        }
    }
}

pub(crate) enum Reply {
    Loaded(u64, Result<LoadInfo, EngineError>),
    Transcribed {
        id: u64,
        audio_ms: u64,
        result: Result<Transcript, EngineError>,
    },
    Crashed(Option<u64>),
}

fn copy_error(error: &EngineError) -> EngineError {
    EngineError::new(error.code, error.message.clone())
}

/// What the recogniser has produced so far for one take. Takes run in order, so a job from a new
/// take means the previous one was answered or abandoned.
#[derive(Default)]
struct Take {
    number: u64,
    segments: usize,
    texts: Vec<String>,
    infer_ms: u64,
    error: Option<EngineError>,
}

impl Take {
    fn begin(&mut self, number: u64) {
        if self.number != number {
            *self = Take {
                number,
                ..Take::default()
            };
        }
    }

    /// Transcribes `samples` into this take. After a failure the rest of the take is skipped,
    /// because its one reply is that failure.
    fn add<R: Recognizer>(&mut self, recognizer: &mut Result<R, EngineError>, samples: &[f32]) {
        if self.error.is_some() {
            return;
        }
        self.segments += 1;
        let result = match recognizer {
            Ok(r) => r.transcribe(samples),
            Err(e) => Err(copy_error(e)),
        };
        match result {
            Ok(transcript) => {
                self.infer_ms += transcript.infer_ms;
                let text = transcript.text.trim();
                if !text.is_empty() {
                    self.texts.push(text.to_owned());
                }
            }
            Err(e) => self.error = Some(e),
        }
    }

    fn into_result(self) -> Result<Transcript, EngineError> {
        match self.error {
            Some(e) => Err(e),
            None => Ok(Transcript {
                text: self.texts.join(" "),
                infer_ms: self.infer_ms,
            }),
        }
    }
}

fn run_job<R: Recognizer>(
    recognizer: &mut Result<R, EngineError>,
    job: Job,
    take: &mut Take,
    cancelled: &AtomicU64,
) -> Option<Reply> {
    match job {
        Job::Load { id, dir, threads } => Some(Reply::Loaded(
            id,
            match recognizer {
                Ok(r) => r.load(&dir, threads),
                Err(e) => Err(copy_error(e)),
            },
        )),
        Job::Segment {
            take: number,
            samples,
        } => {
            if number > cancelled.load(Ordering::Acquire) {
                take.begin(number);
                take.add(recognizer, &samples);
            }
            None
        }
        Job::Finish {
            id,
            take: number,
            tail,
            audio_ms,
        } => {
            take.begin(number);
            // An empty tail is skipped only when segments already carried the audio.
            if !tail.is_empty() || take.segments == 0 {
                take.add(recognizer, &tail);
            }
            let result = std::mem::take(take).into_result();
            Some(Reply::Transcribed {
                id,
                audio_ms,
                result,
            })
        }
    }
}

/// Builds the recogniser, then runs jobs until the queue closes, `reply` reports the session gone,
/// or a job panics. Segments of a take numbered at or below `cancelled` are dropped unrun.
pub(crate) fn worker<R: Recognizer>(
    make: impl FnOnce() -> Result<R, EngineError>,
    jobs: Receiver<Job>,
    cancelled: Arc<AtomicU64>,
    mut reply: impl FnMut(Reply) -> bool,
) {
    let mut recognizer = make();
    let mut take = Take::default();
    for job in jobs {
        let id = job.id();
        let outcome = catch_unwind(AssertUnwindSafe(|| {
            run_job(&mut recognizer, job, &mut take, &cancelled)
        }));
        let (message, crashed) = match outcome {
            Ok(Some(message)) => (message, false),
            Ok(None) => continue,
            Err(_) => (Reply::Crashed(id), true),
        };
        if !reply(message) || crashed {
            return;
        }
    }
}

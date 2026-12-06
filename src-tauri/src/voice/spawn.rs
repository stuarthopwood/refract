//! How the manager gets a sidecar: a trait so tests hand it an in-memory one.

use std::path::PathBuf;
use std::sync::Arc;

use tokio::io::AsyncWrite;
use tokio::sync::mpsc::UnboundedReceiver;

use super::error::VoiceError;
use super::sidecar::{spawn_sidecar, DynWriter, SidecarClient, SidecarEvent};

/// Two threads were measured as fast enough without starving the agents (ADR 0022).
pub const SIDECAR_THREADS: u32 = 2;

/// A started sidecar: dropping `guard` kills the process.
pub struct Launched<W> {
    pub client: SidecarClient<W>,
    pub events: UnboundedReceiver<SidecarEvent>,
    pub guard: Box<dyn Send>,
}

pub trait Spawner: Send + Sync + 'static {
    type Writer: AsyncWrite + Unpin + Send + 'static;

    fn spawn(&self) -> Result<Launched<Self::Writer>, VoiceError>;
}

/// Starts the bundled `refract-voice` executable.
pub struct ProcessSpawner {
    path: PathBuf,
}

impl ProcessSpawner {
    /// The bundler places an external binary beside the app's own executable.
    pub fn beside_current_exe() -> std::io::Result<Self> {
        let exe = std::env::current_exe()?;
        let dir = exe.parent().ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "the executable has no folder")
        })?;
        Ok(Self {
            path: dir.join(format!("refract-voice{}", std::env::consts::EXE_SUFFIX)),
        })
    }
}

impl Spawner for ProcessSpawner {
    type Writer = DynWriter;

    fn spawn(&self) -> Result<Launched<DynWriter>, VoiceError> {
        let (client, events, child) = spawn_sidecar(&self.path, SIDECAR_THREADS)?.into_parts();
        Ok(Launched {
            client,
            events,
            guard: Box::new(child),
        })
    }
}

type SpawnFn = dyn Fn() -> Result<Launched<DynWriter>, VoiceError> + Send + Sync;

/// Lets the IPC layer pick the real process or a test fake while the manager keeps a single type.
pub struct ClosureSpawner(Arc<SpawnFn>);

impl ClosureSpawner {
    pub fn new(
        spawn: impl Fn() -> Result<Launched<DynWriter>, VoiceError> + Send + Sync + 'static,
    ) -> Self {
        Self(Arc::new(spawn))
    }

    /// Looks the executable up on each spawn, so a missing one fails the recording, not startup.
    pub fn process() -> Self {
        Self::new(|| {
            ProcessSpawner::beside_current_exe()
                .map_err(|err| {
                    VoiceError::Internal(format!("could not locate the speech sidecar: {err}"))
                })?
                .spawn()
        })
    }
}

impl Spawner for ClosureSpawner {
    type Writer = DynWriter;

    fn spawn(&self) -> Result<Launched<DynWriter>, VoiceError> {
        (self.0)()
    }
}

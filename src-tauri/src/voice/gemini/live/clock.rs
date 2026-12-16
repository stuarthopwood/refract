// Time source for the Live session. Keepalive, resume backoff and the delegate timeout read it, so
// tests drive minutes of session time without waiting.
use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

/// A boxed, sendable future, the shape every async Live collaborator trait returns.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// A monotonic clock that can also sleep.
pub trait Clock: Send + Sync {
    /// Time since this clock started; never goes backwards.
    fn now(&self) -> Duration;
    /// Resolves once `duration` has passed on this clock.
    fn sleep(&self, duration: Duration) -> BoxFuture<'_, ()>;
}

/// The real clock, backed by tokio's timer.
pub struct SystemClock {
    start: tokio::time::Instant,
}

impl SystemClock {
    /// Starts counting from now.
    pub fn new() -> Self {
        Self {
            start: tokio::time::Instant::now(),
        }
    }
}

impl Default for SystemClock {
    fn default() -> Self {
        Self::new()
    }
}

impl Clock for SystemClock {
    fn now(&self) -> Duration {
        self.start.elapsed()
    }

    fn sleep(&self, duration: Duration) -> BoxFuture<'_, ()> {
        Box::pin(tokio::time::sleep(duration))
    }
}

#[cfg(test)]
pub use fake::FakeClock;

#[cfg(test)]
mod fake {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use tokio::sync::oneshot;

    use super::{BoxFuture, Clock};

    struct State {
        now: Duration,
        sleepers: Vec<(Duration, oneshot::Sender<()>)>,
    }

    /// A clock that only moves when a test calls `advance`; clones share one timeline.
    #[derive(Clone)]
    pub struct FakeClock {
        state: Arc<Mutex<State>>,
    }

    impl FakeClock {
        /// Starts at zero with no sleepers.
        pub fn new() -> Self {
            Self {
                state: Arc::new(Mutex::new(State {
                    now: Duration::ZERO,
                    sleepers: Vec::new(),
                })),
            }
        }

        /// Moves time forward and wakes every sleeper whose deadline has been reached.
        pub fn advance(&self, by: Duration) {
            let mut state = self.state.lock().unwrap();
            state.now += by;
            let now = state.now;
            let (due, waiting): (Vec<_>, Vec<_>) = std::mem::take(&mut state.sleepers)
                .into_iter()
                .partition(|(deadline, _)| *deadline <= now);
            state.sleepers = waiting;
            drop(state);
            for (_, wake) in due {
                let _ = wake.send(());
            }
        }

        /// How many `sleep` calls are still waiting.
        pub fn sleepers(&self) -> usize {
            self.state.lock().unwrap().sleepers.len()
        }
    }

    impl Default for FakeClock {
        fn default() -> Self {
            Self::new()
        }
    }

    impl Clock for FakeClock {
        fn now(&self) -> Duration {
            self.state.lock().unwrap().now
        }

        fn sleep(&self, duration: Duration) -> BoxFuture<'_, ()> {
            let (wake, woken) = oneshot::channel();
            let mut state = self.state.lock().unwrap();
            if duration.is_zero() {
                let _ = wake.send(());
            } else {
                let deadline = state.now + duration;
                state.sleepers.push((deadline, wake));
            }
            Box::pin(async move {
                let _ = woken.await;
            })
        }
    }
}

#[cfg(test)]
#[path = "clock.test.rs"]
mod tests;

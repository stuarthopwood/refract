// What the alarm scheduler remembers about scheduled sends between passes: the runs a send task has
// claimed, the turns handed over whose stamp is not on disk yet, and the runs a pass left waiting
// behind a send that was still out. A claim lives in a `SendGuard`, so it is released when the task
// ends however it ends (done, panicked or aborted), and releasing wakes the scheduler.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};

use tokio::sync::Notify;

use super::run_sink::RunOutcome;

/// Session, checklist, step and instant of one scheduled run.
pub type RunKey = (String, String, String, i64);

/// A step and the instant its run waited for: what a Session's held runs are keyed by.
pub type HeldRun = (String, i64);

#[derive(Default)]
struct Book {
    /// Scheduled turns already handed over whose stamp is not on disk yet, so a retry never sends one twice.
    dispatched: HashMap<RunKey, RunOutcome>,
    /// Runs a send task is working through, so a later pass neither repeats them nor starts
    /// another send in the same Session while they are out.
    sending: HashSet<RunKey>,
    /// Per Session, the runs that came due while one of its sends was out. They are sent when the
    /// claim frees, however late that is.
    held: HashMap<String, HashSet<HeldRun>>,
}

/// Shared by the store, the scheduler and its send tasks.
#[derive(Clone)]
pub struct SendClaims {
    book: Arc<Mutex<Book>>,
    /// The store's change signal: a freed claim means a pass may now send.
    wake: Arc<Notify>,
}

/// Claims a Session's ripe runs for one send task; dropping it frees them and wakes the scheduler.
pub struct SendGuard {
    claims: SendClaims,
    keys: Vec<RunKey>,
}

impl SendClaims {
    pub fn new(wake: Arc<Notify>) -> Self {
        Self {
            book: Arc::default(),
            wake,
        }
    }

    fn book(&self) -> MutexGuard<'_, Book> {
        self.book.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The outcome of a scheduled turn that went out but was not stamped.
    pub fn unstamped(&self, key: &RunKey) -> Option<RunOutcome> {
        self.book().dispatched.get(key).copied()
    }

    /// Records a handed-over turn until its stamp is written (`settled`).
    pub fn note_unstamped(&self, key: RunKey, outcome: RunOutcome) {
        self.book().dispatched.insert(key, outcome);
    }

    pub fn settled(&self, key: &RunKey) {
        self.book().dispatched.remove(key);
    }

    /// Claims the runs for one send task. `None`, claiming nothing, when any run of that Session
    /// is still out, so its sends stay in order and one at a time.
    pub fn begin(&self, keys: Vec<RunKey>) -> Option<SendGuard> {
        let mut book = self.book();
        let busy = keys
            .iter()
            .any(|key| book.sending.iter().any(|out| out.0 == key.0));
        if busy {
            return None;
        }
        book.sending.extend(keys.iter().cloned());
        Some(SendGuard {
            claims: self.clone(),
            keys,
        })
    }

    /// Whether a send is out in the Session.
    pub fn is_busy(&self, session: &str) -> bool {
        self.book().sending.iter().any(|key| key.0 == session)
    }

    /// Notes runs that came due while a send was out, to be sent once it is over.
    pub fn hold(&self, session: &str, runs: impl IntoIterator<Item = HeldRun>) {
        self.book()
            .held
            .entry(session.to_string())
            .or_default()
            .extend(runs);
    }

    pub fn held(&self, session: &str) -> HashSet<HeldRun> {
        self.book().held.get(session).cloned().unwrap_or_default()
    }

    /// Forgets the Session's held runs once a pass has planned them.
    pub fn clear_held(&self, session: &str) {
        self.book().held.remove(session);
    }
}

impl Drop for SendGuard {
    fn drop(&mut self) {
        let mut book = self.claims.book();
        for key in &self.keys {
            book.sending.remove(key);
        }
        drop(book);
        self.claims.wake.notify_one();
    }
}

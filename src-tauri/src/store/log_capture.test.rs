// One capture logger for the whole test process: `log` accepts a single global logger, so every test
// that reads log lines goes through here instead of installing its own.
use std::sync::{Mutex, MutexGuard, Once, PoisonError};

struct Capture(Mutex<Vec<String>>);

impl log::Log for Capture {
    fn enabled(&self, _: &log::Metadata) -> bool {
        true
    }

    fn log(&self, record: &log::Record) {
        lines().push(record.args().to_string());
    }

    fn flush(&self) {}
}

static CAPTURED: Capture = Capture(Mutex::new(Vec::new()));
static INSTALL: Once = Once::new();

fn lines() -> MutexGuard<'static, Vec<String>> {
    CAPTURED.0.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A position in the process-wide log; `lines` returns only what was logged after it was taken.
pub(crate) struct Cursor(usize);

/// Installs the logger on first use (a second logger in this process is a bug, so it panics) and
/// returns a cursor at the current end of the log. Take it before the act under test.
pub(crate) fn cursor() -> Cursor {
    INSTALL.call_once(|| {
        log::set_logger(&CAPTURED).expect("no other test installs a logger");
        log::set_max_level(log::LevelFilter::Trace);
    });
    Cursor(lines().len())
}

impl Cursor {
    /// Lines logged since the cursor was taken. Parallel tests may add lines, so assert on a line
    /// you expect before asserting that a marker is absent.
    pub(crate) fn lines(&self) -> Vec<String> {
        lines()[self.0..].to_vec()
    }
}

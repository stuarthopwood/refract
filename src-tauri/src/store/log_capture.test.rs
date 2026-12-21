// One capture logger for the whole test process: `log` accepts a single global logger, so every test
// that reads log lines goes through here instead of installing its own.
use std::sync::{Mutex, Once, PoisonError};

struct Capture(Mutex<Vec<String>>);

impl log::Log for Capture {
    fn enabled(&self, _: &log::Metadata) -> bool {
        true
    }

    fn log(&self, record: &log::Record) {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(record.args().to_string());
    }

    fn flush(&self) {}
}

static CAPTURED: Capture = Capture(Mutex::new(Vec::new()));
static INSTALL: Once = Once::new();

/// Runs `run` and returns what the whole process logged meanwhile; parallel tests may add lines,
/// so assert on a line you expect rather than on the exact set.
pub(crate) fn capture(run: impl FnOnce()) -> Vec<String> {
    INSTALL.call_once(|| {
        // Another logger already installed means no capture, which the caller's assertion surfaces.
        let _ = log::set_logger(&CAPTURED);
        log::set_max_level(log::LevelFilter::Trace);
    });
    let start = CAPTURED
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .len();
    run();
    CAPTURED.0.lock().unwrap_or_else(PoisonError::into_inner)[start..].to_vec()
}

// Startup phase timestamps (#2341): marks taken while `run()` builds the app, logged once after the
// window shows because the logger plugin does not exist for the earliest phases.

use std::time::{Duration, Instant};

pub struct StartupPhases {
    started: Instant,
    marks: Vec<(&'static str, Duration)>,
}

impl StartupPhases {
    pub fn start() -> Self {
        Self {
            started: Instant::now(),
            marks: Vec::new(),
        }
    }

    pub fn mark(&mut self, phase: &'static str) {
        self.marks.push((phase, self.started.elapsed()));
    }

    /// One line per phase: time since process start, and the gap from the previous phase.
    pub fn lines(&self) -> Vec<String> {
        let mut previous = Duration::ZERO;
        self.marks
            .iter()
            .map(|(phase, at)| {
                let line = format!(
                    "startup: {phase} at +{}ms (phase {}ms)",
                    at.as_millis(),
                    at.saturating_sub(previous).as_millis()
                );
                previous = *at;
                line
            })
            .collect()
    }

    pub fn log(&self) {
        for line in self.lines() {
            log::debug!("{line}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_phase_reports_the_gap_from_the_one_before() {
        let started = Instant::now();
        let phases = StartupPhases {
            started,
            marks: vec![
                ("stores opened", Duration::from_millis(120)),
                ("theme bootstrap done", Duration::from_millis(150)),
            ],
        };
        assert_eq!(
            phases.lines(),
            vec![
                "startup: stores opened at +120ms (phase 120ms)".to_string(),
                "startup: theme bootstrap done at +150ms (phase 30ms)".to_string(),
            ]
        );
    }
}

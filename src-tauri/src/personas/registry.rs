// Per-Project, in-memory registry of reserved and running personas. A first name (with its numeral
// suffix when its tone ran out) is held by at most one entry of a Project at a time.
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use super::task_name;
use super::titles::title_for;
use super::{Persona, Tone};

/// How long a reservation waits for its subagent before the name is freed.
pub const RESERVATION_TTL: Duration = Duration::from_secs(5 * 60);

/// The clock the registry reads, injected so expiry is testable.
pub type Clock = Arc<dyn Fn() -> Instant + Send + Sync>;

/// What one reserved persona is for: the agent type and a short task, so the title fits.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Spec {
    pub agent: Option<String>,
    pub task: Option<String>,
}

#[derive(Debug)]
enum State {
    Reserved { at: Instant },
    Running { session: String },
}

#[derive(Debug)]
struct Entry {
    /// Lower-case first name and numeral suffix: the key a Project keeps unique.
    key: (String, Option<u32>),
    persona: Persona,
    state: State,
}

pub struct PersonaRegistry {
    clock: Clock,
    projects: HashMap<String, Vec<Entry>>,
}

impl PersonaRegistry {
    pub fn new(clock: Clock) -> Self {
        Self {
            clock,
            projects: HashMap::new(),
        }
    }

    /// Holds `count` unique personas for `project`, one per `specs` item (a missing item is a
    /// generic spec). Expired reservations are freed first, and the whole call is atomic: two
    /// Sessions reserving back to back never share a name.
    pub fn reserve(
        &mut self,
        project: &str,
        count: usize,
        tone: Tone,
        specs: &[Spec],
    ) -> Vec<Persona> {
        self.expire((self.clock)());
        let now = (self.clock)();
        let generic = Spec::default();
        (0..count)
            .map(|index| {
                let spec = specs.get(index).unwrap_or(&generic);
                self.hold(project, tone, spec, State::Reserved { at: now })
            })
            .collect()
    }

    /// Turns a reservation into a running entry of `session`; `None` when nothing is reserved
    /// under `task_name` (it expired, or the agent chose its own name).
    pub fn claim(&mut self, project: &str, task_name: &str, session: &str) -> Option<Persona> {
        let entry = self.projects.get_mut(project)?.iter_mut().find(|entry| {
            matches!(entry.state, State::Reserved { .. }) && entry.persona.task_name == task_name
        })?;
        entry.state = State::Running {
            session: session.to_string(),
        };
        Some(entry.persona.clone())
    }

    /// Registers a persona for an agent that arrived without a reservation, already running.
    pub fn assign_running(
        &mut self,
        project: &str,
        session: &str,
        tone: Tone,
        spec: &Spec,
    ) -> Persona {
        self.hold(
            project,
            tone,
            spec,
            State::Running {
                session: session.to_string(),
            },
        )
    }

    /// Registers a stored `persona` as running for `session` when its name is free in `project`,
    /// so a Manager keeps the name it had; `false` when another entry holds it. Adopting what the
    /// session already holds is a no-op that succeeds.
    pub fn adopt_running(&mut self, project: &str, persona: &Persona, session: &str) -> bool {
        self.expire((self.clock)());
        let Some(key) = key_of(persona) else {
            return false;
        };
        let held = self.projects.get(project).and_then(|entries| {
            entries
                .iter()
                .find(|entry| entry.key == key || entry.persona.task_name == persona.task_name)
        });
        if let Some(entry) = held {
            return matches!(&entry.state, State::Running { session: s } if s == session)
                && entry.persona.task_name == persona.task_name;
        }
        self.projects
            .entry(project.to_string())
            .or_default()
            .push(Entry {
                key,
                persona: persona.clone(),
                state: State::Running {
                    session: session.to_string(),
                },
            });
        true
    }

    /// Whether `task_name` is held, reserved or running, in `project`.
    pub fn holds(&self, project: &str, task_name: &str) -> bool {
        self.projects.get(project).is_some_and(|entries| {
            entries
                .iter()
                .any(|entry| entry.persona.task_name == task_name)
        })
    }

    /// Frees the entry named `task_name`; returns whether one was held.
    pub fn release(&mut self, project: &str, task_name: &str) -> bool {
        let Some(entries) = self.projects.get_mut(project) else {
            return false;
        };
        let before = entries.len();
        entries.retain(|entry| entry.persona.task_name != task_name);
        let freed = entries.len() != before;
        if entries.is_empty() {
            self.projects.remove(project);
        }
        freed
    }

    /// Whether `task_name` is running for `session` in `project`.
    pub fn holds_running(&self, project: &str, task_name: &str, session: &str) -> bool {
        self.projects.get(project).is_some_and(|entries| {
            entries.iter().any(|entry| {
                entry.persona.task_name == task_name
                    && matches!(&entry.state, State::Running { session: s } if s == session)
            })
        })
    }

    /// Frees the entry named `task_name` only while it is running for `session`, so a name that
    /// another entry took meanwhile is never freed by its old holder; returns whether one was freed.
    pub fn release_running(&mut self, project: &str, task_name: &str, session: &str) -> bool {
        if !self.holds_running(project, task_name, session) {
            return false;
        }
        self.release(project, task_name)
    }

    /// Frees every running entry of `session` in any Project; returns how many.
    pub fn release_session(&mut self, session: &str) -> usize {
        let mut freed = 0;
        for entries in self.projects.values_mut() {
            let before = entries.len();
            entries.retain(
                |entry| !matches!(&entry.state, State::Running { session: s } if s == session),
            );
            freed += before - entries.len();
        }
        self.projects.retain(|_, entries| !entries.is_empty());
        freed
    }

    /// Frees reservations older than `RESERVATION_TTL` at `now`; returns how many.
    pub fn expire(&mut self, now: Instant) -> usize {
        let mut freed = 0;
        for entries in self.projects.values_mut() {
            let before = entries.len();
            entries.retain(|entry| match entry.state {
                State::Reserved { at } => now.saturating_duration_since(at) < RESERVATION_TTL,
                State::Running { .. } => true,
            });
            freed += before - entries.len();
        }
        self.projects.retain(|_, entries| !entries.is_empty());
        freed
    }

    fn hold(&mut self, project: &str, tone: Tone, spec: &Spec, state: State) -> Persona {
        let entries = self.projects.entry(project.to_string()).or_default();
        let (first, surname, suffix) = pick_free(entries, tone);
        let title = title_for(tone, spec.agent.as_deref(), spec.task.as_deref());
        let persona = task_name::build(first, surname, title, suffix);
        entries.push(Entry {
            key: (first.to_ascii_lowercase(), suffix),
            persona: persona.clone(),
            state,
        });
        persona
    }
}

/// A random free name of `tone`; with every first name held, the smallest numeral suffix (from 2)
/// that leaves one free.
fn pick_free(entries: &[Entry], tone: Tone) -> (&'static str, &'static str, Option<u32>) {
    let names = tone.names();
    let start = (uuid::Uuid::new_v4().as_u128() % names.len() as u128) as usize;
    let held = |first: &str, suffix: Option<u32>| {
        let lowered = first.to_ascii_lowercase();
        entries
            .iter()
            .any(|entry| entry.key.0 == lowered && entry.key.1 == suffix)
    };
    let mut suffix = None;
    loop {
        let free = (0..names.len())
            .map(|offset| names[(start + offset) % names.len()])
            .find(|(first, _)| !held(first, suffix));
        if let Some((first, surname)) = free {
            return (first, surname, suffix);
        }
        suffix = Some(suffix.map_or(2, |n| n + 1));
    }
}

/// The registry key of a built persona: the lower-case first name and its numeral suffix, read back
/// from the display name (`First Surname` or `First Surname N`).
fn key_of(persona: &Persona) -> Option<(String, Option<u32>)> {
    let words: Vec<&str> = persona.display_name.split_whitespace().collect();
    let first = words.first()?.to_ascii_lowercase();
    let suffix = if words.len() >= 3 {
        words.last().and_then(|word| word.parse().ok())
    } else {
        None
    };
    Some((first, suffix))
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::sync::Mutex;

    use super::*;

    struct TestClock {
        now: Arc<Mutex<Instant>>,
    }

    impl TestClock {
        fn new() -> (Self, Clock) {
            let now = Arc::new(Mutex::new(Instant::now()));
            let reader = Arc::clone(&now);
            (Self { now }, Arc::new(move || *reader.lock().unwrap()))
        }

        fn advance(&self, by: Duration) {
            *self.now.lock().unwrap() += by;
        }
    }

    fn registry() -> (TestClock, PersonaRegistry) {
        let (handle, clock) = TestClock::new();
        (handle, PersonaRegistry::new(clock))
    }

    fn firsts(personas: &[Persona]) -> HashSet<String> {
        personas
            .iter()
            .map(|p| {
                p.display_name
                    .split(' ')
                    .next()
                    .unwrap()
                    .to_ascii_lowercase()
            })
            .collect()
    }

    #[test]
    fn a_reservation_gives_one_titled_persona_per_spec() {
        let (_, mut reg) = registry();
        let specs = [
            Spec {
                agent: Some("code-reviewer".into()),
                task: None,
            },
            Spec::default(),
        ];
        let personas = reg.reserve("p", 2, Tone::Serious, &specs);
        assert_eq!(personas[0].title, "Code reviewer");
        assert_eq!(personas[1].title, "Staff");
        assert!(personas[0].task_name.contains("CodeReviewer"));
        assert!(reg.holds("p", &personas[0].task_name));
    }

    #[test]
    fn two_reservations_at_the_same_moment_never_share_a_first_name() {
        let (_, mut reg) = registry();
        let a = reg.reserve("p", 8, Tone::Normal, &[]);
        let b = reg.reserve("p", 8, Tone::Normal, &[]);
        let all: Vec<Persona> = a.into_iter().chain(b).collect();
        assert_eq!(firsts(&all).len(), 16);
    }

    #[test]
    fn a_released_name_is_free_again_at_once() {
        let (_, mut reg) = registry();
        let total = Tone::Silly.names().len();
        let all = reg.reserve("p", total, Tone::Silly, &[]);
        let freed = all[0].clone();
        assert!(reg.release("p", &freed.task_name));
        assert!(!reg.holds("p", &freed.task_name));
        assert!(!reg.release("p", &freed.task_name));

        // Every other name is still held, so the released one is the only one that can come back.
        let again = reg.reserve("p", 1, Tone::Silly, &[]);
        assert_eq!(again[0].display_name, freed.display_name);
    }

    #[test]
    fn an_unclaimed_reservation_expires_after_five_minutes_and_a_claimed_one_does_not() {
        let (clock, mut reg) = registry();
        let unclaimed = reg.reserve("p", 1, Tone::Normal, &[]);
        let claimed = reg.reserve("p", 1, Tone::Normal, &[]);
        assert!(reg.claim("p", &claimed[0].task_name, "s1").is_some());

        clock.advance(RESERVATION_TTL - Duration::from_secs(1));
        assert_eq!(reg.expire((reg.clock)()), 0);
        assert!(reg.holds("p", &unclaimed[0].task_name));

        clock.advance(Duration::from_secs(1));
        assert_eq!(reg.expire((reg.clock)()), 1);
        assert!(!reg.holds("p", &unclaimed[0].task_name));
        assert!(reg.holds("p", &claimed[0].task_name));
    }

    #[test]
    fn reserving_after_the_window_frees_stale_names_without_an_explicit_expire() {
        let (clock, mut reg) = registry();
        let stale = reg.reserve("p", 1, Tone::Normal, &[]);
        clock.advance(RESERVATION_TTL);
        reg.reserve("p", 1, Tone::Normal, &[]);
        assert!(!reg.holds("p", &stale[0].task_name));
    }

    #[test]
    fn claiming_an_unknown_expired_or_already_claimed_name_is_none() {
        let (clock, mut reg) = registry();
        let held = reg.reserve("p", 1, Tone::Normal, &[]);
        let name = &held[0].task_name;
        assert!(reg.claim("p", "Nobody", "s1").is_none());
        assert!(reg.claim("other", name, "s1").is_none());
        assert_eq!(reg.claim("p", name, "s1").as_ref(), Some(&held[0]));
        assert!(reg.claim("p", name, "s2").is_none());

        let late = reg.reserve("p", 1, Tone::Normal, &[]);
        clock.advance(RESERVATION_TTL);
        reg.expire((reg.clock)());
        assert!(reg.claim("p", &late[0].task_name, "s1").is_none());
    }

    #[test]
    fn an_exhausted_tone_gets_a_numeral_suffix_that_never_reuses_a_held_name() {
        let (_, mut reg) = registry();
        let total = Tone::Serious.names().len();
        let plain = reg.reserve("p", total, Tone::Serious, &[]);
        assert_eq!(firsts(&plain).len(), total);
        assert!(plain
            .iter()
            .all(|p| !p.display_name.ends_with(char::is_numeric)));

        let second = reg.reserve("p", total, Tone::Serious, &[]);
        assert!(second.iter().all(|p| p.display_name.ends_with(" 2")));
        assert!(second.iter().all(|p| p.task_name.ends_with('2')));
        let third = reg.reserve("p", 1, Tone::Serious, &[]);
        assert!(third[0].display_name.ends_with(" 3"));

        let mut seen = HashSet::new();
        for p in plain.iter().chain(&second).chain(&third) {
            assert!(
                seen.insert(p.display_name.to_ascii_lowercase()),
                "{}",
                p.display_name
            );
        }
    }

    #[test]
    fn two_projects_may_hold_the_same_name_at_once() {
        let (_, mut reg) = registry();
        let total = Tone::Normal.names().len();
        let a = reg.reserve("a", total, Tone::Normal, &[]);
        let b = reg.reserve("b", total, Tone::Normal, &[]);
        assert_eq!(firsts(&a), firsts(&b));
        assert!(b
            .iter()
            .all(|p| !p.display_name.ends_with(char::is_numeric)));
        assert!(reg.holds("a", &a[0].task_name) && reg.holds("b", &a[0].task_name));
    }

    #[test]
    fn releasing_a_session_frees_its_running_names_only() {
        let (_, mut reg) = registry();
        let held = reg.reserve("p", 3, Tone::Normal, &[]);
        reg.claim("p", &held[0].task_name, "s1");
        reg.claim("p", &held[1].task_name, "s2");
        let assigned = reg.assign_running("q", "s1", Tone::Normal, &Spec::default());

        assert_eq!(reg.release_session("s1"), 2);
        assert!(!reg.holds("p", &held[0].task_name));
        assert!(!reg.holds("q", &assigned.task_name));
        assert!(reg.holds("p", &held[1].task_name));
        assert!(
            reg.holds("p", &held[2].task_name),
            "a reservation belongs to no session"
        );
        assert_eq!(reg.release_session("s1"), 0);
    }

    #[test]
    fn release_running_frees_only_an_entry_running_for_that_session() {
        let (_, mut reg) = registry();
        let mine = reg.assign_running("p", "s1", Tone::Normal, &Spec::default());
        let theirs = reg.assign_running("p", "s2", Tone::Normal, &Spec::default());
        let reserved = reg.reserve("p", 1, Tone::Normal, &[]);

        assert!(!reg.release_running("p", &theirs.task_name, "s1"));
        assert!(!reg.release_running("p", &reserved[0].task_name, "s1"));
        assert!(reg.holds("p", &theirs.task_name) && reg.holds("p", &reserved[0].task_name));
        assert!(reg.holds_running("p", &mine.task_name, "s1"));
        assert!(reg.release_running("p", &mine.task_name, "s1"));
        assert!(!reg.holds("p", &mine.task_name));
    }

    #[test]
    fn a_running_assignment_holds_its_name_against_later_reservations() {
        let (_, mut reg) = registry();
        let assigned = reg.assign_running("p", "s1", Tone::Silly, &Spec::default());
        let total = Tone::Silly.names().len();
        let rest = reg.reserve("p", total - 1, Tone::Silly, &[]);
        let first = assigned
            .display_name
            .split(' ')
            .next()
            .unwrap()
            .to_ascii_lowercase();
        assert!(!firsts(&rest).contains(&first));
    }
}

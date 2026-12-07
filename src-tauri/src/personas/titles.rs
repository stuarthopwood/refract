// Titles for a persona: the agent type first, then keywords in the task text, then a generic title.
use super::Tone;

/// One row per title: `[serious, normal, silly]`, in `Tone::ALL` order.
type Row = [&'static str; 3];

/// The generic title when neither the agent type nor the task says anything.
const GENERIC: Row = ["Staff", "Team member", "Odd job gremlin"];

const AGENTS: &[(&str, Row)] = &[
    (
        "code-reviewer",
        ["Code reviewer", "Code checker", "Nitpick wizard"],
    ),
    (
        "security-auditor",
        ["Security reviewer", "Security sleuth", "Padlock paladin"],
    ),
    (
        "security-reviewer",
        ["Security analyst", "Vulnerability hunter", "Exploit goblin"],
    ),
    (
        "test-developer",
        ["Test engineer", "Test lead", "Assertion artisan"],
    ),
    (
        "test-reviewer",
        ["Test reviewer", "Test checker", "Flake detective"],
    ),
    ("scout", ["Codebase scout", "Code explorer", "Trail blazer"]),
    (
        "explore",
        ["Codebase analyst", "Code surveyor", "Map doodler"],
    ),
    ("task", ["Software engineer", "Builder", "Gadget gardener"]),
    (
        "mechanic",
        ["Maintenance engineer", "Fixer", "Wrench wrangler"],
    ),
    (
        "sonic",
        ["Automation technician", "Quick helper", "Zippy zapper"],
    ),
    (
        "performance-optimiser",
        ["Performance engineer", "Speed tuner", "Millisecond miser"],
    ),
    (
        "accessibility-auditor",
        [
            "Accessibility specialist",
            "Access checker",
            "Screen reader whisperer",
        ],
    ),
    (
        "reviewer",
        ["Senior reviewer", "Peer reviewer", "Verdict vulture"],
    ),
    (
        "plan",
        ["Technical planner", "Plan maker", "Blueprint bard"],
    ),
    ("designer", ["Design lead", "Designer", "Pixel poet"]),
    (
        "ui-architect-v3",
        ["UI architect", "Layout planner", "Interface oracle"],
    ),
    (
        "ui-traversal-layout-v3",
        ["Interaction designer", "Layout checker", "Cursor shepherd"],
    ),
    (
        "ui-visual-system-v3",
        ["Visual designer", "Style checker", "Colour cartographer"],
    ),
    (
        "ui-workflow-forms-v3",
        ["Forms specialist", "Flow checker", "Checkbox champion"],
    ),
    (
        "fdbrp-sme",
        ["Domain specialist", "Domain guide", "Lore keeper"],
    ),
    (
        "fdbrp-sme-reviewer",
        ["Knowledge reviewer", "Fact checker", "Lore inspector"],
    ),
    (
        "build-monitor",
        ["Build engineer", "Build watcher", "Pipeline pigeon"],
    ),
];

/// Keyword stems, matched against the start of each word of the task, in priority order.
const KEYWORDS: &[(&[&str], Row)] = &[
    (
        &["test"],
        ["Test engineer", "Test tinkerer", "Assertion artisan"],
    ),
    (&["review"], ["Reviewer", "Review buddy", "Nitpick nibbler"]),
    (
        &["security", "vulnerab"],
        ["Security analyst", "Security sleuth", "Padlock pal"],
    ),
    (
        &["build", "compile"],
        ["Build engineer", "Build wrangler", "Compiler coaxer"],
    ),
    (
        &["docs", "document", "readme"],
        ["Technical writer", "Docs gardener", "Word whisperer"],
    ),
    (
        &["refactor"],
        ["Refactoring engineer", "Code tidier", "Spaghetti untangler"],
    ),
    (
        &["investigat", "debug", "diagnos"],
        ["Investigator", "Code detective", "Clue chaser"],
    ),
];

/// The title for an agent type and task in `tone`. An agent type in the table wins, then a task
/// keyword, then a generic title; the same agent type reads differently in each tone.
pub fn title_for(tone: Tone, agent: Option<&str>, task: Option<&str>) -> &'static str {
    let row = agent
        .and_then(agent_row)
        .or_else(|| task.and_then(keyword_row))
        .unwrap_or(GENERIC);
    row[tone.index()]
}

/// Whether `agent` is an agent type with its own title row.
pub fn is_known_agent(agent: &str) -> bool {
    agent_row(agent).is_some()
}

/// Every agent type with a title row.
pub fn known_agents() -> impl Iterator<Item = &'static str> {
    AGENTS.iter().map(|(name, _)| *name)
}

fn agent_row(agent: &str) -> Option<Row> {
    let agent = agent.trim().to_ascii_lowercase();
    AGENTS
        .iter()
        .find(|(name, _)| *name == agent)
        .map(|(_, row)| *row)
}

fn keyword_row(task: &str) -> Option<Row> {
    let lowered = task.to_ascii_lowercase();
    let words: Vec<&str> = lowered
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    KEYWORDS
        .iter()
        .find(|(stems, _)| {
            stems
                .iter()
                .any(|stem| words.iter().any(|word| word.starts_with(stem)))
        })
        .map(|(_, row)| *row)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_known_agent_type_has_a_title_in_all_three_tones() {
        for agent in known_agents() {
            for tone in Tone::ALL {
                assert!(
                    !title_for(tone, Some(agent), None).is_empty(),
                    "{agent} {tone:?}"
                );
            }
        }
        for required in [
            "code-reviewer",
            "security-auditor",
            "test-developer",
            "scout",
            "task",
            "mechanic",
            "performance-optimiser",
            "accessibility-auditor",
        ] {
            assert!(is_known_agent(required), "{required}");
        }
    }

    #[test]
    fn the_same_agent_type_reads_differently_in_each_tone() {
        for agent in known_agents() {
            let [a, b, c] = Tone::ALL.map(|tone| title_for(tone, Some(agent), None));
            assert!(a != b && b != c && a != c, "{agent}: {a} / {b} / {c}");
        }
        assert_eq!(
            title_for(Tone::Serious, Some("security-auditor"), None),
            "Security reviewer"
        );
    }

    #[test]
    fn the_agent_type_wins_over_task_keywords_and_ignores_case_and_padding() {
        assert_eq!(
            title_for(
                Tone::Normal,
                Some(" Test-Developer "),
                Some("review the docs")
            ),
            "Test lead"
        );
    }

    #[test]
    fn an_unknown_agent_type_falls_back_to_a_task_keyword_per_tone() {
        let cases = [
            ("write tests for the parser", "Test engineer"),
            ("Review PR 12", "Reviewer"),
            ("security pass", "Security analyst"),
            ("fix the build", "Build engineer"),
            ("update README", "Technical writer"),
            ("refactor store", "Refactoring engineer"),
            ("investigate the crash", "Investigator"),
        ];
        for (task, serious) in cases {
            assert_eq!(
                title_for(Tone::Serious, Some("custom"), Some(task)),
                serious
            );
            assert_ne!(title_for(Tone::Silly, None, Some(task)), serious);
        }
    }

    #[test]
    fn keywords_match_word_starts_not_substrings() {
        assert_eq!(title_for(Tone::Serious, None, Some("run docker")), "Staff");
        assert_eq!(
            title_for(Tone::Serious, None, Some("fastest path")),
            "Staff"
        );
    }

    #[test]
    fn with_nothing_to_go_on_the_title_is_generic_in_every_tone() {
        assert_eq!(title_for(Tone::Serious, None, None), "Staff");
        assert_eq!(
            title_for(Tone::Normal, Some("unheard-of"), Some("")),
            "Team member"
        );
        assert_eq!(
            title_for(Tone::Silly, Some("unheard-of"), Some("???")),
            "Odd job gremlin"
        );
    }
}

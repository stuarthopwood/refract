// Agent personas: a display name and title Refract gives an agent, drawn from local curated lists
// so no model call or network is involved.
use std::str::FromStr;

use serde::{Deserialize, Serialize};

pub mod fallback;
pub mod names_normal;
pub mod names_serious;
pub mod names_silly;
pub mod registry;
pub mod task_name;
pub mod titles;
pub mod validate;

/// How playful names and titles are; the wire value is the lowercase variant name.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tone {
    Serious,
    #[default]
    Normal,
    Silly,
}

/// A tone string outside `serious` | `normal` | `silly`.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("unknown persona tone `{0}`")]
pub struct UnknownTone(pub String);

impl Tone {
    pub const ALL: [Tone; 3] = [Tone::Serious, Tone::Normal, Tone::Silly];

    /// The wire string.
    pub fn as_str(self) -> &'static str {
        match self {
            Tone::Serious => "serious",
            Tone::Normal => "normal",
            Tone::Silly => "silly",
        }
    }

    /// Position in `Tone::ALL`, for the `[serious, normal, silly]` tables.
    pub(crate) fn index(self) -> usize {
        match self {
            Tone::Serious => 0,
            Tone::Normal => 1,
            Tone::Silly => 2,
        }
    }

    /// This tone's curated list of (first name, surname) pairs.
    pub fn names(self) -> &'static [(&'static str, &'static str)] {
        match self {
            Tone::Serious => names_serious::NAMES,
            Tone::Normal => names_normal::NAMES,
            Tone::Silly => names_silly::NAMES,
        }
    }
}

impl FromStr for Tone {
    type Err = UnknownTone;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        Tone::ALL
            .into_iter()
            .find(|tone| tone.as_str() == value)
            .ok_or_else(|| UnknownTone(value.to_string()))
    }
}

/// A persona as it reaches the agent and the UI: the `task` name to use, the full name and the title.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Persona {
    pub task_name: String,
    pub display_name: String,
    pub title: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_known_tone_string_parses_and_round_trips() {
        for tone in Tone::ALL {
            assert_eq!(tone.as_str().parse::<Tone>(), Ok(tone));
            assert_eq!(
                serde_json::to_value(tone).unwrap(),
                serde_json::json!(tone.as_str())
            );
        }
    }

    #[test]
    fn an_unknown_or_differently_cased_tone_string_is_an_error() {
        for bad in ["", "Serious", "NORMAL", "silly ", "playful"] {
            assert_eq!(bad.parse::<Tone>(), Err(UnknownTone(bad.to_string())));
        }
    }

    #[test]
    fn the_default_tone_is_normal() {
        assert_eq!(Tone::default(), Tone::Normal);
    }

    #[test]
    fn a_persona_serialises_with_camel_case_keys() {
        let persona = Persona {
            task_name: "PriyaTestLead".into(),
            display_name: "Priya Shah".into(),
            title: "Test lead".into(),
        };
        assert_eq!(
            serde_json::to_value(persona).unwrap(),
            serde_json::json!({
                "taskName": "PriyaTestLead",
                "displayName": "Priya Shah",
                "title": "Test lead",
            })
        );
    }

    #[test]
    fn every_tone_list_is_long_valid_and_free_of_duplicates() {
        for tone in Tone::ALL {
            let names = tone.names();
            assert!(names.len() >= 120, "{tone:?} has {}", names.len());
            let mut seen = std::collections::HashSet::new();
            for (first, surname) in names {
                let valid = |part: &str| {
                    part.len() >= 2
                        && part.len() <= 14
                        && part.chars().all(|c| c.is_ascii_alphabetic())
                        && part.starts_with(|c: char| c.is_ascii_uppercase())
                };
                assert!(valid(first), "{tone:?} first name {first:?}");
                assert!(valid(surname), "{tone:?} surname {surname:?}");
                assert!(
                    seen.insert(first.to_ascii_lowercase()),
                    "{first} repeats in {tone:?}"
                );
            }
        }
    }

    #[test]
    fn no_first_name_is_shared_between_tones() {
        let mut owner = std::collections::HashMap::new();
        for tone in Tone::ALL {
            for (first, _) in tone.names() {
                let earlier = owner.insert(first.to_ascii_lowercase(), tone);
                assert!(earlier.is_none(), "{first} is in {earlier:?} and {tone:?}");
            }
        }
    }
}

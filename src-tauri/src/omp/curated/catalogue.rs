// The settings Refract lets a user edit from the Agent section. Anything not listed here is never
// written through `ompSettings.set`, so credentials and providers stay out of reach.

use serde_json::{json, Value};

/// What a key accepts; bounds and options are checked before any `omp` call.
pub enum Kind {
    Bool,
    Int { min: i64, max: i64 },
    Enum(&'static [&'static str]),
    Text,
}

/// The value omp holds when the key was never set.
pub enum DefaultValue {
    Bool(bool),
    Int(i64),
    Str(&'static str),
}

impl DefaultValue {
    pub fn to_value(&self) -> Value {
        match self {
            Self::Bool(b) => json!(b),
            Self::Int(n) => json!(n),
            Self::Str(s) => json!(s),
        }
    }
}

pub struct CuratedKey {
    pub key: &'static str,
    pub kind: Kind,
    pub default: DefaultValue,
}

const MAX_TEXT_CHARS: usize = 200;

impl CuratedKey {
    /// Accepts only a value of this key's kind, in range.
    pub fn check(&self, value: &Value) -> Result<(), String> {
        let ok = match &self.kind {
            Kind::Bool => value.is_boolean(),
            Kind::Int { min, max } => value.as_i64().is_some_and(|n| (*min..=*max).contains(&n)),
            Kind::Enum(options) => value.as_str().is_some_and(|s| options.contains(&s)),
            Kind::Text => value
                .as_str()
                .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= MAX_TEXT_CHARS),
        };
        if ok {
            Ok(())
        } else {
            Err(format!("Invalid value for {}", self.key))
        }
    }
}

/// Only keys `docs/spike/FINDINGS.md` item 67 shows changing the running Session; defaults are what
/// `omp config get` reports in an empty profile. `src/renderer/features/settings/ompSettingsCatalogue.ts`
/// holds the labels and must list the same keys, which its test checks against this file.
pub const CURATED: &[CuratedKey] = &[
    CuratedKey {
        key: "advisor.enabled",
        kind: Kind::Bool,
        default: DefaultValue::Bool(false),
    },
    CuratedKey {
        key: "lsp.enabled",
        kind: Kind::Bool,
        default: DefaultValue::Bool(true),
    },
    CuratedKey {
        key: "skills.enableSkillCommands",
        kind: Kind::Bool,
        default: DefaultValue::Bool(true),
    },
    CuratedKey {
        key: "tui.reactions",
        kind: Kind::Bool,
        default: DefaultValue::Bool(true),
    },
    CuratedKey {
        key: "ttsr.enabled",
        kind: Kind::Bool,
        default: DefaultValue::Bool(true),
    },
    // Not in FINDINGS item 67: no probe shows it changing a running Session, so the row claims only new Sessions.
    CuratedKey {
        key: "bash.gitGuard",
        kind: Kind::Bool,
        default: DefaultValue::Bool(false),
    },
];

/// A token guard key, which the catalogue does not ship, so tests reach the guarded write path.
#[cfg(test)]
const TEST_KEYS: &[CuratedKey] = &[CuratedKey {
    key: "prewalk.enabled",
    kind: Kind::Bool,
    default: DefaultValue::Bool(false),
}];
#[cfg(not(test))]
const TEST_KEYS: &[CuratedKey] = &[];

pub fn all() -> impl Iterator<Item = &'static CuratedKey> {
    CURATED.iter().chain(TEST_KEYS)
}

pub fn find(key: &str) -> Option<&'static CuratedKey> {
    all().find(|entry| entry.key == key)
}

pub fn validate(key: &str, value: &Value) -> Result<(), String> {
    find(key)
        .ok_or_else(|| format!("Not an editable setting: {key}"))?
        .check(value)
}

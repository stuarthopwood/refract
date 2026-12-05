// Checks on a persona that did not come from `task_name::build`: one read back from the registry
// file, which anyone can edit, reaches omp as `--agent-name` and the UI as text.

use serde::{Deserialize, Deserializer};

use super::{task_name, Persona};

/// Longest `displayName` or `title` kept; the lists and the title table stay far below it.
pub const MAX_TEXT: usize = 80;

impl Persona {
    /// A `taskName` omp accepts, and a `displayName` and `title` short enough to show without
    /// control characters.
    pub fn is_valid(&self) -> bool {
        let text_ok = |text: &str, min: usize| {
            (min..=MAX_TEXT).contains(&text.chars().count()) && !text.chars().any(char::is_control)
        };
        task_name::is_valid(&self.task_name)
            && text_ok(&self.display_name, 1)
            && text_ok(&self.title, 0)
    }
}

/// For a stored `persona` field: a missing, malformed or invalid persona reads as `None`, so a
/// hand-edited file costs the Manager its name, never the whole registry.
pub fn valid_or_none<'de, D>(deserializer: D) -> Result<Option<Persona>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Option::<serde_json::Value>::deserialize(deserializer)?;
    Ok(value
        .and_then(|value| serde_json::from_value::<Persona>(value).ok())
        .filter(Persona::is_valid))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[derive(Deserialize)]
    struct Holder {
        #[serde(default, deserialize_with = "valid_or_none")]
        persona: Option<Persona>,
    }

    fn read(persona: serde_json::Value) -> Option<Persona> {
        serde_json::from_value::<Holder>(json!({ "persona": persona }))
            .unwrap()
            .persona
    }

    fn good() -> serde_json::Value {
        json!({ "taskName": "PriyaTestLead", "displayName": "Priya Shah", "title": "Test lead" })
    }

    #[test]
    fn a_built_persona_is_valid_and_is_read_back_unchanged() {
        let built = task_name::build("Priya", "Shah", "Test lead", None);
        assert!(built.is_valid());
        assert_eq!(read(good()).map(|p| p.task_name), Some(built.task_name));
    }

    #[test]
    fn an_invalid_stored_persona_is_dropped() {
        let long = "x".repeat(MAX_TEXT + 1);
        for (field, bad) in [
            ("taskName", json!("")),
            ("taskName", json!("--agent-name")),
            ("taskName", json!("Priya Shah")),
            ("taskName", json!("a".repeat(task_name::MAX_LEN + 1))),
            ("displayName", json!("")),
            ("displayName", json!(long)),
            ("displayName", json!("Priya\u{1b}[31m Shah")),
            ("title", json!(long)),
        ] {
            let mut value = good();
            value[field] = bad.clone();
            assert_eq!(read(value), None, "{field}: {bad}");
        }
    }

    #[test]
    fn a_malformed_or_absent_persona_reads_as_none_without_failing_the_file() {
        assert_eq!(read(json!({ "taskName": "Sam" })), None);
        assert_eq!(read(json!("Sam")), None);
        assert_eq!(read(serde_json::Value::Null), None);
        assert!(serde_json::from_value::<Holder>(json!({}))
            .unwrap()
            .persona
            .is_none());
    }
}

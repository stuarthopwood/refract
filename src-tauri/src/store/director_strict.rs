// Director settings: the "Strict Director" switch, which shrinks a Director launch's tool list to
// task, wait and todo, the MCP tools a Director may keep, and the "Use Managers" switch. Child module
// of `settings.rs` for the size cap.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::{Settings, SettingsStore};
use crate::omp::director_overlay::{MAX_ALLOW_NAMES, MAX_ALLOW_NAME_LEN, MCP_PREFIX};

pub(super) const KEY: &str = "directorStrict";
pub(super) const ALLOW_KEY: &str = "directorMcpAllow";
pub(super) const USE_MANAGERS_KEY: &str = "useManagers";

/// All three settings travel flat in `Settings`, under their own keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirectorSettings {
    #[serde(rename = "directorStrict", default)]
    pub strict: bool,
    /// Exact MCP tool names a Director launch leaves callable; empty by default.
    #[serde(rename = "directorMcpAllow", default)]
    pub mcp_allow: Vec<String>,
    /// Whether a Director may create Manager Sessions; on by default (#2673).
    #[serde(rename = "useManagers", default = "default_use_managers")]
    pub use_managers: bool,
}

fn default_use_managers() -> bool {
    true
}

impl Default for DirectorSettings {
    fn default() -> Self {
        Self {
            strict: false,
            mcp_allow: Vec::new(),
            use_managers: true,
        }
    }
}

/// Whether `key` is one of this module's, so `Settings` does not also keep it as an unknown key.
pub(super) fn owns(key: &str) -> bool {
    key == KEY || key == ALLOW_KEY || key == USE_MANAGERS_KEY
}

/// Defaults: strict off, no allowed tools and Managers on; an absent or malformed value reads as the
/// default. A list keeps only distinct, trimmed `mcp__` names within the IPC's length limit, and at most
/// the IPC's count.
pub(super) fn parse(object: &Map<String, Value>) -> DirectorSettings {
    let mut mcp_allow: Vec<String> = Vec::new();
    for name in object
        .get(ALLOW_KEY)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|name| name.starts_with(MCP_PREFIX) && name.len() <= MAX_ALLOW_NAME_LEN)
    {
        if mcp_allow.len() == MAX_ALLOW_NAMES {
            break;
        }
        if !mcp_allow.iter().any(|seen| seen == name) {
            mcp_allow.push(name.to_string());
        }
    }
    DirectorSettings {
        strict: object.get(KEY).and_then(Value::as_bool).unwrap_or(false),
        mcp_allow,
        use_managers: object
            .get(USE_MANAGERS_KEY)
            .and_then(Value::as_bool)
            .unwrap_or(true),
    }
}

pub(super) fn write(map: &mut Map<String, Value>, director: &DirectorSettings) {
    map.insert(KEY.to_string(), Value::Bool(director.strict));
    map.insert(
        USE_MANAGERS_KEY.to_string(),
        Value::Bool(director.use_managers),
    );
    map.insert(
        ALLOW_KEY.to_string(),
        Value::Array(
            director
                .mcp_allow
                .iter()
                .cloned()
                .map(Value::String)
                .collect(),
        ),
    );
}

impl SettingsStore {
    /// `settings.setDirectorStrict(enabled)`: plain boolean; applies from the next Director launch.
    pub async fn set_director_strict(&mut self, enabled: bool) -> std::io::Result<Settings> {
        let next = Settings {
            director: DirectorSettings {
                strict: enabled,
                ..self.data.director.clone()
            },
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// `settings.setUseManagers(enabled)`: plain boolean; changes only what a Director may create from
    /// then on (#2673).
    pub async fn set_use_managers(&mut self, enabled: bool) -> std::io::Result<Settings> {
        let next = Settings {
            director: DirectorSettings {
                use_managers: enabled,
                ..self.data.director.clone()
            },
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// `settings.setDirectorMcpAllow(names)`: the whole list, replaced; applies from the next Director
    /// launch. Names are stored trimmed and once each.
    pub async fn set_director_mcp_allow(
        &mut self,
        names: Vec<String>,
    ) -> std::io::Result<Settings> {
        let mut object = Map::new();
        object.insert(
            ALLOW_KEY.to_string(),
            Value::Array(names.into_iter().map(Value::String).collect()),
        );
        let next = Settings {
            director: DirectorSettings {
                mcp_allow: parse(&object).mcp_allow,
                ..self.data.director.clone()
            },
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    async fn scratch_dir() -> std::path::PathBuf {
        let dir =
            crate::test_scratch::path(format!("refract-director-strict-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    #[tokio::test]
    async fn it_defaults_to_off_and_a_non_boolean_reads_as_off() {
        for raw in [json!({}), json!({ KEY: "yes" }), json!({ KEY: 1 })] {
            let dir = scratch_dir().await;
            tokio::fs::write(dir.join("settings.json"), raw.to_string())
                .await
                .unwrap();
            let store = SettingsStore::open(&dir).await.unwrap();
            assert!(!store.get().director.strict, "{raw}");
        }
    }

    #[tokio::test]
    async fn turning_it_on_survives_a_reopen_and_is_not_an_unrecognised_key() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_director_strict(true).await.unwrap();

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(reopened.get().director.strict);
        assert_eq!(reopened.serialize_for_disk()[KEY], json!(true));
        assert_eq!(
            serde_json::to_value(reopened.get()).unwrap()[KEY],
            json!(true)
        );
        assert!(!reopened.get().extra.contains_key(KEY));
    }

    #[tokio::test]
    async fn turning_it_back_off_persists_false() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_director_strict(true).await.unwrap();
        store.set_director_strict(false).await.unwrap();

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(!reopened.get().director.strict);
        assert_eq!(reopened.serialize_for_disk()[KEY], json!(false));
    }

    #[tokio::test]
    async fn the_allow_list_defaults_to_empty_and_reads_only_distinct_non_empty_strings() {
        for (raw, want) in [
            (json!({}), vec![]),
            (json!({ ALLOW_KEY: "mcp__a__b" }), vec![]),
            (
                json!({ ALLOW_KEY: ["mcp__a__b", 7, "", "  ", " mcp__a__b ", "mcp__c__d"] }),
                vec!["mcp__a__b", "mcp__c__d"],
            ),
        ] {
            let dir = scratch_dir().await;
            tokio::fs::write(dir.join("settings.json"), raw.to_string())
                .await
                .unwrap();
            let store = SettingsStore::open(&dir).await.unwrap();
            assert_eq!(store.get().director.mcp_allow, want, "{raw}");
        }
    }

    #[test]
    fn a_stored_list_drops_names_without_the_mcp_prefix_and_names_over_the_length_limit() {
        let long = format!("mcp__{}", "x".repeat(MAX_ALLOW_NAME_LEN));
        let at_limit = format!("mcp__{}", "y".repeat(MAX_ALLOW_NAME_LEN - MCP_PREFIX.len()));
        let Value::Object(object) = json!({
            ALLOW_KEY: ["bash", "mcp_one", "mcp__a__b", long, at_limit.clone()]
        }) else {
            unreachable!()
        };

        assert_eq!(
            parse(&object).mcp_allow,
            ["mcp__a__b".to_string(), at_limit]
        );
    }

    #[test]
    fn a_stored_list_is_cut_to_the_most_names_the_settings_write_accepts() {
        let names: Vec<String> = (0..MAX_ALLOW_NAMES + 25)
            .map(|n| format!("mcp__s__t{n}"))
            .collect();
        let Value::Object(object) = json!({ ALLOW_KEY: names }) else {
            unreachable!()
        };

        let kept = parse(&object).mcp_allow;

        assert_eq!(kept.len(), MAX_ALLOW_NAMES);
        assert_eq!(kept[0], "mcp__s__t0");
    }

    #[tokio::test]
    async fn the_allow_list_survives_a_reopen_without_touching_strict_and_is_not_an_unknown_key() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_director_strict(true).await.unwrap();
        store
            .set_director_mcp_allow(vec!["mcp__a__b".into(), " mcp__a__b".into(), "".into()])
            .await
            .unwrap();

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert_eq!(reopened.get().director.mcp_allow, ["mcp__a__b"]);
        assert!(reopened.get().director.strict);
        assert_eq!(
            reopened.serialize_for_disk()[ALLOW_KEY],
            json!(["mcp__a__b"])
        );
        assert_eq!(
            serde_json::to_value(reopened.get()).unwrap()[ALLOW_KEY],
            json!(["mcp__a__b"])
        );
        assert!(reopened.get().extra.is_empty());
    }

    #[tokio::test]
    async fn managers_default_to_on_and_a_non_boolean_reads_as_on() {
        for raw in [
            json!({}),
            json!({ USE_MANAGERS_KEY: "no" }),
            json!({ USE_MANAGERS_KEY: 0 }),
        ] {
            let dir = scratch_dir().await;
            tokio::fs::write(dir.join("settings.json"), raw.to_string())
                .await
                .unwrap();
            let store = SettingsStore::open(&dir).await.unwrap();
            assert!(store.get().director.use_managers, "{raw}");
        }
    }

    #[tokio::test]
    async fn turning_managers_off_survives_a_reopen_and_leaves_strict_alone() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_director_strict(true).await.unwrap();
        store.set_use_managers(false).await.unwrap();

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(!reopened.get().director.use_managers);
        assert!(reopened.get().director.strict);
        assert_eq!(
            reopened.serialize_for_disk()[USE_MANAGERS_KEY],
            json!(false)
        );
        assert_eq!(
            serde_json::to_value(reopened.get()).unwrap()[USE_MANAGERS_KEY],
            json!(false)
        );
        assert!(!reopened.get().extra.contains_key(USE_MANAGERS_KEY));
    }
}

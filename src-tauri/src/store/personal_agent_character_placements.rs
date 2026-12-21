// Row and footer character switches plus a size per placement; child of
// `personal_agent_character.rs`, itself split out of `settings.rs` for the file-size cap.
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};

pub(super) const ROW_KEY: &str = "personalAgentCharacterRow";
pub(super) const FOOTER_KEY: &str = "personalAgentCharacterFooter";
pub(super) const CORNER_SIZE_KEY: &str = "personalAgentCharacterCornerSize";
pub(super) const ROW_SIZE_KEY: &str = "personalAgentCharacterRowSize";
pub(super) const FOOTER_SIZE_KEY: &str = "personalAgentCharacterFooterSize";

/// Drawn size of the character in CSS pixels: 64, 128, 256, or 384 (corner only).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CharacterSize {
    Small,
    #[default]
    Medium,
    Large,
    Xlarge,
}

impl CharacterSize {
    pub fn from_wire(value: &str) -> Option<Self> {
        match value {
            "small" => Some(Self::Small),
            "medium" => Some(Self::Medium),
            "large" => Some(Self::Large),
            "xlarge" => Some(Self::Xlarge),
            _ => None,
        }
    }
}

impl CharacterSize {
    /// The Session list slot is capped at 256, so a list placement never reads `xlarge`.
    fn for_list(self) -> Self {
        match self {
            Self::Xlarge => Self::Large,
            other => other,
        }
    }
}

/// Where a character shows; parsed once at the IPC boundary so the store never sees a free string.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Placement {
    Corner,
    Row,
    Footer,
}

impl Placement {
    pub fn from_wire(value: &str) -> Option<Self> {
        match value {
            "corner" => Some(Self::Corner),
            "row" => Some(Self::Row),
            "footer" => Some(Self::Footer),
            _ => None,
        }
    }
}

/// Row and footer switches (off by default) and the three sizes (medium by default), flat in
/// `Settings`. The corner's own switch is the separate `personalAgentCharacter` key.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CharacterPlacements {
    #[serde(rename = "personalAgentCharacterRow", default)]
    pub row: bool,
    #[serde(rename = "personalAgentCharacterFooter", default)]
    pub footer: bool,
    #[serde(rename = "personalAgentCharacterCornerSize", default)]
    pub corner_size: CharacterSize,
    #[serde(rename = "personalAgentCharacterRowSize", default)]
    pub row_size: CharacterSize,
    #[serde(rename = "personalAgentCharacterFooterSize", default)]
    pub footer_size: CharacterSize,
}

/// Whether `key` is one of this module's, so `Settings` does not also keep it as an unknown key.
pub(in crate::store) fn owns(key: &str) -> bool {
    [
        ROW_KEY,
        FOOTER_KEY,
        CORNER_SIZE_KEY,
        ROW_SIZE_KEY,
        FOOTER_SIZE_KEY,
    ]
    .contains(&key)
}

fn parse_size(object: &Map<String, Value>, key: &str) -> CharacterSize {
    object
        .get(key)
        .and_then(Value::as_str)
        .and_then(CharacterSize::from_wire)
        .unwrap_or_default()
}

/// A missing or non-boolean switch reads off; a missing, mistyped or unknown size reads medium;
/// a stored `xlarge` on row or footer reads large.
pub(in crate::store) fn parse(object: &Map<String, Value>) -> CharacterPlacements {
    let switch = |key: &str| object.get(key).and_then(Value::as_bool).unwrap_or(false);
    CharacterPlacements {
        row: switch(ROW_KEY),
        footer: switch(FOOTER_KEY),
        corner_size: parse_size(object, CORNER_SIZE_KEY),
        row_size: parse_size(object, ROW_SIZE_KEY).for_list(),
        footer_size: parse_size(object, FOOTER_SIZE_KEY).for_list(),
    }
}

pub(in crate::store) fn write(map: &mut Map<String, Value>, placements: &CharacterPlacements) {
    map.insert(ROW_KEY.to_string(), json!(placements.row));
    map.insert(FOOTER_KEY.to_string(), json!(placements.footer));
    map.insert(CORNER_SIZE_KEY.to_string(), json!(placements.corner_size));
    map.insert(ROW_SIZE_KEY.to_string(), json!(placements.row_size));
    map.insert(FOOTER_SIZE_KEY.to_string(), json!(placements.footer_size));
}

impl SettingsStore {
    /// `settings.setPersonalAgentCharacterPlacement(placement, enabled)`; the corner's switch is
    /// the separate `personalAgentCharacter` key.
    pub async fn set_personal_agent_character_placement(
        &mut self,
        placement: Placement,
        enabled: bool,
    ) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        match placement {
            Placement::Corner => next.personal_agent_character = enabled,
            Placement::Row => next.character_placements.row = enabled,
            Placement::Footer => next.character_placements.footer = enabled,
        }
        self.persist_whole(next).await
    }

    /// `settings.setPersonalAgentCharacterSize(placement, size)`.
    pub async fn set_personal_agent_character_size(
        &mut self,
        placement: Placement,
        size: CharacterSize,
    ) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        match placement {
            Placement::Corner => next.character_placements.corner_size = size,
            Placement::Row => next.character_placements.row_size = size,
            Placement::Footer => next.character_placements.footer_size = size,
        }
        self.persist_whole(next).await
    }
}

#[cfg(test)]
#[path = "personal_agent_character_placements.test.rs"]
mod tests;

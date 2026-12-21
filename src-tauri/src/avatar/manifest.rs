use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use super::emotion::{AvatarEmotion, AvatarFrameKey};
use super::motion::AvatarMotion;
use super::text::has_hidden_char;

/// The bundled character catalog: six characters, each a full manifest, plus the default id.
pub const BUNDLED_MANIFEST_JSON: &str = include_str!("../../resources/character/manifest.json");

/// The character used when nothing, or an unknown id, is chosen.
pub const DEFAULT_CHARACTER_ID: &str = "bot-1";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChatCropConfig {
    pub scale: f64,
    pub focus_y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AvatarLandmarks {
    pub origin: String,
    #[serde(rename = "leftEyeUV")]
    pub left_eye_uv: [f64; 2],
    #[serde(rename = "rightEyeUV")]
    pub right_eye_uv: [f64; 2],
    #[serde(rename = "eyeRadiusUV")]
    pub eye_radius_uv: [f64; 2],
    #[serde(rename = "mouthUV")]
    pub mouth_uv: [f64; 2],
    #[serde(rename = "mouthRadiusUV")]
    pub mouth_radius_uv: [f64; 2],
    pub lid_color_linear: [f64; 3],
}

/// Frame and emotion maps are keyed by the enums, so an unknown key fails to parse rather than
/// being carried along.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AvatarManifest {
    pub schema_version: String,
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub is_transparent: bool,
    pub canvas_resolution: u32,
    pub accent_hex: String,
    pub chat_crop: ChatCropConfig,
    pub landmarks: AvatarLandmarks,
    pub frames: BTreeMap<AvatarFrameKey, String>,
    pub emotion_to_frame: BTreeMap<AvatarEmotion, AvatarFrameKey>,
    #[serde(default)]
    pub motion: AvatarMotion,
}

/// What `avatar.getManifest` returns: the manifest minus `isTransparent`, which the renderer
/// never reads (contracts/avatar-ipc.md).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarManifestView {
    pub schema_version: String,
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub canvas_resolution: u32,
    pub accent_hex: String,
    pub chat_crop: ChatCropConfig,
    pub landmarks: AvatarLandmarks,
    pub frames: BTreeMap<AvatarFrameKey, String>,
    pub emotion_to_frame: BTreeMap<AvatarEmotion, AvatarFrameKey>,
    pub motion: AvatarMotion,
    pub source: CharacterSource,
}

/// Where a character came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CharacterSource {
    Bundled,
    User,
}

/// The six bundled base frames (`AvatarFrameKey` has exactly this many variants).
const FRAME_KEY_COUNT: usize = 6;

/// A violated manifest rule, naming the offending field.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("manifest field `{field}` {reason}")]
pub struct ManifestError {
    pub field: String,
    pub reason: &'static str,
}

impl ManifestError {
    fn new(field: impl Into<String>, reason: &'static str) -> Self {
        Self {
            field: field.into(),
            reason,
        }
    }
}

/// A path separator, `..` or a drive prefix would let a name leave the bundled folder.
fn is_bare_png_name(name: &str) -> bool {
    name.len() > ".png".len()
        && name.ends_with(".png")
        && !name.contains(['/', '\\', ':'])
        && !name.contains("..")
}

impl AvatarManifest {
    pub fn from_json_str(json: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(json)
    }

    pub fn view(&self) -> AvatarManifestView {
        self.view_from(CharacterSource::Bundled)
    }

    pub fn view_from(&self, source: CharacterSource) -> AvatarManifestView {
        AvatarManifestView {
            schema_version: self.schema_version.clone(),
            id: self.id.clone(),
            name: self.name.clone(),
            short_name: self.short_name.clone(),
            canvas_resolution: self.canvas_resolution,
            accent_hex: self.accent_hex.clone(),
            chat_crop: self.chat_crop.clone(),
            landmarks: self.landmarks.clone(),
            frames: self.frames.clone(),
            emotion_to_frame: self.emotion_to_frame.clone(),
            motion: self.motion,
            source,
        }
    }

    /// Checks every manifest rule; the first violation names its field.
    pub fn validate(&self) -> Result<(), ManifestError> {
        if self.schema_version != "1.0.0" {
            return Err(ManifestError::new("schemaVersion", "must be 1.0.0"));
        }
        for (field, value) in [("id", &self.id), ("shortName", &self.short_name)] {
            if value.is_empty() || value.chars().count() > 64 {
                return Err(ManifestError::new(field, "must be 1 to 64 characters"));
            }
        }
        for (field, value) in [("name", &self.name), ("shortName", &self.short_name)] {
            if has_hidden_char(value) {
                return Err(ManifestError::new(
                    field,
                    "must not contain control or invisible characters",
                ));
            }
        }
        if self.canvas_resolution != 512 {
            return Err(ManifestError::new("canvasResolution", "must be 512"));
        }
        let hex = self.accent_hex.strip_prefix('#').unwrap_or("");
        if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(ManifestError::new("accentHex", "must be #rrggbb"));
        }
        let l = &self.landmarks;
        for (field, uv) in [
            ("landmarks.leftEyeUV", l.left_eye_uv),
            ("landmarks.rightEyeUV", l.right_eye_uv),
            ("landmarks.eyeRadiusUV", l.eye_radius_uv),
            ("landmarks.mouthUV", l.mouth_uv),
            ("landmarks.mouthRadiusUV", l.mouth_radius_uv),
        ] {
            if !uv.iter().all(|v| (0.0..=1.0).contains(v)) {
                return Err(ManifestError::new(field, "must be within 0 to 1"));
            }
        }
        // Keys are the enum, so an unknown key already failed to parse; only absence is left.
        if self.frames.len() != FRAME_KEY_COUNT {
            return Err(ManifestError::new(
                "frames",
                "must hold exactly the six frame keys",
            ));
        }
        for (key, name) in &self.frames {
            if !is_bare_png_name(name) {
                return Err(ManifestError::new(
                    format!("frames.{}", key.as_str()),
                    "must be a bare .png file name",
                ));
            }
        }
        if AvatarEmotion::ALL
            .iter()
            .any(|e| !self.emotion_to_frame.contains_key(e))
        {
            return Err(ManifestError::new(
                "emotionToFrame",
                "must map all 14 emotions",
            ));
        }
        Ok(())
    }
}

/// The bundled set of characters; frames are the renderer's lazily loaded PNGs, named per character.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AvatarCatalog {
    pub default_character_id: String,
    pub characters: Vec<AvatarManifest>,
}

/// What `avatar.getCharacters` returns.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarCatalogView {
    pub default_character_id: String,
    pub characters: Vec<AvatarManifestView>,
}

impl AvatarCatalog {
    pub fn from_json_str(json: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(json)
    }

    /// Every character must be a valid manifest, ids must be unique, and the default must exist.
    pub fn validate(&self) -> Result<(), ManifestError> {
        if self.characters.is_empty() {
            return Err(ManifestError::new("characters", "must not be empty"));
        }
        let mut seen = HashSet::new();
        for character in &self.characters {
            character.validate()?;
            if !seen.insert(character.id.as_str()) {
                return Err(ManifestError::new("characters.id", "must be unique"));
            }
        }
        if !seen.contains(self.default_character_id.as_str()) {
            return Err(ManifestError::new(
                "defaultCharacterId",
                "must name a bundled character",
            ));
        }
        Ok(())
    }

    pub fn find(&self, id: &str) -> Option<&AvatarManifest> {
        self.characters.iter().find(|c| c.id == id)
    }

    /// The character for a stored or requested id; an unknown id reads as the default.
    pub fn resolve(&self, id: &str) -> &AvatarManifest {
        self.find(id)
            .or_else(|| self.find(&self.default_character_id))
            .expect("a validated catalog holds its default character")
    }

    pub fn view(&self) -> AvatarCatalogView {
        AvatarCatalogView {
            default_character_id: self.default_character_id.clone(),
            characters: self.characters.iter().map(AvatarManifest::view).collect(),
        }
    }
}

/// The validated bundled catalog; a failure is a build defect, so it panics once, loudly.
pub fn bundled_catalog() -> &'static AvatarCatalog {
    static CATALOG: OnceLock<AvatarCatalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        let catalog = AvatarCatalog::from_json_str(BUNDLED_MANIFEST_JSON)
            .expect("bundled character catalog parses");
        catalog
            .validate()
            .expect("bundled character catalog is valid");
        catalog
    })
}

/// True for an id the bundle ships.
pub fn is_known_character_id(id: &str) -> bool {
    bundled_catalog().find(id).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::avatar::motion::IdleMotion;
    use serde_json::{json, Value};

    fn bundled() -> AvatarManifest {
        bundled_catalog().characters[0].clone()
    }

    #[test]
    fn the_bundled_catalog_holds_six_valid_characters_with_bolt_first() {
        let catalog = bundled_catalog();
        assert_eq!(catalog.default_character_id, DEFAULT_CHARACTER_ID);
        let named: Vec<_> = catalog
            .characters
            .iter()
            .map(|c| (c.id.as_str(), c.short_name.as_str()))
            .collect();
        assert_eq!(
            named,
            [
                ("bot-1", "Bolt"),
                ("bot-2", "Cog"),
                ("bot-3", "Pixel"),
                ("bot-4", "Rivet"),
                ("girl-1", "Juno"),
                ("holo-1", "Halo")
            ]
        );
        let m = bundled();
        assert_eq!(m.canvas_resolution, 512);
        assert_eq!(m.frames.len(), 6);
        assert_eq!(m.frames[&AvatarFrameKey::Concerned], "concerned.png");
        assert_eq!(m.emotion_to_frame.len(), 14);
    }

    fn bundled_doc() -> Value {
        serde_json::from_str::<Value>(BUNDLED_MANIFEST_JSON).unwrap()["characters"][0].clone()
    }

    fn catalog_doc() -> Value {
        serde_json::from_str(BUNDLED_MANIFEST_JSON).unwrap()
    }

    #[test]
    fn every_bundled_character_validates_and_maps_emotions_like_the_shared_fixture() {
        for c in &bundled_catalog().characters {
            c.validate().unwrap_or_else(|e| panic!("{}: {e}", c.id));
            assert_eq!(
                c.emotion_to_frame,
                crate::avatar::contract_emotion_to_frame(),
                "{}",
                c.id
            );
        }
    }

    #[test]
    fn an_unknown_id_resolves_to_bolt_and_a_known_id_to_itself() {
        let catalog = bundled_catalog();
        assert_eq!(catalog.resolve("holo-1").id, "holo-1");
        for unknown in ["", "skippy", "default", "BOT-1", "bot-9"] {
            assert_eq!(catalog.resolve(unknown).id, "bot-1", "{unknown:?}");
            assert!(!is_known_character_id(unknown), "{unknown:?}");
        }
        assert!(is_known_character_id("girl-1"));
    }

    #[test]
    fn a_duplicate_id_an_empty_list_or_a_missing_default_is_rejected() {
        let reject = |edit: fn(&mut Value)| {
            let mut doc = catalog_doc();
            edit(&mut doc);
            AvatarCatalog::from_json_str(&doc.to_string())
                .expect("edit stays parseable")
                .validate()
                .expect_err("validation must reject")
                .field
        };
        assert_eq!(
            reject(|d| d["characters"][1]["id"] = json!("bot-1")),
            "characters.id"
        );
        assert_eq!(reject(|d| d["characters"] = json!([])), "characters");
        assert_eq!(
            reject(|d| d["defaultCharacterId"] = json!("skippy")),
            "defaultCharacterId"
        );
        assert_eq!(
            reject(|d| d["characters"][2]["frames"]["idle"] = json!("../idle.png")),
            "frames.idle"
        );
    }

    #[test]
    fn the_catalog_view_lists_every_character_and_the_default() {
        let wire = serde_json::to_value(bundled_catalog().view()).unwrap();
        assert_eq!(wire["defaultCharacterId"], "bot-1");
        assert_eq!(wire["characters"].as_array().unwrap().len(), 6);
        assert_eq!(wire["characters"][4]["shortName"], "Juno");
        assert!(wire["characters"][0].get("isTransparent").is_none());
    }

    #[test]
    fn an_unknown_field_is_rejected_at_the_top_level_and_in_each_nested_object() {
        for nested in [None, Some("chatCrop"), Some("landmarks")] {
            let mut doc = bundled_doc();
            let target = match nested {
                Some(key) => &mut doc[key],
                None => &mut doc,
            };
            target["extra"] = json!(1);
            let err = AvatarManifest::from_json_str(&doc.to_string()).unwrap_err();
            assert!(
                err.to_string().contains("unknown field"),
                "{nested:?}: {err}"
            );
        }
    }

    #[test]
    fn an_extra_frame_key_is_rejected() {
        let mut doc = bundled_doc();
        doc["frames"]["sparkle"] = json!("sparkle.png");
        assert!(AvatarManifest::from_json_str(&doc.to_string()).is_err());
    }

    #[test]
    fn the_view_uses_the_contract_field_names_and_omits_is_transparent() {
        let wire = serde_json::to_value(bundled().view()).unwrap();
        let mut keys: Vec<_> = wire
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "accentHex",
                "canvasResolution",
                "chatCrop",
                "emotionToFrame",
                "frames",
                "id",
                "landmarks",
                "motion",
                "name",
                "schemaVersion",
                "shortName",
                "source"
            ]
        );
        assert_eq!(wire["landmarks"]["leftEyeUV"], json!([0.434, 0.582]));
        assert_eq!(wire["frames"]["idle"], "idle.png");
        assert_eq!(wire["emotionToFrame"]["sleepy"], "idle");
    }

    fn rejected_field(edit: impl FnOnce(&mut Value)) -> String {
        let mut doc = bundled_doc();
        edit(&mut doc);
        match AvatarManifest::from_json_str(&doc.to_string()) {
            Ok(m) => m.validate().expect_err("validation must reject").field,
            Err(e) => panic!("edit must stay parseable: {e}"),
        }
    }

    #[test]
    fn the_bundled_manifest_validates_and_maps_emotions_like_the_shared_fixture() {
        let m = bundled();
        m.validate().expect("bundled manifest is valid");
        assert_eq!(
            m.emotion_to_frame,
            crate::avatar::contract_emotion_to_frame()
        );
    }

    #[test]
    fn a_wrong_schema_version_is_rejected() {
        assert_eq!(
            rejected_field(|d| d["schemaVersion"] = json!("2.0.0")),
            "schemaVersion"
        );
    }

    #[test]
    fn an_empty_or_overlong_id_or_short_name_is_rejected() {
        assert_eq!(rejected_field(|d| d["id"] = json!("")), "id");
        assert_eq!(rejected_field(|d| d["id"] = json!("x".repeat(65))), "id");
        assert_eq!(rejected_field(|d| d["shortName"] = json!("")), "shortName");
        assert_eq!(
            rejected_field(|d| d["shortName"] = json!("x".repeat(65))),
            "shortName"
        );
    }

    #[test]
    fn a_canvas_resolution_other_than_512_is_rejected() {
        assert_eq!(
            rejected_field(|d| d["canvasResolution"] = json!(1024)),
            "canvasResolution"
        );
    }

    #[test]
    fn a_malformed_accent_colour_is_rejected() {
        for bad in ["fb923c", "#fb923", "#fb923cc", "#gggggg", ""] {
            assert_eq!(rejected_field(|d| d["accentHex"] = json!(bad)), "accentHex");
        }
    }

    #[test]
    fn a_landmark_outside_zero_to_one_is_rejected() {
        assert_eq!(
            rejected_field(|d| d["landmarks"]["leftEyeUV"] = json!([1.2, 0.5])),
            "landmarks.leftEyeUV"
        );
        assert_eq!(
            rejected_field(|d| d["landmarks"]["mouthRadiusUV"] = json!([0.1, -0.1])),
            "landmarks.mouthRadiusUV"
        );
    }

    #[test]
    fn a_missing_frame_key_is_rejected() {
        assert_eq!(
            rejected_field(|d| {
                d["frames"].as_object_mut().unwrap().remove("thinking");
            }),
            "frames"
        );
    }

    #[test]
    fn a_frame_name_that_is_not_a_bare_png_is_rejected() {
        for bad in [
            "a/idle.png",
            "a\\idle.png",
            "..idle.png",
            "C:idle.png",
            "idle.jpg",
            ".png",
            "",
        ] {
            assert_eq!(
                rejected_field(|d| d["frames"]["idle"] = json!(bad)),
                "frames.idle"
            );
        }
    }

    #[test]
    fn an_unmapped_emotion_is_rejected() {
        assert_eq!(
            rejected_field(|d| {
                d["emotionToFrame"].as_object_mut().unwrap().remove("smug");
            }),
            "emotionToFrame"
        );
    }

    #[test]
    fn an_unknown_emotion_or_frame_name_in_the_map_fails_parsing() {
        let mut doc = bundled_doc();
        doc["emotionToFrame"]["idle"] = json!("nope");
        assert!(AvatarManifest::from_json_str(&doc.to_string()).is_err());
        let mut doc = bundled_doc();
        doc["emotionToFrame"]["gleeful"] = json!("idle");
        assert!(AvatarManifest::from_json_str(&doc.to_string()).is_err());
    }

    #[test]
    fn motion_is_read_from_a_manifest_and_defaults_to_float_and_blink_when_absent() {
        let mut doc = bundled_doc();
        doc.as_object_mut().unwrap().remove("motion");
        let absent = AvatarManifest::from_json_str(&doc.to_string()).unwrap();
        assert_eq!(absent.motion, AvatarMotion::default());
        assert_eq!(absent.view().motion, AvatarMotion::default());

        doc["motion"] = json!({ "idle": "sway", "blink": false });
        let set = AvatarManifest::from_json_str(&doc.to_string()).unwrap();
        assert_eq!(set.motion.idle, IdleMotion::Sway);
        assert!(!set.motion.blink);
        let wire = serde_json::to_value(set.view()).unwrap();
        assert_eq!(wire["motion"], json!({ "idle": "sway", "blink": false }));
    }

    #[test]
    fn an_unknown_idle_value_or_motion_field_fails_parsing() {
        for bad in [json!({ "idle": "spin" }), json!({ "wobble": true })] {
            let mut doc = bundled_doc();
            doc["motion"] = bad;
            assert!(AvatarManifest::from_json_str(&doc.to_string()).is_err());
        }
    }

    #[test]
    fn juno_breathes_and_halo_keeps_the_default_float() {
        let catalog = bundled_catalog();
        assert_eq!(
            catalog.find("girl-1").unwrap().motion.idle,
            IdleMotion::Breathe
        );
        assert_eq!(
            catalog.find("holo-1").unwrap().motion,
            AvatarMotion::default()
        );
    }
}

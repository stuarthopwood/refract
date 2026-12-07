use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::emotion::{AvatarEmotion, AvatarFrameKey};

/// The one character v1 ships; its frames are the renderer's bundled PNGs, named here.
pub const BUNDLED_MANIFEST_JSON: &str = include_str!("../../resources/character/manifest.json");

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
}

/// The six bundled base frames (`AvatarFrameKey` has exactly this many variants).
const FRAME_KEY_COUNT: usize = 6;

/// A violated manifest rule, naming the offending field (FR-009).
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

fn frame_key_name(key: AvatarFrameKey) -> String {
    serde_json::to_value(key)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default()
}

impl AvatarManifest {
    pub fn from_json_str(json: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(json)
    }

    pub fn view(&self) -> AvatarManifestView {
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
        }
    }

    /// Checks every FR-009 rule; the first violation names its field.
    pub fn validate(&self) -> Result<(), ManifestError> {
        if self.schema_version != "1.0.0" {
            return Err(ManifestError::new("schemaVersion", "must be 1.0.0"));
        }
        for (field, value) in [("id", &self.id), ("shortName", &self.short_name)] {
            if value.is_empty() || value.chars().count() > 64 {
                return Err(ManifestError::new(field, "must be 1 to 64 characters"));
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
                    format!("frames.{}", frame_key_name(*key)),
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn bundled() -> AvatarManifest {
        AvatarManifest::from_json_str(BUNDLED_MANIFEST_JSON).expect("bundled manifest parses")
    }

    #[test]
    fn the_bundled_manifest_parses_with_six_frames_and_fourteen_emotions() {
        let m = bundled();
        assert_eq!(
            (m.id.as_str(), m.short_name.as_str()),
            ("default", "Default")
        );
        assert_eq!(m.canvas_resolution, 512);
        assert_eq!(m.frames.len(), 6);
        assert_eq!(m.frames[&AvatarFrameKey::Concerned], "concerned.png");
        assert_eq!(m.emotion_to_frame.len(), 14);
    }

    #[test]
    fn an_unknown_field_is_rejected_at_the_top_level_and_in_each_nested_object() {
        for nested in [None, Some("chatCrop"), Some("landmarks")] {
            let mut doc: Value = serde_json::from_str(BUNDLED_MANIFEST_JSON).unwrap();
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
        let mut doc: Value = serde_json::from_str(BUNDLED_MANIFEST_JSON).unwrap();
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
                "name",
                "schemaVersion",
                "shortName"
            ]
        );
        assert_eq!(wire["landmarks"]["leftEyeUV"], json!([0.405, 0.468]));
        assert_eq!(wire["frames"]["idle"], "idle.png");
        assert_eq!(wire["emotionToFrame"]["sleepy"], "idle");
    }

    fn rejected_field(edit: impl FnOnce(&mut Value)) -> String {
        let mut doc: Value = serde_json::from_str(BUNDLED_MANIFEST_JSON).unwrap();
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
        let mut doc: Value = serde_json::from_str(BUNDLED_MANIFEST_JSON).unwrap();
        doc["emotionToFrame"]["idle"] = json!("nope");
        assert!(AvatarManifest::from_json_str(&doc.to_string()).is_err());
        let mut doc: Value = serde_json::from_str(BUNDLED_MANIFEST_JSON).unwrap();
        doc["emotionToFrame"]["gleeful"] = json!("idle");
        assert!(AvatarManifest::from_json_str(&doc.to_string()).is_err());
    }
}

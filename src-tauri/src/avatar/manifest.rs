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
}

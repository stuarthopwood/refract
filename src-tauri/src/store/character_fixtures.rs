// Shared test fixtures for the character pack readers, so every reader's tests build the same valid pack.

use std::fs;
use std::path::Path;

use serde_json::json;

const FRAMES: [&str; 6] = [
    "idle",
    "working",
    "thinking",
    "excited",
    "surprised",
    "concerned",
];

/// Just the PNG signature and IHDR: all `check_png_header` reads.
pub(crate) fn png(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(&13u32.to_be_bytes());
    bytes.extend_from_slice(b"IHDR");
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes.extend_from_slice(&[8, 6, 0, 0, 0]);
    bytes
}

/// A valid manifest for `id` naming the six fixed frame files, with no `motion`.
pub(crate) fn manifest_json(id: &str) -> String {
    json!({
        "schemaVersion": "1.0.0",
        "id": id,
        "name": "Rivet character",
        "shortName": "Rivet",
        "isTransparent": true,
        "canvasResolution": 512,
        "accentHex": "#59cfc0",
        "chatCrop": { "scale": 1.32, "focusY": 0.49 },
        "landmarks": {
            "origin": "bottom-left-uv",
            "leftEyeUV": [0.434, 0.582],
            "rightEyeUV": [0.654, 0.584],
            "eyeRadiusUV": [0.046, 0.024],
            "mouthUV": [0.549, 0.525],
            "mouthRadiusUV": [0.034, 0.012],
            "lidColorLinear": [0.22, 0.24, 0.28]
        },
        "frames": {
            "idle": "idle.png",
            "working": "working.png",
            "thinking": "thinking.png",
            "excited": "excited.png",
            "surprised": "surprised.png",
            "concerned": "concerned.png"
        },
        "emotionToFrame": {
            "idle": "idle", "happy": "idle", "listening": "idle", "sleepy": "idle",
            "working": "working",
            "thinking": "thinking", "waiting": "thinking", "smug": "thinking",
            "excited": "excited", "amused": "excited",
            "surprised": "surprised", "confused": "surprised",
            "concerned": "concerned", "sad": "concerned"
        }
    })
    .to_string()
}

/// Writes `manifest.json` and the six 512 by 512 frames into `dir`, creating it.
pub(crate) fn write_pack(dir: &Path, id: &str) {
    fs::create_dir_all(dir).unwrap();
    fs::write(dir.join("manifest.json"), manifest_json(id)).unwrap();
    for frame in FRAMES {
        fs::write(dir.join(format!("{frame}.png")), png(512, 512)).unwrap();
    }
}

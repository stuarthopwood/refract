use super::*;

use std::fs;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::json;

use crate::test_scratch;

const FRAMES: [&str; 6] = [
    "idle",
    "working",
    "thinking",
    "excited",
    "surprised",
    "concerned",
];
const SECRET: &str = "SECRET-TOKEN-123";
/// The wording shared by the folder, frame and manifest link rejections.
const LINK_REASON: &str = "link, which Refract never follows";

fn png(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(&13u32.to_be_bytes());
    bytes.extend_from_slice(b"IHDR");
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes.extend_from_slice(&[8, 6, 0, 0, 0]);
    bytes
}

fn manifest(id: &str) -> serde_json::Value {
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
}

fn data_dir() -> PathBuf {
    let dir = test_scratch::path("data");
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// Writes a valid pack named `id` under `<data>/characters` and returns its folder.
fn write_pack(data: &Path, id: &str) -> PathBuf {
    let dir = characters_dir(data).join(id);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("manifest.json"), manifest(id).to_string()).unwrap();
    for frame in FRAMES {
        fs::write(dir.join(format!("{frame}.png")), png(512, 512)).unwrap();
    }
    dir
}

fn only_rejection(scan: &PackScan) -> &RejectedPack {
    assert!(scan.packs.is_empty(), "{:?}", scan.packs);
    assert_eq!(scan.rejected.len(), 1, "{:?}", scan.rejected);
    &scan.rejected[0]
}

#[test]
fn a_missing_characters_dir_is_an_empty_scan() {
    let scan = scan(&data_dir(), &[]);
    assert!(scan.packs.is_empty());
    assert!(scan.rejected.is_empty());
}

#[test]
fn lists_a_valid_pack() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let scan = scan(&data, &["bot-1"]);
    assert!(scan.rejected.is_empty(), "{:?}", scan.rejected);
    assert_eq!(scan.packs.len(), 1);
    assert_eq!(scan.packs[0].id, "rivet");
    assert_eq!(scan.packs[0].manifest.name, "Rivet character");
    assert_eq!(scan.packs[0].dir, dir);
}

#[test]
fn packs_sort_by_folder_name() {
    let data = data_dir();
    for id in ["zed", "alpha", "mid"] {
        write_pack(&data, id);
    }
    let ids: Vec<_> = scan(&data, &[]).packs.into_iter().map(|p| p.id).collect();
    assert_eq!(ids, ["alpha", "mid", "zed"]);
}

#[test]
fn a_folder_name_outside_the_id_rule_is_rejected_in_folder_order() {
    let data = data_dir();
    let long = "a".repeat(41);
    for name in ["UPPER", "under_score", "-lead", long.as_str()] {
        fs::create_dir_all(characters_dir(&data).join(name)).unwrap();
    }
    write_pack(&data, &"b".repeat(40));
    let scan = scan(&data, &[]);
    assert_eq!(scan.packs.len(), 1, "a 40 character id is allowed");
    let folders: Vec<_> = scan.rejected.iter().map(|r| r.folder.as_str()).collect();
    assert_eq!(folders, ["-lead", "UPPER", long.as_str(), "under_score"]);
    for row in &scan.rejected {
        assert_eq!(row.file, None);
        assert!(row.reason.contains("1 to 40"), "{}", row.reason);
    }
}

#[test]
fn a_bundled_id_clash_is_rejected() {
    let data = data_dir();
    write_pack(&data, "bot-1");
    let scan = scan(&data, &["bot-1", "bot-2"]);
    let row = only_rejection(&scan);
    assert_eq!(row.folder, "bot-1");
    assert!(row.reason.contains("bundled"), "{}", row.reason);
}

#[test]
fn a_manifest_id_that_differs_from_the_folder_is_rejected() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    fs::write(dir.join("manifest.json"), manifest("other").to_string()).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("manifest.json"));
    assert!(row.reason.contains("folder name"), "{}", row.reason);
}

#[test]
fn a_manifest_over_64_kib_is_rejected_by_size_alone() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    // Trailing spaces keep it valid JSON, so only the size check can reject it.
    let mut text = manifest("rivet").to_string();
    text.push_str(&" ".repeat(64 * 1024 + 1 - text.len()));
    fs::write(dir.join("manifest.json"), text).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("manifest.json"));
    assert!(row.reason.contains("64 KiB"), "{}", row.reason);
}

#[test]
fn a_manifest_of_exactly_64_kib_passes_the_size_rule() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let mut text = manifest("rivet").to_string();
    text.push_str(&" ".repeat(64 * 1024 - text.len()));
    fs::write(dir.join("manifest.json"), text).unwrap();
    let scan = scan(&data, &[]);
    assert!(scan.rejected.is_empty(), "{:?}", scan.rejected);
    assert_eq!(scan.packs.len(), 1);
}

#[test]
fn invalid_json_is_rejected_without_echoing_the_file() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    fs::write(dir.join("manifest.json"), format!("{SECRET} is not json")).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("manifest.json"));
    assert!(!row.reason.contains(SECRET), "{}", row.reason);
}

#[test]
fn an_unknown_manifest_field_is_rejected_without_echoing_the_file() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let mut doc = manifest("rivet");
    doc["mood"] = json!(SECRET);
    fs::write(dir.join("manifest.json"), doc.to_string()).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("manifest.json"));
    assert!(!row.reason.contains(SECRET), "{}", row.reason);
    assert!(!row.reason.contains("mood"), "{}", row.reason);
}

#[test]
fn a_manifest_that_fails_the_schema_names_the_field() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let mut doc = manifest("rivet");
    doc["canvasResolution"] = json!(1024);
    fs::write(dir.join("manifest.json"), doc.to_string()).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("manifest.json"));
    assert!(row.reason.contains("canvasResolution"), "{}", row.reason);
}

#[test]
fn frames_must_use_the_bundled_file_names() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let mut doc = manifest("rivet");
    doc["frames"]["idle"] = json!("my-idle.png");
    fs::write(dir.join("manifest.json"), doc.to_string()).unwrap();
    fs::write(dir.join("my-idle.png"), png(512, 512)).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("manifest.json"));
    assert!(row.reason.contains("idle"), "{}", row.reason);
}

#[test]
fn a_missing_frame_rejects_the_pack_and_names_the_file() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    fs::remove_file(dir.join("concerned.png")).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.folder, "rivet");
    assert_eq!(row.file.as_deref(), Some("concerned.png"));
    assert!(row.reason.contains("missing"), "{}", row.reason);
}

#[test]
fn a_frame_over_2_mib_is_rejected_and_one_at_2_mib_is_not() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let mut at_limit = png(512, 512);
    at_limit.resize(2 * 1024 * 1024, 0);
    fs::write(dir.join("working.png"), &at_limit).unwrap();
    assert_eq!(scan(&data, &[]).packs.len(), 1);

    at_limit.push(0);
    fs::write(dir.join("excited.png"), at_limit).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("excited.png"));
    assert!(row.reason.contains("2 MiB"), "{}", row.reason);
}

#[test]
fn the_frame_size_is_judged_before_the_header() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    fs::write(dir.join("excited.png"), vec![0u8; 2 * 1024 * 1024 + 1]).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("excited.png"));
    assert!(row.reason.contains("2 MiB"), "{}", row.reason);
}

#[test]
fn a_frame_without_a_png_header_is_rejected_without_echoing_it() {
    let secret_text = format!("{SECRET} padded out to be longer than a PNG header needs");
    let wrong_chunk = {
        let mut bytes = png(512, 512);
        bytes[12..16].copy_from_slice(b"IDAT");
        bytes
    };
    let wrong_ihdr_length = {
        let mut bytes = png(512, 512);
        bytes[8..12].copy_from_slice(&12u32.to_be_bytes());
        bytes
    };
    let cases: [Vec<u8>; 5] = [
        secret_text.into_bytes(),
        b"\x89PNG\r\n\x1a\n".to_vec(),
        Vec::new(),
        wrong_chunk,
        wrong_ihdr_length,
    ];
    for bytes in cases {
        let data = data_dir();
        let dir = write_pack(&data, "rivet");
        fs::write(dir.join("idle.png"), bytes).unwrap();
        let scan = scan(&data, &[]);
        let row = only_rejection(&scan);
        assert_eq!(row.file.as_deref(), Some("idle.png"));
        assert!(row.reason.contains("PNG"), "{}", row.reason);
        assert!(!row.reason.contains(SECRET), "{}", row.reason);
    }
}

#[test]
fn a_frame_that_is_not_512_by_512_is_rejected_and_names_the_file() {
    for (w, h) in [(256, 512), (512, 511), (1024, 1024)] {
        let data = data_dir();
        let dir = write_pack(&data, "rivet");
        fs::write(dir.join("thinking.png"), png(w, h)).unwrap();
        let scan = scan(&data, &[]);
        let row = only_rejection(&scan);
        assert_eq!(row.file.as_deref(), Some("thinking.png"), "{w}x{h}");
        assert!(row.reason.contains("512"), "{}", row.reason);
    }
}

#[test]
fn one_bad_frame_rejects_the_whole_pack_but_not_its_neighbours() {
    let data = data_dir();
    write_pack(&data, "good");
    let bad = write_pack(&data, "bad");
    fs::write(bad.join("surprised.png"), png(8, 8)).unwrap();
    let scan = scan(&data, &[]);
    assert_eq!(scan.packs.len(), 1);
    assert_eq!(scan.packs[0].id, "good");
    assert_eq!(scan.rejected.len(), 1);
    assert_eq!(scan.rejected[0].folder, "bad");
}

#[test]
fn folders_after_the_fiftieth_are_not_read_and_get_one_nameless_row() {
    let data = data_dir();
    for n in 1..=53 {
        write_pack(&data, &format!("p{n:02}"));
    }
    let scan = scan(&data, &[]);
    assert_eq!(scan.packs.len(), MAX_PACKS);
    assert_eq!(scan.packs.last().unwrap().id, "p50");
    assert_eq!(scan.rejected.len(), 1, "{:?}", scan.rejected);
    assert_eq!(scan.rejected[0].folder, "");
    assert_eq!(scan.rejected[0].file, None);
    assert_eq!(
        scan.rejected[0].reason,
        "3 more character folders were not read; the limit is 50"
    );
}

#[test]
fn a_single_folder_past_the_limit_gets_the_singular_row() {
    let data = data_dir();
    for n in 1..=51 {
        write_pack(&data, &format!("p{n:02}"));
    }
    let scan = scan(&data, &[]);
    assert_eq!(scan.rejected.len(), 1, "{:?}", scan.rejected);
    assert_eq!(
        scan.rejected[0].reason,
        "1 more character folder was not read; the limit is 50"
    );
}

#[test]
fn exactly_fifty_folders_give_no_overflow_row() {
    let data = data_dir();
    for n in 1..=50 {
        write_pack(&data, &format!("p{n:02}"));
    }
    let scan = scan(&data, &[]);
    assert_eq!(scan.packs.len(), 50);
    assert!(scan.rejected.is_empty());
}

#[test]
fn entries_that_are_not_folders_are_ignored() {
    let data = data_dir();
    write_pack(&data, "rivet");
    fs::write(characters_dir(&data).join("README.txt"), "notes").unwrap();
    fs::write(characters_dir(&data).join("stray-id"), "notes").unwrap();
    let scan = scan(&data, &[]);
    assert_eq!(scan.packs.len(), 1);
    assert!(scan.rejected.is_empty(), "{:?}", scan.rejected);
}

#[test]
fn more_than_1000_entries_give_one_row_and_no_partial_catalogue() {
    let data = data_dir();
    write_pack(&data, "rivet");
    let root = characters_dir(&data);
    // The pack is entry 1; 999 files reach exactly the limit.
    for n in 0..MAX_ENTRIES - 1 {
        fs::write(root.join(format!("f{n:04}")), "").unwrap();
    }
    let at_limit = scan(&data, &[]);
    assert!(at_limit.rejected.is_empty(), "{:?}", at_limit.rejected);
    assert_eq!(at_limit.packs.len(), 1, "1000 entries are read");
    assert!(load(&data, &[], "rivet").is_ok());

    fs::write(root.join("one-too-many"), "").unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.folder, "");
    assert_eq!(row.file, None);
    assert_eq!(
        row.reason,
        "the characters folder has too many entries (the limit is 1000)"
    );
}

#[test]
fn load_and_get_frame_refuse_a_characters_folder_with_more_than_1000_entries() {
    let data = data_dir();
    write_pack(&data, "rivet");
    let root = characters_dir(&data);
    for n in 0..MAX_ENTRIES {
        fs::write(root.join(format!("f{n:04}")), "").unwrap();
    }
    let reason = "the characters folder has too many entries (the limit is 1000)";
    assert_eq!(
        load(&data, &[], "rivet").unwrap_err(),
        FrameError::Invalid(reason.to_string())
    );
    assert_eq!(
        read_frame_data_url(&data, &[], "rivet", AvatarFrameKey::Idle),
        Err(FrameError::Invalid(reason.to_string()))
    );
}

#[cfg(windows)]
#[test]
fn a_junction_as_the_pack_folder_is_rejected() {
    let data = data_dir();
    let real = write_pack(&data, "real");
    let link = characters_dir(&data).join("linked");
    test_scratch::make_junction(&link, &real);
    // The target's id equals the linked name, so only the link check can reject it.
    fs::write(real.join("manifest.json"), manifest("linked").to_string()).unwrap();
    let scan = scan(&data, &[]);
    assert_eq!(scan.packs.len(), 0, "{:?}", scan.packs);
    let row = scan.rejected.iter().find(|r| r.folder == "linked").unwrap();
    assert_eq!(row.file, None);
    assert!(row.reason.contains(LINK_REASON), "{}", row.reason);
}

#[cfg(windows)]
#[test]
fn a_junctioned_frame_is_rejected() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let target = test_scratch::path("elsewhere");
    fs::create_dir_all(&target).unwrap();
    fs::remove_file(dir.join("idle.png")).unwrap();
    test_scratch::make_junction(&dir.join("idle.png"), &target);
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("idle.png"));
    assert!(row.reason.contains(LINK_REASON), "{}", row.reason);
}

#[cfg(windows)]
#[test]
fn a_junctioned_manifest_is_rejected() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let target = test_scratch::path("elsewhere");
    fs::create_dir_all(&target).unwrap();
    // A junction is a directory, so only the link check can name it before the manifest is parsed.
    fs::remove_file(dir.join("manifest.json")).unwrap();
    test_scratch::make_junction(&dir.join("manifest.json"), &target);
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("manifest.json"));
    assert!(row.reason.contains(LINK_REASON), "{}", row.reason);
}

#[cfg(unix)]
#[test]
fn a_symlinked_frame_is_rejected() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let outside = test_scratch::path("outside");
    fs::copy(dir.join("idle.png"), &outside).unwrap();
    fs::remove_file(dir.join("idle.png")).unwrap();
    std::os::unix::fs::symlink(&outside, dir.join("idle.png")).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("idle.png"));
    assert!(row.reason.contains(LINK_REASON), "{}", row.reason);
}

#[cfg(unix)]
#[test]
fn a_symlinked_manifest_is_rejected() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let outside = test_scratch::path("outside");
    // The target is a valid manifest with a matching id, so only the link check can reject it.
    fs::copy(dir.join("manifest.json"), &outside).unwrap();
    fs::remove_file(dir.join("manifest.json")).unwrap();
    std::os::unix::fs::symlink(&outside, dir.join("manifest.json")).unwrap();
    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.file.as_deref(), Some("manifest.json"));
    assert!(row.reason.contains(LINK_REASON), "{}", row.reason);
}

#[cfg(unix)]
#[test]
fn a_symlink_as_the_pack_folder_is_rejected() {
    let data = data_dir();
    let real = write_pack(&data, "real");
    std::os::unix::fs::symlink(&real, characters_dir(&data).join("linked")).unwrap();
    // The target's id equals the linked name, so only the link check can reject it.
    fs::write(real.join("manifest.json"), manifest("linked").to_string()).unwrap();
    let scan = scan(&data, &[]);
    assert_eq!(scan.packs.len(), 0, "{:?}", scan.packs);
    let row = scan.rejected.iter().find(|r| r.folder == "linked").unwrap();
    assert_eq!(row.file, None);
    assert!(row.reason.contains(LINK_REASON), "{}", row.reason);
}

#[test]
fn read_frame_data_url_returns_the_frame_bytes_as_a_png_data_url() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    let mut bytes = png(512, 512);
    bytes.extend_from_slice(b"payload");
    fs::write(dir.join("excited.png"), &bytes).unwrap();
    let url = read_frame_data_url(&data, &[], "rivet", AvatarFrameKey::Excited).unwrap();
    assert_eq!(
        url,
        format!("data:image/png;base64,{}", BASE64.encode(bytes))
    );
}

#[test]
fn read_frame_data_url_is_not_found_for_an_unknown_or_malformed_id() {
    let data = data_dir();
    write_pack(&data, "rivet");
    for id in ["nobody", "../rivet", ""] {
        assert_eq!(
            read_frame_data_url(&data, &[], id, AvatarFrameKey::Idle),
            Err(FrameError::NotFound),
            "{id}"
        );
    }
}

#[test]
fn read_frame_data_url_revalidates_a_pack_that_has_since_become_bad() {
    let data = data_dir();
    let dir = write_pack(&data, "rivet");
    assert!(read_frame_data_url(&data, &[], "rivet", AvatarFrameKey::Working).is_ok());
    fs::remove_file(dir.join("idle.png")).unwrap();
    match read_frame_data_url(&data, &[], "rivet", AvatarFrameKey::Working) {
        Err(FrameError::Invalid(reason)) => {
            assert!(reason.contains("idle.png"), "{reason}");
        }
        other => panic!("expected Invalid, got {other:?}"),
    }
}

#[test]
fn read_frame_data_url_rejects_a_pack_whose_id_became_bundled() {
    let data = data_dir();
    write_pack(&data, "rivet");
    assert!(matches!(
        read_frame_data_url(&data, &["rivet"], "rivet", AvatarFrameKey::Idle),
        Err(FrameError::Invalid(_))
    ));
}

#[cfg(windows)]
#[test]
fn read_frame_data_url_rejects_a_junctioned_pack_folder() {
    let data = data_dir();
    let real = write_pack(&data, "real");
    test_scratch::make_junction(&characters_dir(&data).join("linked"), &real);
    // The target's id equals the linked name, so only the link check can reject it.
    fs::write(real.join("manifest.json"), manifest("linked").to_string()).unwrap();
    match read_frame_data_url(&data, &[], "linked", AvatarFrameKey::Idle) {
        Err(FrameError::Invalid(reason)) => assert!(reason.contains(LINK_REASON), "{reason}"),
        other => panic!("expected a link rejection, got {other:?}"),
    }
}

#[test]
fn load_validates_only_the_one_folder_asked_for() {
    let data = data_dir();
    write_pack(&data, "good");
    let bad = write_pack(&data, "bad");
    fs::write(bad.join("idle.png"), png(8, 8)).unwrap();
    assert_eq!(load(&data, &[], "good").unwrap().id, "good");
    assert!(matches!(
        load(&data, &[], "bad"),
        Err(FrameError::Invalid(_))
    ));
    assert!(matches!(
        load(&data, &[], "absent"),
        Err(FrameError::NotFound)
    ));
}

#[test]
fn the_fifty_first_pack_is_not_found_by_load_and_by_get_frame() {
    let data = data_dir();
    for n in 1..=51 {
        write_pack(&data, &format!("p{n:02}"));
    }
    assert!(load(&data, &[], "p50").is_ok());
    assert!(matches!(load(&data, &[], "p51"), Err(FrameError::NotFound)));
    assert_eq!(
        read_frame_data_url(&data, &[], "p51", AvatarFrameKey::Idle),
        Err(FrameError::NotFound)
    );
}

#[cfg(windows)]
#[test]
fn a_junctioned_characters_folder_is_refused_by_scan_load_and_get_frame() {
    let data = data_dir();
    let elsewhere = test_scratch::path("elsewhere-data");
    fs::create_dir_all(&elsewhere).unwrap();
    write_pack(&elsewhere, "rivet");
    test_scratch::make_junction(&characters_dir(&data), &characters_dir(&elsewhere));

    let scan = scan(&data, &[]);
    let row = only_rejection(&scan);
    assert_eq!(row.folder, "");
    assert_eq!(row.file, None);
    assert_eq!(
        row.reason,
        "the characters folder is a link and was not read"
    );
    assert!(matches!(
        load(&data, &[], "rivet"),
        Err(FrameError::Invalid(_))
    ));
    assert!(matches!(
        read_frame_data_url(&data, &[], "rivet", AvatarFrameKey::Idle),
        Err(FrameError::Invalid(_))
    ));
}

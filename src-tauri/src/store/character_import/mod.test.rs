use super::*;

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::json;

use crate::store::character_fixtures::{manifest_json, png};
use crate::store::character_packs::{
    characters_dir, scan, MANIFEST_FILE, MAX_ENTRIES, MAX_ID_CHARS, MAX_PACKS,
};
use crate::test_scratch;

const FRAMES: [&str; 6] = [
    "idle",
    "working",
    "thinking",
    "excited",
    "surprised",
    "concerned",
];
const BUNDLED: &[&str] = &["bot-1"];

fn data_dir() -> PathBuf {
    let dir = test_scratch::path("data");
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// A pack folder outside the data dir, as the developer would pick it; `id` is written as given.
fn source(id: &str, side: u32) -> ImportSource {
    let dir = test_scratch::path("src");
    fs::create_dir_all(&dir).unwrap();
    let mut doc: serde_json::Value = serde_json::from_str(&manifest_json("rivet")).unwrap();
    doc["id"] = json!(id);
    fs::write(dir.join(MANIFEST_FILE), doc.to_string()).unwrap();
    for frame in FRAMES {
        fs::write(dir.join(format!("{frame}.png")), png(side, side)).unwrap();
    }
    ImportSource::Folder(dir)
}

fn import(data: &Path, id: &str) -> Result<ImportedPack, ImportError> {
    import_pack(data, BUNDLED, source(id, 512))
}

/// Names and sizes, sorted, so a refused import can be shown to change nothing.
fn listing(dir: &Path) -> Vec<(String, u64)> {
    let mut out: Vec<(String, u64)> = fs::read_dir(dir)
        .unwrap()
        .map(|entry| {
            let entry = entry.unwrap();
            let name = entry.file_name().to_string_lossy().into_owned();
            (name, entry.metadata().unwrap().len())
        })
        .collect();
    out.sort();
    out
}

fn staging_dirs(data: &Path) -> Vec<String> {
    listing(data)
        .into_iter()
        .map(|(name, _)| name)
        .filter(|name| name.starts_with("character-import-"))
        .collect()
}

fn characters_with_files(data: &Path, count: usize) -> PathBuf {
    let root = characters_dir(data);
    fs::create_dir_all(&root).unwrap();
    for n in 0..count {
        fs::write(root.join(format!("f{n:04}.txt")), b"").unwrap();
    }
    root
}

fn scanned_ids(data: &Path) -> Vec<String> {
    let scan = scan(data, BUNDLED);
    assert!(scan.rejected.is_empty(), "{:?}", scan.rejected);
    scan.packs.into_iter().map(|pack| pack.id).collect()
}

#[test]
fn imports_a_pack_that_the_next_scan_lists() {
    let data = data_dir();
    let imported = import(&data, "rivet").unwrap();
    assert_eq!(
        imported,
        ImportedPack {
            id: "rivet".into(),
            name: "Rivet character".into(),
            short_name: "Rivet".into(),
        }
    );
    assert_eq!(scanned_ids(&data), ["rivet"]);
    let mut expected: Vec<String> = FRAMES.iter().map(|f| format!("{f}.png")).collect();
    expected.push(MANIFEST_FILE.to_string());
    expected.sort();
    let written: Vec<String> = listing(&characters_dir(&data).join("rivet"))
        .into_iter()
        .map(|(name, _)| name)
        .collect();
    assert_eq!(written, expected);
    assert!(staging_dirs(&data).is_empty());
}

#[test]
fn a_bundled_id_collides_ignoring_case() {
    let data = data_dir();
    let refused = import_pack(&data, &["Rivet"], source("rivet", 512));
    assert_eq!(refused, Err(ImportError::ExistsBuiltin("rivet".into())));
    assert!(!characters_dir(&data).join("rivet").exists());
}

#[test]
fn an_installed_pack_collides() {
    let data = data_dir();
    import(&data, "rivet").unwrap();
    let before = listing(&characters_dir(&data).join("rivet"));
    assert_eq!(
        import(&data, "rivet"),
        Err(ImportError::ExistsInstalled("rivet".into()))
    );
    assert_eq!(listing(&characters_dir(&data).join("rivet")), before);
    assert!(staging_dirs(&data).is_empty());
}

#[test]
fn a_rejected_folder_collides_ignoring_case() {
    let data = data_dir();
    fs::create_dir_all(characters_dir(&data).join("RIVET")).unwrap();
    assert_eq!(
        import(&data, "rivet"),
        Err(ImportError::ExistsRejected("rivet".into()))
    );
}

#[test]
fn windows_reserved_names_are_invalid() {
    let data = data_dir();
    for id in ["con", "prn", "aux", "nul", "com0", "com9", "lpt1", "lpt9"] {
        let refused = import(&data, id);
        assert!(
            matches!(refused, Err(ImportError::Invalid(_))),
            "{id}: {refused:?}"
        );
    }
    assert!(!characters_dir(&data).exists());
}

#[test]
fn names_that_only_start_like_reserved_ones_import() {
    let data = data_dir();
    import(&data, "console").unwrap();
    import(&data, "com10").unwrap();
    assert_eq!(scanned_ids(&data), ["com10", "console"]);
}

#[test]
fn a_frame_of_the_wrong_size_is_invalid() {
    let data = data_dir();
    let refused = import_pack(&data, BUNDLED, source("rivet", 256));
    match refused {
        Err(ImportError::Invalid(reason)) => {
            assert!(reason.contains("not 512 by 512 pixels"), "{reason}")
        }
        other => panic!("{other:?}"),
    }
    assert!(!characters_dir(&data).join("rivet").exists());
    assert!(staging_dirs(&data).is_empty());
}

#[test]
fn fifty_folders_is_the_limit() {
    let data = data_dir();
    let root = characters_dir(&data);
    for n in 0..MAX_PACKS {
        fs::create_dir_all(root.join(format!("pack-{n:02}"))).unwrap();
    }
    let before = listing(&root);
    assert!(matches!(import(&data, "rivet"), Err(ImportError::Limit(_))));
    assert_eq!(listing(&root), before);
    assert!(staging_dirs(&data).is_empty());
}

#[test]
fn imports_into_a_root_holding_one_entry_under_the_cap() {
    let data = data_dir();
    characters_with_files(&data, MAX_ENTRIES - 1);
    import(&data, "rivet").unwrap();
    assert_eq!(scanned_ids(&data), ["rivet"]);
}

#[test]
fn a_root_holding_the_entry_cap_is_refused_and_left_untouched() {
    let data = data_dir();
    let root = characters_with_files(&data, MAX_ENTRIES);
    let before = listing(&root);
    assert!(matches!(
        import(&data, "rivet"),
        Err(ImportError::FolderFull(_))
    ));
    assert_eq!(listing(&root), before);
    assert!(staging_dirs(&data).is_empty());
}

#[test]
fn unsafe_ids_are_invalid_and_leave_the_data_dir_untouched() {
    let data = data_dir();
    let too_long = "x".repeat(41);
    for id in [
        "../x",
        "a/b",
        "a\\b",
        "Rivet",
        "-x",
        too_long.as_str(),
        "c:x",
        "rivet.",
    ] {
        let refused = import(&data, id);
        assert!(
            matches!(refused, Err(ImportError::Invalid(_))),
            "{id:?}: {refused:?}"
        );
    }
    assert!(listing(&data).is_empty(), "{:?}", listing(&data));
}

#[test]
fn an_empty_id_is_refused_and_leaves_the_data_dir_untouched() {
    let data = data_dir();
    let refused = import(&data, "");
    assert!(
        matches!(refused, Err(ImportError::NotAPack(_))),
        "{refused:?}"
    );
    assert!(listing(&data).is_empty(), "{:?}", listing(&data));
}

#[test]
fn the_id_rule_text_states_the_id_length_limit() {
    assert!(id_rule().contains(&format!("1 to {MAX_ID_CHARS} ")));
}

#[test]
fn a_forty_character_id_is_accepted() {
    let data = data_dir();
    let id = "x".repeat(40);
    assert_eq!(import(&data, &id).unwrap().id, id);
    assert_eq!(scanned_ids(&data), [id]);
}

#[test]
fn two_imports_of_one_id_install_once_and_leave_no_staging() {
    for _ in 0..8 {
        let data = data_dir();
        let sources = [source("rivet", 512), source("rivet", 512)];
        let data = &data;
        let mut results: Vec<Result<ImportedPack, ImportError>> = std::thread::scope(|scope| {
            let workers: Vec<_> = sources
                .into_iter()
                .map(|src| scope.spawn(move || import_pack(data, BUNDLED, src)))
                .collect();
            workers.into_iter().map(|w| w.join().unwrap()).collect()
        });
        let data = data.as_path();
        results.sort_by_key(|result| result.is_err());
        assert!(results[0].is_ok(), "{results:?}");
        assert_eq!(
            results[1],
            Err(ImportError::ExistsInstalled("rivet".into()))
        );
        assert!(staging_dirs(data).is_empty());
        assert_eq!(scanned_ids(data), ["rivet"]);
    }
}

const V4: &str = "0a1b2c3d4e5f4a6b8c7d8e9f0a1b2c3d";
const VERSION_ONE: &str = "0a1b2c3d4e5f1a6b8c7d8e9f0a1b2c3d";
const VARIANT_ZERO: &str = "0a1b2c3d4e5f4a6b0c7d8e9f0a1b2c3d";

fn staging_named(data: &Path, suffix: &str) -> PathBuf {
    let dir = data.join(format!("character-import-{suffix}"));
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join(MANIFEST_FILE), b"{}").unwrap();
    dir
}

#[test]
fn a_real_staging_dir_is_swept_with_its_contents() {
    let data = data_dir();
    let stale = staging_named(&data, &uuid::Uuid::new_v4().simple().to_string());
    import(&data, "rivet").unwrap();
    assert!(!stale.exists());
}

#[test]
fn staging_lookalikes_are_kept_with_their_contents() {
    let data = data_dir();
    let hyphenated = uuid::Uuid::new_v4().hyphenated().to_string();
    let kept = [
        staging_named(&data, VERSION_ONE),
        staging_named(&data, VARIANT_ZERO),
        staging_named(&data, &V4.to_uppercase()),
        staging_named(&data, &hyphenated),
        staging_named(&data, "keep"),
    ];
    import(&data, "rivet").unwrap();
    for dir in kept {
        assert!(
            dir.join(MANIFEST_FILE).exists(),
            "{} was swept",
            dir.display()
        );
    }
}

#[test]
fn a_linked_staging_name_is_kept_and_its_target_untouched() {
    let data = data_dir();
    let target = test_scratch::path("link-target");
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join(MANIFEST_FILE), b"{}").unwrap();
    let link = data.join(format!("character-import-{V4}"));
    #[cfg(windows)]
    test_scratch::make_junction(&link, &target);
    #[cfg(unix)]
    std::os::unix::fs::symlink(&target, &link).unwrap();
    import(&data, "rivet").unwrap();
    assert!(target.join(MANIFEST_FILE).exists());
    assert!(fs::symlink_metadata(&link).is_ok());
}

#[test]
fn only_canonical_v4_simple_names_are_staging() {
    use super::install::is_staging_name;
    assert!(is_staging_name(&format!("character-import-{V4}")));
    assert!(is_staging_name(&format!(
        "character-import-{}",
        uuid::Uuid::new_v4().simple()
    )));
    for suffix in [VERSION_ONE, VARIANT_ZERO, "", "keep"] {
        assert!(
            !is_staging_name(&format!("character-import-{suffix}")),
            "{suffix}"
        );
    }
    assert!(!is_staging_name(&format!(
        "character-import-{}",
        V4.to_uppercase()
    )));
    assert!(!is_staging_name(&format!(
        "character-import-{}",
        uuid::Uuid::try_parse(V4).unwrap().hyphenated()
    )));
    assert!(!is_staging_name(V4));
}

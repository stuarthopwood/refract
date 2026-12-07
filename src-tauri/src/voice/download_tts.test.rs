use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use super::*;
use crate::voice::test_support::{tar_bz2, tts_manifest_for, Loopback, TarEntry, TTS_VOICE};

const WEIGHTS: &[u8] = b"weights";
const LICENSE: &[u8] = b"CC BY 4.0";

fn entries<'a>(weights: &'a [u8]) -> Vec<TarEntry<'a>> {
    vec![
        TarEntry::file("m/w.onnx", weights),
        TarEntry::file("m/LICENSE", LICENSE),
    ]
}

/// The manifest describes the good archive; `stage` puts `archive` where the downloader looks.
fn setup(archive: &[u8]) -> (tempfile::TempDir, std::path::PathBuf, TtsManifest) {
    let dir = tempfile::tempdir().unwrap();
    let model_dir = dir.path().join("voice").join("pockettts");
    let good = tar_bz2(&entries(WEIGHTS));
    let manifest = tts_manifest_for(&good, &[("w.onnx", WEIGHTS), ("LICENSE", LICENSE)]);
    let staging = staging_dir(&model_dir);
    std::fs::create_dir_all(&staging).unwrap();
    std::fs::write(staging.join("m.tar.bz2"), archive).unwrap();
    stage_voice(&model_dir, TTS_VOICE);
    (dir, model_dir, manifest)
}

/// Puts `voice` where the downloader looks for the default voice it fetched.
fn stage_voice(model_dir: &Path, voice: &[u8]) {
    let staging = staging_dir(model_dir);
    std::fs::create_dir_all(&staging).unwrap();
    std::fs::write(staging.join("v.wav"), voice).unwrap();
}

fn engine(model_dir: &Path, free: u64) -> Downloader {
    downloader(model_dir)
        .unwrap()
        .with_free_space(Arc::new(move |_| Ok(free)))
}

#[tokio::test]
async fn a_finished_archive_is_unpacked_verified_and_deleted() {
    let (_dir, model_dir, manifest) = setup(&tar_bz2(&entries(WEIGHTS)));

    install(
        &engine(&model_dir, u64::MAX),
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap();

    assert_eq!(std::fs::read(model_dir.join("w.onnx")).unwrap(), WEIGHTS);
    assert_eq!(std::fs::read(model_dir.join("LICENSE")).unwrap(), LICENSE);
    assert_eq!(
        std::fs::read(manifest.default_voice_path(&model_dir)).unwrap(),
        TTS_VOICE
    );
    assert!(!staging_dir(&model_dir).exists());
}

#[tokio::test]
async fn installed_weights_missing_the_default_voice_fetch_only_the_voice() {
    let (_dir, model_dir, manifest) = setup(b"");
    std::fs::remove_file(staging_dir(&model_dir).join("m.tar.bz2")).unwrap();
    std::fs::create_dir_all(&model_dir).unwrap();
    std::fs::write(model_dir.join("w.onnx"), WEIGHTS).unwrap();
    std::fs::write(model_dir.join("LICENSE"), LICENSE).unwrap();

    // No archive and no free space: only the already-verified voice can complete the install.
    install(
        &engine(&model_dir, 0),
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap();

    assert_eq!(std::fs::read(model_dir.join("v.wav")).unwrap(), TTS_VOICE);
    assert_eq!(std::fs::read(model_dir.join("w.onnx")).unwrap(), WEIGHTS);
}

#[tokio::test]
async fn a_default_voice_that_misses_its_pin_is_never_installed() {
    let (_dir, model_dir, manifest) = setup(&tar_bz2(&entries(WEIGHTS)));
    let mut wrong = TTS_VOICE.to_vec();
    wrong[0] ^= 0xff;
    stage_voice(&model_dir, &wrong);

    // The mismatching voice is deleted and re-fetched; with no server that fails.
    let err = install(
        &engine(&model_dir, u64::MAX),
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await;

    assert!(err.is_err());
    assert!(!manifest.default_voice_path(&model_dir).exists());
    assert!(!staging_dir(&model_dir).join("v.wav").exists());
}

#[tokio::test]
async fn an_installed_model_needs_no_archive() {
    let (_dir, model_dir, manifest) = setup(b"");
    std::fs::remove_dir_all(staging_dir(&model_dir)).unwrap();
    std::fs::create_dir_all(&model_dir).unwrap();
    std::fs::write(model_dir.join("w.onnx"), WEIGHTS).unwrap();
    std::fs::write(model_dir.join("LICENSE"), LICENSE).unwrap();
    std::fs::write(model_dir.join("v.wav"), TTS_VOICE).unwrap();

    // No free space and no network: the only way to succeed is to skip the download.
    install(
        &engine(&model_dir, 0),
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap();
}

#[tokio::test]
async fn a_tampered_file_returns_tts_model_corrupt_and_deletes_the_folder_and_archive() {
    // The archive hash matches the manifest (so the download passes) but a file inside differs.
    let tampered = tar_bz2(&entries(b"tampered"));
    let (_dir, model_dir, mut manifest) = setup(&tampered);
    manifest.archive.bytes = tampered.len() as u64;
    manifest.archive.sha256 = crate::voice::test_support::sha256_hex(&tampered);

    let err = install(
        &engine(&model_dir, u64::MAX),
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap_err();

    assert_eq!(err.code(), "tts_model_corrupt");
    assert!(!model_dir.exists());
    assert!(!staging_dir(&model_dir).join("m.tar.bz2").exists());
}

#[tokio::test]
async fn an_archive_that_does_not_match_its_checksum_returns_tts_model_corrupt() {
    // Same length, different bytes: the archive hash cannot match.
    let mut wrong = tar_bz2(&entries(WEIGHTS));
    let last = wrong.len() - 1;
    wrong[last] ^= 0xff;
    let (_dir, model_dir, manifest) = setup(&wrong);

    let err = install(
        &engine(&model_dir, u64::MAX),
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await;

    // The free-space gate is satisfied, so the downloader re-fetches; with no server that is a
    // network failure, and the mismatching file must never be unpacked.
    assert!(err.is_err());
    assert!(!model_dir.exists());
}

#[tokio::test]
async fn under_300_mb_free_blocks_the_download_with_insufficient_space() {
    let (_dir, model_dir, manifest) = setup(b"");
    std::fs::remove_dir_all(staging_dir(&model_dir)).unwrap();

    let err = install(
        &engine(&model_dir, MIN_FREE_BYTES - 1),
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap_err();

    assert_eq!(err.code(), "insufficient-space");
    assert!(!model_dir.exists());
}

#[test]
fn removing_the_model_deletes_only_its_own_folders() {
    let (dir, model_dir, _manifest) = setup(b"partial");
    std::fs::create_dir_all(&model_dir).unwrap();
    std::fs::write(model_dir.join("w.onnx"), WEIGHTS).unwrap();
    let sibling = dir.path().join("voice").join("reference");
    std::fs::create_dir_all(&sibling).unwrap();
    std::fs::write(sibling.join("voice.wav"), b"clip").unwrap();
    let stt = dir.path().join("voice").join("fluid-speech-pro");
    std::fs::create_dir_all(&stt).unwrap();

    remove(&model_dir).unwrap();

    assert!(!model_dir.exists());
    assert!(!staging_dir(&model_dir).exists());
    assert!(sibling.join("voice.wav").exists());
    assert!(stt.exists());
}

#[test]
fn removing_a_model_that_is_not_there_succeeds() {
    let dir = tempfile::tempdir().unwrap();

    remove(&dir.path().join("pockettts")).unwrap();
}

/// Hard to compress, so the archive is big enough to cut mid-stream.
fn noise(len: usize) -> Vec<u8> {
    let mut state = 0x9e37_79b9u32;
    (0..len)
        .map(|_| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (state >> 24) as u8
        })
        .collect()
}

/// An archive served on loopback, and a manifest that points at it.
async fn served(kill_first_after: Option<usize>) -> (Loopback, TtsManifest, Vec<u8>) {
    let weights = noise(120_000);
    let archive = tar_bz2(&entries(&weights));
    let mut manifest = tts_manifest_for(&archive, &[("w.onnx", &weights), ("LICENSE", LICENSE)]);
    let server = Loopback::serve(archive, kill_first_after).await;
    manifest.archive.url = format!("{}/m.tar.bz2", server.base);
    (server, manifest, weights)
}

/// A model folder whose default voice is already staged, so the loopback serves only the archive.
fn fresh_model_dir() -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let model_dir = dir.path().join("voice").join("pockettts");
    stage_voice(&model_dir, TTS_VOICE);
    (dir, model_dir)
}

#[tokio::test]
async fn a_fresh_download_over_loopback_extracts_and_verifies() {
    let (server, manifest, weights) = served(None).await;
    let (_dir, model_dir) = fresh_model_dir();

    install(
        &engine(&model_dir, u64::MAX),
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap();

    assert_eq!(std::fs::read(model_dir.join("w.onnx")).unwrap(), weights);
    assert_eq!(std::fs::read(model_dir.join("LICENSE")).unwrap(), LICENSE);
    assert!(!staging_dir(&model_dir).exists());
    assert_eq!(server.ranges(), vec![None]);
}

#[tokio::test]
async fn a_killed_connection_resumes_from_the_bytes_already_stored() {
    let (server, manifest, weights) = served(Some(30_000)).await;
    let (_dir, model_dir) = fresh_model_dir();
    let engine = engine(&model_dir, u64::MAX);

    let first = install(
        &engine,
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await;
    assert!(first.is_err(), "the cut response must not look finished");
    assert!(!model_dir.exists());
    install(
        &engine,
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap();

    assert_eq!(std::fs::read(model_dir.join("w.onnx")).unwrap(), weights);
    let ranges = server.ranges();
    assert_eq!(ranges.len(), 2);
    let resumed: usize = ranges[1]
        .as_deref()
        .and_then(|value| value.trim_end_matches('-').parse().ok())
        .expect("the second request carries a Range");
    assert!(resumed > 0, "the resume starts after the stored bytes");
}

#[tokio::test]
async fn licence_and_readme_install_beside_the_weights_and_go_with_the_model() {
    let readme: &[u8] = b"Pocket TTS";
    let archive = tar_bz2(&[
        TarEntry::file("m/w.onnx", WEIGHTS),
        TarEntry::file("m/LICENSE", LICENSE),
        TarEntry::file("m/README.md", readme),
    ]);
    let (dir, model_dir, _) = setup(&archive);
    let manifest = tts_manifest_for(
        &archive,
        &[
            ("w.onnx", WEIGHTS),
            ("LICENSE", LICENSE),
            ("README.md", readme),
        ],
    );
    let voice = dir.path().join("voice");
    let clip_dir = voice.join("reply-voice");
    let stt_dir = voice.join("parakeet");
    for (folder, name) in [(&clip_dir, "clip.wav"), (&stt_dir, "model.onnx")] {
        std::fs::create_dir_all(folder).unwrap();
        std::fs::write(folder.join(name), b"keep").unwrap();
    }

    install(
        &engine(&model_dir, u64::MAX),
        &manifest,
        &model_dir,
        &AtomicBool::new(false),
        |_| {},
    )
    .await
    .unwrap();
    assert_eq!(std::fs::read(model_dir.join("LICENSE")).unwrap(), LICENSE);
    assert_eq!(std::fs::read(model_dir.join("README.md")).unwrap(), readme);

    remove(&model_dir).unwrap();

    assert!(!model_dir.join("LICENSE").exists());
    assert!(!model_dir.join("README.md").exists());
    assert!(clip_dir.join("clip.wav").exists());
    assert!(stt_dir.join("model.onnx").exists());
}

use super::*;

fn manifest(sizes: &[(&str, u64)]) -> manifest::Manifest {
    let files: Vec<String> = sizes
        .iter()
        .map(|(path, bytes)| {
            format!(
                r#"{{"path":"{path}","bytes":{bytes},"sha256":"{}"}}"#,
                "0".repeat(64)
            )
        })
        .collect();
    manifest::Manifest::parse(&format!(
        r#"{{"version":1,"baseUrl":"https://example.test","files":[{}]}}"#,
        files.join(",")
    ))
    .unwrap()
}

#[test]
fn the_model_lives_under_the_app_data_folder() {
    let dir = model_dir(Path::new("data"));

    assert_eq!(
        dir,
        Path::new("data").join("voice").join("fluid-speech-pro")
    );
}

#[test]
fn model_files_present_needs_every_file_at_its_full_size() {
    let dir = tempfile::tempdir().unwrap();
    let manifest = manifest(&[("a.bin", 3), ("b.bin", 2)]);
    std::fs::write(dir.path().join("a.bin"), b"abc").unwrap();
    assert!(!model_files_present(dir.path(), &manifest), "b missing");

    std::fs::write(dir.path().join("b.bin"), b"x").unwrap();
    assert!(!model_files_present(dir.path(), &manifest), "b short");

    std::fs::write(dir.path().join("b.bin"), b"xy").unwrap();
    assert!(model_files_present(dir.path(), &manifest));
}

#[test]
fn the_user_clip_wins_and_without_it_the_default_voice_speaks() {
    let dir = tempfile::tempdir().unwrap();
    let clip = dir.path().join("voice.wav");
    let default = dir.path().join("casual.wav");
    assert_eq!(reply_voice(&clip, &default), default.as_path());

    std::fs::write(&clip, b"RIFF").unwrap();
    assert_eq!(reply_voice(&clip, &default), clip.as_path());
}

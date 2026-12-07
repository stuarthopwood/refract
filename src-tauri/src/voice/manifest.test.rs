use super::*;

fn one_file(path: &str, sha256: &str) -> String {
    format!(
        r#"{{"version":1,"baseUrl":"https://example.test/m","files":[{{"path":"{path}","bytes":1,"sha256":"{sha256}"}}]}}"#
    )
}

const GOOD_SHA: &str = "d2f8bfbb1fa399f207cde85aa3fabee0d67f6730cb31cbf31832c10de69f9c3c";

#[test]
fn the_pinned_manifest_parses_and_lists_the_model_and_its_licence_files() {
    let manifest = Manifest::pinned();

    assert_eq!(manifest.version, 1);
    assert!(manifest
        .base_url
        .contains("/resolve/fa588e9f87f1b9ad0ca2e2d8f7eaf84dc3803581"));
    let paths: Vec<&str> = manifest.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(paths.len(), 10);
    for required in ["encoder-model.int8.onnx.data", "LICENSE", "NOTICE"] {
        assert!(paths.contains(&required), "{required}");
    }
}

#[test]
fn every_pinned_sha256_is_64_lowercase_hex_characters() {
    for file in &Manifest::pinned().files {
        assert!(is_lower_hex_sha256(&file.sha256), "{}", file.path);
    }
}

#[test]
fn every_pinned_path_is_a_plain_relative_path() {
    for file in &Manifest::pinned().files {
        assert!(is_safe_relative_path(&file.path), "{}", file.path);
    }
}

#[test]
fn pinned_paths_are_unique() {
    let files = &Manifest::pinned().files;
    for (index, file) in files.iter().enumerate() {
        assert!(
            files[index + 1..]
                .iter()
                .all(|other| other.path != file.path),
            "{}",
            file.path
        );
    }
}

#[test]
fn total_bytes_is_the_sum_of_the_entries() {
    let manifest = Manifest::pinned();
    let sum: u64 = manifest.files.iter().map(|f| f.bytes).sum();

    assert_eq!(manifest.total_bytes(), sum);
    assert_eq!(sum, 800_863_808);
}

#[test]
fn a_path_that_could_leave_the_model_folder_is_rejected() {
    for path in [
        "../evil",
        "a/../evil",
        "/abs",
        "C:evil",
        "C:/evil",
        "a\\\\b",
        "",
        "a//b",
        "./a",
    ] {
        let err = Manifest::parse(&one_file(path, GOOD_SHA)).unwrap_err();
        assert!(err.contains("unsafe manifest path"), "{path}: {err}");
    }
}

#[test]
fn a_malformed_sha256_is_rejected() {
    for sha in ["", "abc", &GOOD_SHA.to_uppercase(), &GOOD_SHA[1..]] {
        let err = Manifest::parse(&one_file("a.bin", sha)).unwrap_err();
        assert!(err.contains("bad SHA-256"), "{sha}: {err}");
    }
}

#[test]
fn a_duplicate_path_is_rejected() {
    let json = format!(
        r#"{{"version":1,"baseUrl":"https://example.test/m","files":[
            {{"path":"a","bytes":1,"sha256":"{GOOD_SHA}"}},
            {{"path":"a","bytes":2,"sha256":"{GOOD_SHA}"}}]}}"#
    );

    assert!(Manifest::parse(&json).unwrap_err().contains("duplicate"));
}

#[test]
fn url_for_joins_the_base_and_the_path_with_one_slash() {
    let manifest = Manifest::parse(&one_file("a.bin", GOOD_SHA)).unwrap();

    assert_eq!(
        manifest.url_for(&manifest.files[0]),
        "https://example.test/m/a.bin"
    );
}

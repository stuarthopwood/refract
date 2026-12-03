use super::*;

fn scratch_dir(label: &str) -> PathBuf {
    crate::test_scratch::path(format!("{label}-{}", uuid::Uuid::new_v4()))
}

fn list(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| (*s).to_string()).collect()
}

/// The build is Windows-only, so the stub `omp` is a batch script that prints `output`.
fn stub_omp(dir: &Path, name: &str, output: &str) -> PathBuf {
    let path = dir.join(format!("{name}.cmd"));
    std::fs::write(&path, format!("@echo off\r\n{output}\r\n")).expect("write stub");
    path
}

fn lower_layer_stub(dir: &Path, entries_json: &str) -> PathBuf {
    stub_omp(
        dir,
        "lower",
        &format!("echo {{\"key\":\"tools.restrictedFolders\",\"value\":{entries_json}}}"),
    )
}

fn read_overlay(file: &Path) -> Vec<String> {
    let overlay: serde_norway::Value =
        serde_norway::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
    overlay["tools"]["restrictedFolders"]
        .as_sequence()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_string())
        .collect()
}

#[test]
fn a_windows_path_survives_the_yaml_round_trip() {
    let folders = list(&["C:\\Users\\me\\secrets", "/home/me/it's \"odd\""]);
    let overlay: serde_norway::Value = serde_norway::from_str(&render(&folders)).unwrap();
    let read: Vec<String> = overlay["tools"]["restrictedFolders"]
        .as_sequence()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_string())
        .collect();
    assert_eq!(read, folders);
}

#[test]
fn the_union_keeps_every_lower_layer_entry_once_ahead_of_the_projects() {
    let merged = union(
        &list(&["C:\\global", "C:\\shared"]),
        &list(&["C:\\shared", "C:\\mine"]),
    );
    assert_eq!(merged, list(&["C:\\global", "C:\\shared", "C:\\mine"]));
}

#[test]
fn an_unset_lower_layer_reads_as_empty_and_a_malformed_one_is_an_error() {
    assert_eq!(
        parse_effective(r#"{"value":null}"#).unwrap(),
        Vec::<String>::new()
    );
    assert_eq!(
        parse_effective(r#"{"key":"k"}"#).unwrap(),
        Vec::<String>::new()
    );
    assert_eq!(
        parse_effective(r#"{"value":["C:\\a"]}"#).unwrap(),
        list(&["C:\\a"])
    );
    assert!(parse_effective(r#"{"value":"C:\\a"}"#).is_err());
    assert!(parse_effective(r#"{"value":["C:\\a", 3]}"#).is_err());
    assert!(parse_effective("not json").is_err());
}

#[tokio::test]
async fn a_project_with_no_folders_gets_no_overlay_and_never_starts_omp() {
    let dir = scratch_dir("restricted-none");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let _stub = super::super::config::spawn::stub_omp::UseStub::new(dir.join("no-such-omp"));

    assert_eq!(
        write(&dir, "repo-1", &[], &[dir.as_path()]).await.unwrap(),
        None
    );
    assert!(!path(&dir, "repo-1").exists());
}

#[tokio::test]
async fn the_overlay_keeps_the_lower_layer_list_and_drops_duplicates() {
    let dir = scratch_dir("restricted-union");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let _stub = super::super::config::spawn::stub_omp::UseStub::new(lower_layer_stub(
        &dir,
        r#"["C:\\global","C:\\both"]"#,
    ));

    let file = write(
        &dir,
        "repo-1",
        &list(&["C:\\both", "C:\\mine"]),
        &[dir.as_path()],
    )
    .await
    .unwrap()
    .unwrap();

    assert_eq!(
        read_overlay(&file),
        list(&["C:\\global", "C:\\both", "C:\\mine"])
    );
}

#[tokio::test]
async fn each_project_writes_its_own_file() {
    let dir = scratch_dir("restricted-per-project");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let _stub = super::super::config::spawn::stub_omp::UseStub::new(lower_layer_stub(&dir, "[]"));

    let a = write(&dir, "repo-a", &list(&["/a"]), &[dir.as_path()])
        .await
        .unwrap()
        .unwrap();
    let b = write(&dir, "repo-b", &list(&["/b"]), &[dir.as_path()])
        .await
        .unwrap()
        .unwrap();

    assert_ne!(a, b);
    assert_eq!(read_overlay(&a), list(&["/a"]));
    assert_eq!(read_overlay(&b), list(&["/b"]));
}

#[tokio::test]
async fn an_unreadable_lower_layer_writes_nothing_and_fails_the_overlay() {
    let dir = scratch_dir("restricted-unreadable");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let failing = stub_omp(&dir, "failing", "exit /b 3");
    let _stub = super::super::config::spawn::stub_omp::UseStub::new(failing);

    let err = write(&dir, "repo-1", &list(&["C:\\mine"]), &[dir.as_path()])
        .await
        .unwrap_err();

    assert!(err.contains("could not read"), "{err}");
    assert!(!path(&dir, "repo-1").exists());
}

#[tokio::test]
async fn a_blocked_overlay_path_is_an_error() {
    let dir = scratch_dir("restricted-blocked");
    tokio::fs::create_dir_all(path(&dir, "repo-1"))
        .await
        .unwrap();
    let _stub = super::super::config::spawn::stub_omp::UseStub::new(lower_layer_stub(&dir, "[]"));

    assert!(
        write(&dir, "repo-1", &list(&["C:\\mine"]), &[dir.as_path()])
            .await
            .is_err()
    );
}

#[tokio::test]
async fn removing_the_overlay_deletes_only_that_projects_file() {
    let dir = scratch_dir("restricted-remove");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    write_list(&dir, "repo-a", &list(&["/a"])).await.unwrap();
    write_list(&dir, "repo-b", &list(&["/b"])).await.unwrap();

    remove(&dir, "repo-a").await;
    remove(&dir, "repo-a").await;

    assert!(!path(&dir, "repo-a").exists());
    assert!(path(&dir, "repo-b").exists());
}

use super::*;

fn scratch_dir(label: &str) -> PathBuf {
    crate::test_scratch::path(format!("{label}-{}", uuid::Uuid::new_v4()))
}

#[test]
fn a_windows_path_survives_the_yaml_round_trip() {
    let folders = vec![
        "C:\\Users\\me\\secrets".to_string(),
        "/home/me/it's \"odd\"".to_string(),
    ];
    let overlay: serde_norway::Value = serde_norway::from_str(&render(&folders)).unwrap();
    let read: Vec<String> = overlay["tools"]["restrictedFolders"]
        .as_sequence()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_string())
        .collect();
    assert_eq!(read, folders);
}

#[tokio::test]
async fn a_project_with_no_folders_gets_no_overlay() {
    let dir = scratch_dir("restricted-none");
    tokio::fs::create_dir_all(&dir).await.unwrap();

    assert_eq!(write(&dir, "repo-1", &[]).await.unwrap(), None);
    assert!(!path(&dir, "repo-1").exists());
}

#[tokio::test]
async fn each_project_writes_its_own_file() {
    let dir = scratch_dir("restricted-per-project");
    tokio::fs::create_dir_all(&dir).await.unwrap();

    let a = write(&dir, "repo-a", &["/a".to_string()]).await.unwrap().unwrap();
    let b = write(&dir, "repo-b", &["/b".to_string()]).await.unwrap().unwrap();

    assert_ne!(a, b);
    assert_eq!(tokio::fs::read_to_string(&a).await.unwrap(), render(&["/a".to_string()]));
    assert_eq!(tokio::fs::read_to_string(&b).await.unwrap(), render(&["/b".to_string()]));
}

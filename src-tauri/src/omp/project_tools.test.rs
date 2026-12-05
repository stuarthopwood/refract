use super::*;

async fn scratch() -> PathBuf {
    let dir = crate::test_scratch::path(format!("project-tools-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    dir
}

#[tokio::test]
async fn a_folder_without_tools_is_not_blocking() {
    let dir = scratch().await;
    tokio::fs::create_dir_all(dir.join(".omp/skills"))
        .await
        .unwrap();

    assert_eq!(blocking_location(&dir).await, None);
}

#[tokio::test]
async fn an_empty_tools_folder_is_not_blocking() {
    let dir = scratch().await;
    tokio::fs::create_dir_all(dir.join(".omp/tools"))
        .await
        .unwrap();

    assert_eq!(blocking_location(&dir).await, None);
}

#[tokio::test]
async fn every_scanned_location_blocks_once_it_holds_something() {
    for location in TOOL_LOCATIONS {
        let dir = scratch().await;
        let path = dir.join(location);
        tokio::fs::create_dir_all(path.parent().unwrap())
            .await
            .unwrap();
        if location.ends_with(".json") {
            tokio::fs::write(&path, "{}").await.unwrap();
        } else {
            tokio::fs::create_dir_all(&path).await.unwrap();
            tokio::fs::write(path.join("tool.ts"), "export {}")
                .await
                .unwrap();
        }

        assert_eq!(blocking_location(&dir).await, Some(location));
    }
}

#[test]
fn only_a_missing_location_counts_as_having_no_tools() {
    use std::io::{Error, ErrorKind};

    assert!(is_absent(&Error::from(ErrorKind::NotFound)));
    for kind in [
        ErrorKind::PermissionDenied,
        ErrorKind::NotADirectory,
        ErrorKind::Other,
    ] {
        assert!(!is_absent(&Error::from(kind)), "{kind:?} must block");
    }
}

#[test]
fn the_message_names_the_folder_and_says_to_trust_the_project() {
    let message = refusal_message(".claude/tools");

    assert!(message.contains(".claude/tools"));
    assert!(message.contains("Trust the Project"));
}

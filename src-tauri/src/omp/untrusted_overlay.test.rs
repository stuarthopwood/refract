use super::*;

#[test]
fn the_overlay_turns_project_mcp_config_off() {
    assert_eq!(render(), "mcp:\n  enableProjectConfig: false\n");
}

#[tokio::test]
async fn writes_the_overlay_and_returns_its_path() {
    let dir = crate::test_scratch::path(format!("untrusted-overlay-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();

    let file = write(&dir).await.unwrap();

    assert_eq!(file, path(&dir));
    assert_eq!(tokio::fs::read_to_string(&file).await.unwrap(), render());
}

#[tokio::test]
async fn a_changed_file_is_rewritten_to_the_current_overlay() {
    let dir = crate::test_scratch::path(format!("untrusted-overlay-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    tokio::fs::write(path(&dir), b"mcp:\n  enableProjectConfig: true\n")
        .await
        .unwrap();

    let file = write(&dir).await.unwrap();

    assert_eq!(tokio::fs::read_to_string(&file).await.unwrap(), render());
}

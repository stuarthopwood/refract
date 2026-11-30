use super::*;

fn scratch_dir(label: &str) -> PathBuf {
    crate::test_scratch::path(format!("{label}-{}", uuid::Uuid::new_v4()))
}

#[test]
fn renders_the_exact_overlay() {
    assert_eq!(
        render(),
        "goal:\n  enabled: true\n  continuationModes:\n    - rpc\n"
    );
}

#[tokio::test]
async fn writes_the_overlay_and_returns_its_path() {
    let dir = scratch_dir("goal-overlay-write");
    tokio::fs::create_dir_all(&dir).await.unwrap();

    let file = write(&dir).await.unwrap();

    assert_eq!(file, path(&dir));
    assert_eq!(tokio::fs::read_to_string(&file).await.unwrap(), render());
}

#[tokio::test]
async fn writing_twice_leaves_an_unchanged_file_alone() {
    let dir = scratch_dir("goal-overlay-idempotent");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let file = write(&dir).await.unwrap();
    let first = tokio::fs::metadata(&file)
        .await
        .unwrap()
        .modified()
        .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;

    write(&dir).await.unwrap();

    let second = tokio::fs::metadata(&file)
        .await
        .unwrap()
        .modified()
        .unwrap();
    assert_eq!(first, second);
}

#[tokio::test]
async fn a_changed_file_is_rewritten_to_the_current_overlay() {
    let dir = scratch_dir("goal-overlay-changed");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    tokio::fs::write(path(&dir), b"goal:\n  enabled: false\n")
        .await
        .unwrap();

    let file = write(&dir).await.unwrap();

    assert_eq!(tokio::fs::read_to_string(&file).await.unwrap(), render());
}

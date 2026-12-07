// Round-trip, missing file and corrupt file for the persisted command list.

use serde_json::{json, Value};

use super::{load_in, save_in, FILE_NAME};

fn scratch(label: &str) -> std::path::PathBuf {
    crate::test_scratch::path(format!(
        "refract-last-commands-{label}-{}",
        uuid::Uuid::new_v4()
    ))
}

fn sample() -> Vec<Value> {
    vec![
        json!({ "name": "todo", "description": "Manage todos", "source": "builtin" }),
        json!({ "name": "review", "source": "file" }),
    ]
}

#[tokio::test]
async fn a_saved_list_round_trips_unchanged() {
    let dir = scratch("round-trip");
    save_in(&dir, &sample()).await;
    assert_eq!(load_in(&dir).await, Some(sample()));
}

#[tokio::test]
async fn a_missing_file_gives_none() {
    let dir = scratch("missing");
    assert_eq!(load_in(&dir).await, None);
}

#[tokio::test]
async fn a_corrupt_file_gives_none_and_is_quarantined() {
    let dir = scratch("corrupt");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    tokio::fs::write(dir.join(FILE_NAME), b"{ not json")
        .await
        .unwrap();
    assert_eq!(load_in(&dir).await, None);
    assert!(
        !dir.join(FILE_NAME).exists(),
        "the corrupt file is renamed aside"
    );
}

#[tokio::test]
async fn a_file_of_the_wrong_shape_gives_none() {
    let dir = scratch("wrong-shape");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    tokio::fs::write(dir.join(FILE_NAME), br#"{"commands":[]}"#)
        .await
        .unwrap();
    assert_eq!(load_in(&dir).await, None);
}

#[tokio::test]
async fn entries_without_a_name_are_dropped_on_load() {
    let dir = scratch("nameless");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let raw = br#"[{"description":"no name"},{"name":"todo"},42]"#;
    tokio::fs::write(dir.join(FILE_NAME), raw).await.unwrap();
    assert_eq!(load_in(&dir).await, Some(vec![json!({ "name": "todo" })]));
}

#[tokio::test]
async fn an_empty_list_does_not_overwrite_a_saved_one() {
    let dir = scratch("empty");
    save_in(&dir, &sample()).await;
    save_in(&dir, &[]).await;
    assert_eq!(load_in(&dir).await, Some(sample()));
}

#[tokio::test]
async fn a_later_list_replaces_the_earlier_one() {
    let dir = scratch("replace");
    save_in(&dir, &sample()).await;
    let newer = vec![json!({ "name": "usage" })];
    save_in(&dir, &newer).await;
    assert_eq!(load_in(&dir).await, Some(newer));
}

#[tokio::test]
async fn a_file_over_one_mebibyte_gives_none_and_is_quarantined() {
    let dir = scratch("oversize-file");
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let padding = " ".repeat(1024 * 1024 + 1);
    let raw = format!(r#"[{{"name":"todo"}}]{padding}"#);
    tokio::fs::write(dir.join(FILE_NAME), raw).await.unwrap();
    assert_eq!(load_in(&dir).await, None);
    assert!(
        !dir.join(FILE_NAME).exists(),
        "the oversize file is renamed aside"
    );
}

#[tokio::test]
async fn a_list_over_500_entries_gives_none_and_is_quarantined() {
    let dir = scratch("oversize-list");
    let many: Vec<Value> = (0..501)
        .map(|i| json!({ "name": format!("cmd{i}") }))
        .collect();
    save_in(&dir, &many).await;
    assert_eq!(load_in(&dir).await, None);
    assert!(
        !dir.join(FILE_NAME).exists(),
        "the oversize list is renamed aside"
    );
}

#[tokio::test]
async fn a_list_of_exactly_500_entries_loads() {
    let dir = scratch("at-cap");
    let many: Vec<Value> = (0..500)
        .map(|i| json!({ "name": format!("cmd{i}") }))
        .collect();
    save_in(&dir, &many).await;
    assert_eq!(load_in(&dir).await, Some(many));
}

#[tokio::test]
async fn saving_an_unchanged_list_does_not_rewrite_the_file() {
    let dir = scratch("unchanged");
    save_in(&dir, &sample()).await;
    tokio::fs::remove_file(dir.join(FILE_NAME)).await.unwrap();
    save_in(&dir, &sample()).await;
    assert!(
        !dir.join(FILE_NAME).exists(),
        "an identical list is not written again"
    );
    save_in(&dir, &[json!({ "name": "usage" })]).await;
    assert!(dir.join(FILE_NAME).exists(), "a changed list is written");
}

#[tokio::test]
async fn a_write_to_another_directory_does_not_hide_an_unchanged_list_in_the_first() {
    let dir_a = scratch("cache-a");
    let dir_b = scratch("cache-b");
    save_in(&dir_a, &sample()).await;
    save_in(&dir_b, &[json!({ "name": "usage" })]).await;
    tokio::fs::remove_file(dir_a.join(FILE_NAME)).await.unwrap();

    save_in(&dir_a, &sample()).await;

    assert!(
        !dir_a.join(FILE_NAME).exists(),
        "the unchanged list for A is still remembered after B was written"
    );
    assert!(dir_b.join(FILE_NAME).exists());
}

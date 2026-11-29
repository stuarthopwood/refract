// Unit tests for `preinstalled::load_effective`.

use super::*;

fn scratch(label: &str) -> std::path::PathBuf {
    crate::test_scratch::path(format!("refract-preinstalled-mod-{label}"))
}

#[tokio::test]
async fn a_fresh_data_dir_offers_the_bundled_readme_and_saves_the_manifest() {
    let dir = scratch("fresh");

    let list = load_effective(&dir, &HashSet::new()).await;

    assert_eq!(list.len(), 1);
    assert_eq!(list[0].name, "readme");
    assert!(list[0].is_offered());
    let saved = manifest::load(&dir).await.unwrap();
    assert_eq!(saved.items.len(), 1);
}

#[tokio::test]
async fn an_unreadable_manifest_yields_no_commands_and_is_left_unchanged() {
    let dir = scratch("corrupt");
    let file = dir.join("preinstalled").join("manifest.json");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, b"{ not json").unwrap();

    let list = load_effective(&dir, &HashSet::new()).await;

    assert!(list.is_empty());
    assert_eq!(std::fs::read(&file).unwrap(), b"{ not json");
}

#[tokio::test]
async fn a_name_a_builtin_holds_is_hidden_from_the_result() {
    let dir = scratch("claimed");

    let list = load_effective(&dir, &HashSet::from(["readme"])).await;

    assert!(!list[0].is_offered());
}

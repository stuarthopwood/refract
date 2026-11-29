// Unit tests for `preinstalled::load_effective`, `filtered_commands` and the saved-list fallback.

use super::*;
use serde_json::json;

fn scratch(label: &str) -> std::path::PathBuf {
    crate::test_scratch::path(format!("refract-preinstalled-mod-{label}"))
}

#[tokio::test]
async fn a_fresh_data_dir_offers_the_bundled_readme_and_saves_the_manifest() {
    let dir = scratch("fresh");

    let list = load_effective(&dir, &[]).await;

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

    let list = load_effective(&dir, &[]).await;

    assert!(list.is_empty());
    assert_eq!(std::fs::read(&file).unwrap(), b"{ not json");
}

#[tokio::test]
async fn a_name_a_builtin_holds_is_hidden_from_the_result() {
    let dir = scratch("claimed");
    let raw = [json!({ "name": "readme", "source": "builtin" })];

    let list = load_effective(&dir, &raw).await;

    assert!(!list[0].is_offered());
}

#[tokio::test]
async fn a_builtin_alias_hides_the_macro_too() {
    let dir = scratch("alias");
    let raw = [json!({ "name": "other", "aliases": ["readme"], "source": "builtin" })];

    assert!(!load_effective(&dir, &raw).await[0].is_offered());
}

#[tokio::test]
async fn filtered_commands_lists_the_macro_with_its_source() {
    let dir = scratch("filtered");

    let out = filtered_commands(&dir, &[]).await;

    let readme = out.iter().find(|c| c["name"] == "readme").unwrap();
    assert_eq!(readme["source"], "preinstalled");
}

#[tokio::test]
async fn the_saved_list_is_filtered_with_the_current_macros_before_any_report() {
    let dir = scratch("saved");
    let saved = vec![
        json!({ "name": "notes", "source": "file" }),
        json!({ "name": "readme", "source": "builtin" }),
    ];
    crate::store::last_commands::save_in(&dir, &saved).await;

    let raw = live_or_saved(Vec::new(), crate::store::last_commands::load_in(&dir).await);
    let out = filtered_commands(&dir, &raw).await;

    let names: Vec<&str> = out.iter().filter_map(|c| c["name"].as_str()).collect();
    assert!(names.contains(&"notes"));
    assert!(
        !out.iter().any(|c| c["source"] == "preinstalled"),
        "a builtin the agent reported last time claims /readme: {names:?}"
    );
}

#[test]
fn the_live_list_wins_and_the_saved_list_fills_in_only_when_there_is_none() {
    let live = vec![json!({ "name": "live" })];
    let saved = vec![json!({ "name": "saved" })];

    assert_eq!(live_or_saved(live.clone(), Some(saved.clone())), live);
    assert_eq!(live_or_saved(Vec::new(), Some(saved.clone())), saved);
    assert!(live_or_saved(Vec::new(), None).is_empty());
}

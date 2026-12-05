use super::*;
use serde_json::json;

fn set(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(ToString::to_string).collect()
}

#[test]
fn the_overlay_denies_each_remembered_name_exactly() {
    let body = render(&set(&["mcp__beta__ping", "mcp__alpha__one"]));

    assert_eq!(
        body,
        "tools:\n  approval:\n    \"mcp__alpha__one\": deny\n    \"mcp__beta__ping\": deny\n"
    );
}

#[test]
fn an_opted_in_name_is_left_out_of_the_denials() {
    let remembered = set(&["mcp__alpha__one", "mcp__alpha__two", "mcp__beta__ping"]);
    let allow = set(&["mcp__alpha__two", "mcp__not_seen__x"]);

    assert_eq!(
        denied(&remembered, &allow),
        set(&["mcp__alpha__one", "mcp__beta__ping"])
    );
}

#[test]
fn only_mcp_tools_are_taken_from_the_state_in_either_list_shape() {
    let state = json!({ "dumpTools": [
        "bash",
        "mcp__alpha__one",
        { "name": "mcp__beta__two" },
        { "name": "read" },
        { "label": "no name" },
    ] });

    assert_eq!(
        mcp_names(&state),
        set(&["mcp__alpha__one", "mcp__beta__two"])
    );
    assert!(mcp_names(&json!({ "messageCount": 4 })).is_empty());
}

#[test]
fn remembered_names_accumulate_per_project_and_none_means_never_seen() {
    let project = "director-overlay-test-accumulate";
    assert_eq!(remembered(project), None);

    remember(project, &set(&["mcp__a__x"]));
    remember(project, &set(&["mcp__b__y"]));
    remember("director-overlay-test-other", &BTreeSet::new());

    assert_eq!(remembered(project), Some(set(&["mcp__a__x", "mcp__b__y"])));
    assert_eq!(
        remembered("director-overlay-test-other"),
        Some(BTreeSet::new())
    );
}

#[tokio::test]
async fn writes_the_overlay_file_and_returns_its_path() {
    let dir = crate::test_scratch::path(format!("director-overlay-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let names = set(&["mcp__alpha__one"]);

    let file = write(&dir, &names).await.unwrap();

    assert_eq!(file, path(&dir));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), render(&names));
    let _ = std::fs::remove_dir_all(&dir);
}

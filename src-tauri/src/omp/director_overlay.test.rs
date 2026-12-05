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
    let deny = Deny::new("project-a", set(&["mcp__alpha__one"]));

    let file = write(&dir, &deny).await.unwrap();

    assert_eq!(file, path(&dir, "project-a"));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), render(&deny.names));
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn two_projects_write_their_own_files_and_neither_overwrites_the_other() {
    let dir = crate::test_scratch::path(format!("director-overlay-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let first = Deny::new("project-a", set(&["mcp__alpha__one"]));
    let second = Deny::new("project-b", set(&["mcp__beta__two"]));

    let first_file = write(&dir, &first).await.unwrap();
    let second_file = write(&dir, &second).await.unwrap();

    assert_ne!(first_file, second_file);
    assert_eq!(
        std::fs::read_to_string(&first_file).unwrap(),
        render(&first.names)
    );
    assert_eq!(
        std::fs::read_to_string(&second_file).unwrap(),
        render(&second.names)
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_projects_file_name_is_the_same_on_every_launch() {
    let dir = Path::new("data");

    assert_eq!(path(dir, "repo-1"), path(dir, "repo-1"));
    assert_ne!(path(dir, "repo-1"), path(dir, "repo-2"));
    // Pinned: a changed hash would orphan every file written before it.
    assert_eq!(
        path(dir, "repo-1").file_name().unwrap().to_string_lossy(),
        "director-mode-approval-acd7f4645d3c38b3.yml"
    );
}

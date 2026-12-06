use super::*;

fn names(list: &[&str]) -> Deny {
    Deny::new(
        "project-a",
        list.iter()
            .map(ToString::to_string)
            .collect::<BTreeSet<_>>(),
    )
}

fn scratch(label: &str) -> std::path::PathBuf {
    std::env::temp_dir().join(format!(
        "refract-director-args-{label}-{}",
        uuid::Uuid::new_v4()
    ))
}

#[tokio::test]
async fn a_director_launch_passes_the_mcp_deny_file_as_a_config() {
    let dir = scratch("deny");
    std::fs::create_dir_all(&dir).unwrap();

    let args = director_overlay_args(
        &dir,
        ToolProfile::Director { strict: false },
        &names(&["mcp__alpha__one"]),
    )
    .await
    .unwrap();

    assert_eq!(args[0], "--config");
    let body = std::fs::read_to_string(&args[1]).unwrap();
    assert!(body.contains("\"mcp__alpha__one\": deny"), "{body}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_manager_launch_passes_the_mcp_deny_file_as_a_config() {
    let dir = scratch("manager-deny");
    std::fs::create_dir_all(&dir).unwrap();

    let args = director_overlay_args(&dir, ToolProfile::Manager, &names(&["mcp__alpha__one"]))
        .await
        .unwrap();

    assert_eq!(args[0], "--config");
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_launch_with_nothing_to_deny_or_another_profile_passes_no_overlay() {
    let dir = scratch("none");

    let director_without_names =
        director_overlay_args(&dir, ToolProfile::Director { strict: true }, &names(&[])).await;
    let standard = director_overlay_args(&dir, ToolProfile::Standard, &names(&["mcp__a__b"])).await;

    assert!(director_without_names.unwrap().is_empty());
    assert!(standard.unwrap().is_empty());
    assert!(!dir.exists(), "no overlay means no file");
}

#[tokio::test]
async fn a_director_overlay_that_cannot_be_written_fails_the_launch() {
    let dir = scratch("blocked");
    std::fs::write(&dir, "a file where the data folder should be").unwrap();

    let err = director_overlay_args(
        &dir,
        ToolProfile::Director { strict: false },
        &names(&["mcp__alpha__one"]),
    )
    .await
    .expect_err("a Director must not launch without its MCP policy");

    assert!(
        err.message.contains("not launching without it"),
        "{}",
        err.message
    );
    let _ = std::fs::remove_file(&dir);
}

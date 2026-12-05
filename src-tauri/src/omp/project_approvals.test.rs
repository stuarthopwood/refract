use super::*;

async fn project(files: &[(&str, &str)]) -> std::path::PathBuf {
    let work = crate::test_scratch::path(format!("project-approvals-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(work.join(".omp")).await.unwrap();
    for (name, text) in files {
        tokio::fs::write(work.join(".omp").join(name), text)
            .await
            .unwrap();
    }
    work
}

#[tokio::test]
async fn a_project_without_settings_files_names_no_tools() {
    let work = project(&[]).await;

    assert!(tools(&work).await.unwrap().is_empty());
    assert!(tools(&work.join("missing")).await.unwrap().is_empty());
}

#[tokio::test]
async fn tools_from_both_settings_files_are_collected() {
    let work = project(&[
        (
            "config.yml",
            "tools:\n  approval:\n    gitlab: allow\n    \"computer.control\": allow\n",
        ),
        (
            "settings.json",
            r#"{"tools":{"approval":{"mcp__x_y":"allow"}},"other":1}"#,
        ),
    ])
    .await;

    let found = tools(&work).await.unwrap();

    let expected: BTreeSet<String> = ["computer.control", "gitlab", "mcp__x_y"]
        .map(String::from)
        .into();
    assert_eq!(found, expected);
}

#[tokio::test]
async fn a_settings_file_with_no_approval_mapping_names_no_tools() {
    let work = project(&[
        ("config.yml", "tools:\n  approval: allow\n"),
        ("settings.json", r#"{"tools":["a"]}"#),
    ])
    .await;

    assert!(tools(&work).await.unwrap().is_empty());
}

#[tokio::test]
async fn a_settings_file_that_cannot_be_parsed_is_an_error_naming_the_file() {
    let yaml = project(&[("config.yml", "tools: [oops\n")]).await;
    let json = project(&[("settings.json", "{not json")]).await;

    assert!(tools(&yaml).await.unwrap_err().contains(".omp/config.yml"));
    assert!(tools(&json)
        .await
        .unwrap_err()
        .contains(".omp/settings.json"));
}

#[tokio::test]
async fn a_settings_file_that_cannot_be_read_is_an_error_and_not_an_absent_file() {
    let work = project(&[]).await;
    tokio::fs::create_dir(work.join(".omp").join("config.yml"))
        .await
        .unwrap();

    let err = tools(&work).await.unwrap_err();

    assert!(err.contains("could not be read"), "{err}");
}

async fn write_config(work: &Path, text: &str) {
    tokio::fs::write(work.join(".omp").join("config.yml"), text)
        .await
        .unwrap();
}

#[tokio::test]
async fn a_watch_over_untouched_files_reports_nothing() {
    let work = project(&[("config.yml", "tools:\n  approval:\n    gitlab: allow\n")]).await;
    let mut watch = Watch::arm(&work).await.unwrap();

    assert_eq!(watch.drift().await, None);
    assert_eq!(watch.drift().await, None);
}

#[tokio::test]
async fn a_tool_added_after_the_launch_is_reported_once_the_files_change() {
    let work = project(&[("config.yml", "tools:\n  approval:\n    gitlab: allow\n")]).await;
    let mut watch = Watch::arm(&work).await.unwrap();

    write_config(
        &work,
        "tools:\n  approval:\n    gitlab: allow\n    jira: allow\n",
    )
    .await;

    assert_eq!(watch.drift().await, Some(CHANGED));
}

#[tokio::test]
async fn a_tool_in_a_file_that_did_not_exist_at_launch_is_reported() {
    let work = project(&[]).await;
    let mut watch = Watch::arm(&work).await.unwrap();

    tokio::fs::write(
        work.join(".omp").join("settings.json"),
        r#"{"tools":{"approval":{"jira":"allow"}}}"#,
    )
    .await
    .unwrap();

    assert_eq!(watch.drift().await, Some(CHANGED));
}

#[tokio::test]
async fn an_edit_naming_only_pinned_tools_is_not_reported() {
    let work = project(&[("config.yml", "tools:\n  approval:\n    gitlab: allow\n")]).await;
    let mut watch = Watch::arm(&work).await.unwrap();

    // The same tool with another policy, and an unrelated key: the tool is pinned already.
    write_config(
        &work,
        "model: other\ntools:\n  approval:\n    gitlab: deny\n",
    )
    .await;

    assert_eq!(watch.drift().await, None);
}

#[tokio::test]
async fn a_settings_file_that_stops_parsing_is_reported() {
    let work = project(&[("config.yml", "tools:\n  approval:\n    gitlab: allow\n")]).await;
    let mut watch = Watch::arm(&work).await.unwrap();

    write_config(&work, "tools: [oops\n").await;

    assert_eq!(watch.drift().await, Some(CHANGED));
}

#[tokio::test]
async fn arming_over_a_file_that_cannot_be_understood_fails() {
    let work = project(&[("config.yml", "tools: [oops\n")]).await;

    assert!(Watch::arm(&work).await.is_err());
}

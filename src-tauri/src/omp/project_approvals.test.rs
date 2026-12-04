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

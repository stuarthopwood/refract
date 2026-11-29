// Unit tests for `omp::preinstalled_overlay`.

use super::*;

fn scratch(label: &str) -> PathBuf {
    let dir = crate::test_scratch::path(format!(
        "refract-skills-overlay-{label}-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn names(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn skills_dir(data: &Path) -> String {
    data.join("preinstalled")
        .join("skills")
        .to_string_lossy()
        .into_owned()
}

#[test]
fn the_union_keeps_order_and_drops_duplicates() {
    let merged = union(names(&["a", "b", "a"]), &names(&["b", "c"]));
    assert_eq!(merged, names(&["a", "b", "c"]));
}

#[test]
fn the_rendered_overlay_quotes_each_entry_and_writes_an_empty_list_as_brackets() {
    let text = render(&names(&["C:\\my skills"]), &[]);

    assert_eq!(
        text,
        "skills:\n  customDirectories:\n    - \"C:\\\\my skills\"\n  ignoredSkills: []\n"
    );
    assert_eq!(
        string_list(&text, "skills", "customDirectories").unwrap(),
        names(&["C:\\my skills"])
    );
}

#[tokio::test]
async fn the_overlay_lists_the_developers_directories_then_ours_and_their_ignored_skills_then_disabled_ones(
) {
    let data = scratch("union-data");
    let agent = scratch("union-agent");
    let config = agent.join("config.yml");
    let mine = skills_dir(&data);
    std::fs::write(
        &config,
        format!("skills:\n  customDirectories:\n    - /mine\n    - {mine}\n  ignoredSkills:\n    - old\n"),
    )
    .unwrap();

    let file = write(&data, Some(&config), &names(&["refract-handoff", "old"]))
        .await
        .unwrap();

    let text = std::fs::read_to_string(&file).unwrap();
    assert_eq!(
        string_list(&text, "skills", "customDirectories").unwrap(),
        vec!["/mine".to_string(), mine]
    );
    assert_eq!(
        string_list(&text, "skills", "ignoredSkills").unwrap(),
        names(&["old", "refract-handoff"])
    );
    assert_eq!(file, path(&data));
}

#[tokio::test]
async fn a_missing_config_is_an_empty_value() {
    let data = scratch("missing-data");
    let absent = scratch("missing-agent").join("config.yml");

    let file = write(&data, Some(&absent), &[]).await.unwrap();

    let text = std::fs::read_to_string(file).unwrap();
    assert_eq!(
        string_list(&text, "skills", "customDirectories").unwrap(),
        vec![skills_dir(&data)]
    );
    assert!(string_list(&text, "skills", "ignoredSkills")
        .unwrap()
        .is_empty());
    assert!(write(&data, None, &[]).await.is_ok());
}

#[tokio::test]
async fn a_config_that_cannot_be_read_gives_the_warning_and_no_overlay() {
    let data = scratch("unreadable-data");
    // A folder where the file should be makes the read fail without being "not found".
    let config = scratch("unreadable-agent").join("config.yml");
    std::fs::create_dir_all(&config).unwrap();

    let err = write(&data, Some(&config), &[]).await.unwrap_err();

    assert_eq!(err, CONFIG_UNREADABLE);
    assert!(!path(&data).exists());
}

#[tokio::test]
async fn a_config_in_a_shape_we_cannot_read_gives_the_warning_and_no_overlay() {
    let data = scratch("shape-data");
    let config = scratch("shape-agent").join("config.yml");
    std::fs::write(&config, "skills:\n  customDirectories: just-one-path\n").unwrap();

    let err = write(&data, Some(&config), &[]).await.unwrap_err();

    assert_eq!(err, CONFIG_UNREADABLE);
    assert!(!path(&data).exists());
}

#[tokio::test]
async fn the_developers_config_file_is_not_modified() {
    let data = scratch("untouched-data");
    let config = scratch("untouched-agent").join("config.yml");
    let original =
        "# mine\r\nskills:\r\n  customDirectories: [/mine]\r\ntools:\r\n  xdev: true\r\n";
    std::fs::write(&config, original).unwrap();

    write(&data, Some(&config), &names(&["x"])).await.unwrap();

    assert_eq!(std::fs::read_to_string(&config).unwrap(), original);
}

#[tokio::test]
async fn an_overlay_that_cannot_be_written_is_a_warning() {
    let blocker = scratch("blocked");
    let file = blocker.join("not-a-dir");
    std::fs::write(&file, b"x").unwrap();

    let err = write(&file, None, &[]).await.unwrap_err();

    assert!(err.contains("could not be written"), "{err}");
}

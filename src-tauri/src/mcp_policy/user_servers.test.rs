use super::*;
use serde_json::json;

fn write(dir: &Path, name: &str, body: &str) {
    std::fs::write(dir.join(name), body).unwrap();
}

#[tokio::test]
async fn both_files_merge_with_the_later_one_winning() {
    let dir = tempfile::tempdir().unwrap();
    write(
        dir.path(),
        "mcp.json",
        r#"{"mcpServers":{"a":{"command":"one"},"b":{"command":"keep"}},"disabledServers":["b"]}"#,
    );
    write(
        dir.path(),
        ".mcp.json",
        r#"{"mcpServers":{"a":{"command":"two"}},"enabledServers":["a"]}"#,
    );
    let read = read(dir.path()).await;
    assert_eq!(read.servers["a"], json!({"command": "two"}));
    assert_eq!(read.servers["b"], json!({"command": "keep"}));
    assert!(read.disabled.contains("b"));
    assert!(read.allowlist.contains("a"));
    assert!(read.notices.is_empty());
}

#[tokio::test]
async fn a_malformed_file_is_skipped_with_a_notice_that_holds_no_value() {
    let dir = tempfile::tempdir().unwrap();
    write(
        dir.path(),
        "mcp.json",
        r#"{"mcpServers": {"a": {"env": {"TOKEN": "s3cret"}"#,
    );
    write(
        dir.path(),
        ".mcp.json",
        r#"{"mcpServers":{"b":{"command":"x"}}}"#,
    );
    let read = read(dir.path()).await;
    assert_eq!(read.servers.keys().collect::<Vec<_>>(), ["b"]);
    assert_eq!(read.notices.len(), 1);
    assert!(!read.notices[0].contains("s3cret"));
    assert!(!format!("{read:?}").contains("s3cret"));
}

#[tokio::test]
async fn reading_leaves_the_user_files_byte_identical() {
    let dir = tempfile::tempdir().unwrap();
    let body = "{ \"mcpServers\" : {\"a\":{\"command\":\"x\"}} }\n";
    write(dir.path(), "mcp.json", body);
    read(dir.path()).await;
    assert_eq!(
        std::fs::read_to_string(dir.path().join("mcp.json")).unwrap(),
        body
    );
    assert!(!dir.path().join(".mcp.json").exists());
}

#[tokio::test]
async fn no_files_means_no_servers_and_project_config_on() {
    let dir = tempfile::tempdir().unwrap();
    let read = read(dir.path()).await;
    assert!(read.servers.is_empty() && read.notices.is_empty());
    assert!(read.project_config_enabled);
}

#[tokio::test]
async fn an_oversized_file_is_skipped() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "mcp.json", &" ".repeat(MAX_BYTES as usize + 1));
    let read = read(dir.path()).await;
    assert_eq!(read.notices.len(), 1);
}

#[test]
fn project_config_reads_the_nested_and_flat_keys() {
    assert!(project_config_enabled("a: 1\n"));
    assert!(!project_config_enabled(
        "mcp:\n  enableProjectConfig: false\n"
    ));
    assert!(!project_config_enabled(
        "mcp.enableProjectConfig: 'false' # off\n"
    ));
    assert!(project_config_enabled(
        "mcp:\n  enableProjectConfig: true\n"
    ));
    assert!(project_config_enabled(
        "other:\n  enableProjectConfig: false\n"
    ));
}

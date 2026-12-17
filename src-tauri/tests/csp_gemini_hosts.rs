//! Gemini traffic must stay in Rust: the webview CSP and capabilities never name Google hosts.

use std::fs;
use std::path::PathBuf;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

#[test]
fn csp_connect_src_is_exactly_self_and_ipc() {
    let text = fs::read_to_string(root().join("tauri.conf.json")).unwrap();
    let conf: serde_json::Value = serde_json::from_str(&text).unwrap();
    let csp = conf["app"]["security"]["csp"].as_str().expect("csp string");
    let connect = csp
        .split(';')
        .map(str::trim)
        .find(|d| d.starts_with("connect-src"))
        .expect("connect-src directive");
    assert_eq!(connect, "connect-src 'self' ipc: http://ipc.localhost");
}

#[test]
fn capabilities_never_mention_gemini_hosts() {
    let dir = root().join("capabilities");
    let mut checked = 0;
    for entry in fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if !path.is_file() {
            continue;
        }
        let text = fs::read_to_string(&path).unwrap().to_lowercase();
        assert!(!text.contains("googleapis"), "{}", path.display());
        assert!(!text.contains("generativelanguage"), "{}", path.display());
        checked += 1;
    }
    assert!(checked > 0, "no capability files found");
}

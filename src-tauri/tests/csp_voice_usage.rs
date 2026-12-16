//! Voice usage is counted and read in Rust: the voice usage work adds no webview network access.
//! The CSP and the capability grant are pinned to the values they had before it.

use std::fs;
use std::path::PathBuf;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn json(path: PathBuf) -> serde_json::Value {
    serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn connect_src_is_unchanged() {
    let conf = json(root().join("tauri.conf.json"));
    let csp = conf["app"]["security"]["csp"].as_str().expect("csp string");
    let connect = csp
        .split(';')
        .map(str::trim)
        .find(|d| d.starts_with("connect-src"))
        .expect("connect-src directive");
    assert_eq!(connect, "connect-src 'self' ipc: http://ipc.localhost");
}

#[test]
fn the_only_capability_grants_what_it_always_did() {
    let dir = root().join("capabilities");
    let files: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.is_file())
        .collect();
    assert_eq!(files, [dir.join("default.json")]);

    let permissions = json(dir.join("default.json"))["permissions"].clone();
    assert_eq!(
        permissions,
        serde_json::json!([
            "core:default",
            {
                "identifier": "opener:allow-open-url",
                "allow": [{ "url": "https://**" }, { "url": "http://**" }]
            }
        ])
    );
}

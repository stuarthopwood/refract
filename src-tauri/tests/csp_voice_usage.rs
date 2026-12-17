//! Voice usage is counted and read in Rust: it must add no webview network or file access.
//! The checks pin that invariant, not the exact files, so an unrelated capability change passes.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

/// The `connect-src` sources on main before the voice usage work.
const BASELINE_CONNECT_SOURCES: [&str; 3] = ["'self'", "ipc:", "http://ipc.localhost"];

/// URL scopes the opener grant had on main.
const BASELINE_OPEN_URL_SCOPES: [&str; 2] = ["https://**", "http://**"];

/// Plugin families that give the webview network or file access.
const NETWORK_OR_FS_PREFIXES: [&str; 6] =
    ["fs:", "http:", "websocket:", "shell:", "process:", "sql:"];

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn json(path: &Path) -> Value {
    serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
}

fn connect_sources() -> Vec<String> {
    let conf = json(&root().join("tauri.conf.json"));
    let csp = conf["app"]["security"]["csp"].as_str().expect("csp string");
    let directive = csp
        .split(';')
        .map(str::trim)
        .find(|d| d.starts_with("connect-src"))
        .expect("connect-src directive");
    directive
        .split_whitespace()
        .skip(1)
        .map(str::to_string)
        .collect()
}

fn capability_files() -> Vec<PathBuf> {
    let files: Vec<_> = fs::read_dir(root().join("capabilities"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "json"))
        .collect();
    assert!(!files.is_empty(), "no capability files found");
    files
}

#[test]
fn connect_src_allows_no_host_beyond_the_baseline() {
    let sources = connect_sources();
    assert!(!sources.is_empty(), "connect-src lists no source");
    for source in &sources {
        assert!(
            BASELINE_CONNECT_SOURCES.contains(&source.as_str()),
            "connect-src gained {source}"
        );
    }
}

#[test]
fn no_capability_grants_network_or_file_access_beyond_the_baseline() {
    for path in capability_files() {
        let capability = json(&path);
        let name = path.display();
        assert!(
            capability.get("remote").is_none(),
            "{name} lets remote origins call the IPC"
        );
        for permission in capability["permissions"].as_array().expect("permissions") {
            let (identifier, scopes) = match permission {
                Value::String(id) => (id.as_str(), Vec::new()),
                Value::Object(map) => (
                    map["identifier"].as_str().expect("permission identifier"),
                    ["allow", "deny"]
                        .iter()
                        .filter_map(|k| map.get(*k).and_then(Value::as_array))
                        .flatten()
                        .collect(),
                ),
                other => panic!("{name}: unexpected permission {other}"),
            };
            let blocked = NETWORK_OR_FS_PREFIXES
                .iter()
                .any(|p| identifier.starts_with(p));
            assert!(!blocked, "{name} grants {identifier}");
            let other_opener =
                identifier.starts_with("opener:") && identifier != "opener:allow-open-url";
            assert!(!other_opener, "{name} grants {identifier}");
            for scope in scopes {
                if let Some(url) = scope.get("url").and_then(Value::as_str) {
                    assert!(
                        BASELINE_OPEN_URL_SCOPES.contains(&url),
                        "{name}: {identifier} scope gained {url}"
                    );
                }
                assert!(
                    scope.get("path").is_none(),
                    "{name}: {identifier} gained a file scope"
                );
            }
        }
    }
}

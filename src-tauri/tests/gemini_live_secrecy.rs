//! The Gemini Live path never widens the webview's reach and never logs the key or the persona.

use std::fs;
use std::path::{Path, PathBuf};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

const LOG_MACROS: [&str; 10] = [
    "println!",
    "eprintln!",
    "print!",
    "eprint!",
    "dbg!",
    "trace!",
    "debug!",
    "info!",
    "warn!",
    "error!",
];

const SECRET_SUBSTRINGS: [&str; 6] = [
    "api_key",
    "apikey",
    ".expose",
    "persona",
    "goog-api-key",
    "system_instruction",
];

/// Every logging macro call in `source`, from the macro name to its matching close bracket.
fn log_calls(source: &str) -> Vec<&str> {
    let mut calls = Vec::new();
    for name in LOG_MACROS {
        let mut from = 0;
        while let Some(found) = source[from..].find(name) {
            let start = from + found;
            from = start + name.len();
            let before = source[..start].chars().next_back();
            let embedded = before.is_some_and(|c| c.is_alphanumeric() || c == '_');
            // `eprintln!` ends in `println!`; any other glued prefix is a different macro.
            if embedded && !(before == Some('e') && name.starts_with("print")) {
                continue;
            }
            let rest = &source[from..];
            let Some(open) = rest.find(['(', '[', '{']) else {
                continue;
            };
            let mut depth = 0usize;
            let mut end = rest.len();
            for (index, c) in rest[open..].char_indices() {
                match c {
                    '(' | '[' | '{' => depth += 1,
                    ')' | ']' | '}' => {
                        depth -= 1;
                        if depth == 0 {
                            end = open + index + 1;
                            break;
                        }
                    }
                    _ => {}
                }
            }
            calls.push(&source[start..from + end]);
        }
    }
    calls
}

fn leaks_a_secret(call: &str) -> bool {
    let lower = call.to_lowercase();
    SECRET_SUBSTRINGS
        .iter()
        .any(|needle| lower.contains(needle))
        || lower
            .split(|c: char| !(c.is_alphanumeric() || c == '_'))
            .any(|word| word == "key")
}

fn rust_sources(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            rust_sources(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs")
            && !path.to_string_lossy().ends_with(".test.rs")
        {
            out.push(path);
        }
    }
}

#[test]
fn the_scanner_flags_a_log_call_that_formats_the_key_or_the_persona() {
    let bad = [
        r#"info!("connecting with {}", api_key.expose());"#,
        r#"tracing::warn!(persona = %settings.persona, "setup");"#,
        r#"eprintln!("key {key}");"#,
        r#"debug!("{:?}", setup.system_instruction)"#,
    ];
    for source in bad {
        let calls = log_calls(source);
        assert!(
            !calls.is_empty() && calls.iter().all(|call| leaks_a_secret(call)),
            "{source}"
        );
    }
    let fine = r#"warn!("session {} closed with {}", id, code);"#;
    assert!(log_calls(fine).iter().all(|call| !leaks_a_secret(call)));
    let words = r#"info!("keepalive sent")"#;
    assert!(log_calls(words).iter().all(|call| !leaks_a_secret(call)));
}

#[test]
fn no_log_call_in_the_live_sources_formats_the_key_or_the_persona() {
    let dir = root().join("src/voice/gemini/live");
    let mut files = Vec::new();
    rust_sources(&dir, &mut files);
    assert!(
        !files.is_empty(),
        "no Live sources found in {}",
        dir.display()
    );
    // These hold the key or the persona on their way to the transport, so they are scanned too.
    for extra in [
        "src/ipc/voice_live_gemini.rs",
        "src/voice/manager_live.rs",
        "src/store/voice_turns.rs",
    ] {
        let path = root().join(extra);
        assert!(path.is_file(), "missing {}", path.display());
        files.push(path);
    }
    let sessions = files
        .iter()
        .filter(|f| {
            f.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("session"))
        })
        .count();
    assert!(sessions >= 3, "the session*.rs sources must be scanned");
    for file in files {
        let source = fs::read_to_string(&file).unwrap();
        for call in log_calls(&source) {
            assert!(
                !leaks_a_secret(call),
                "{} logs a secret: {call}",
                file.display()
            );
        }
    }
}

#[test]
fn live_adds_no_google_host_to_the_csp_or_the_capabilities() {
    let conf: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(root().join("tauri.conf.json")).unwrap()).unwrap();
    let csp = conf["app"]["security"]["csp"].as_str().expect("csp string");
    let connect = csp
        .split(';')
        .map(str::trim)
        .find(|d| d.starts_with("connect-src"))
        .expect("connect-src directive");
    assert_eq!(connect, "connect-src 'self' ipc: http://ipc.localhost");
    assert!(!csp.contains("generativelanguage"));

    let mut checked = 0;
    for entry in fs::read_dir(root().join("capabilities")).unwrap() {
        let path = entry.unwrap().path();
        if path.is_file() {
            let text = fs::read_to_string(&path).unwrap().to_lowercase();
            assert!(!text.contains("generativelanguage"), "{}", path.display());
            checked += 1;
        }
    }
    assert!(checked > 0, "no capability files found");
}

// Read-only view of a Project's `.omp/config.yml`: which settings it sets, and their scalar text.

use std::path::Path;

/// Largest project config read; a bigger file is not a plausible settings file.
const MAX_CONFIG_BYTES: u64 = 1024 * 1024;

/// A matching key written in a project's `.omp/config.yml`, as a dotted path with its scalar text
/// (quotes stripped), or `None` when the value is not a scalar. Reads only; a missing, unreadable
/// or symlinked file means no overrides (a link could point the read outside the Project).
pub async fn read(
    project_path: &Path,
    is_key: impl Fn(&str) -> bool,
) -> Vec<(String, Option<String>)> {
    use tokio::io::AsyncReadExt;
    let path = project_path.join(".omp").join("config.yml");
    match tokio::fs::symlink_metadata(&path).await {
        Ok(meta) if !meta.file_type().is_symlink() => {}
        _ => return Vec::new(),
    }
    let Ok(file) = tokio::fs::File::open(&path).await else {
        return Vec::new();
    };
    let mut bytes = Vec::new();
    if file
        .take(MAX_CONFIG_BYTES)
        .read_to_end(&mut bytes)
        .await
        .is_err()
    {
        return Vec::new();
    }
    scan(&String::from_utf8_lossy(&bytes), is_key)
}

/// Walks the indentation to build each key's dotted path; the first occurrence of a key wins.
fn scan(text: &str, is_key: impl Fn(&str) -> bool) -> Vec<(String, Option<String>)> {
    let mut stack: Vec<(usize, String)> = Vec::new();
    let mut found: Vec<(String, Option<String>)> = Vec::new();
    for line in text.lines() {
        let body = line.trim_start();
        if body.is_empty() || body.starts_with('#') || body.starts_with('-') {
            continue;
        }
        let Some((key, rest)) = body.split_once(':') else {
            continue;
        };
        let indent = line.len() - body.len();
        // YAML forbids tab indentation, so omp cannot read such a file either.
        if line[..indent].contains('\t') {
            continue;
        }
        while stack.last().is_some_and(|(i, _)| *i >= indent) {
            stack.pop();
        }
        let key = key.trim().trim_matches('"').trim_matches('\'');
        let dotted = stack
            .iter()
            .map(|(_, k)| k.as_str())
            .chain([key])
            .collect::<Vec<_>>()
            .join(".");
        if is_key(&dotted) && !found.iter().any(|(k, _)| *k == dotted) {
            found.push((dotted.clone(), scalar(rest)));
        }
        stack.push((indent, key.to_string()));
    }
    found
}

/// The text after `key:` when it is a plain or quoted scalar; `None` for a mapping or list (an
/// empty remainder, an inline `[`/`{`, or a block scalar marker) or a quote that never closes.
fn scalar(rest: &str) -> Option<String> {
    let rest = rest.trim();
    if rest.is_empty() || rest.starts_with(['#', '[', '{', '|', '>']) {
        return None;
    }
    match rest.chars().next().filter(|c| matches!(c, '"' | '\'')) {
        Some(quote) => unquote(&rest[1..], quote),
        None => Some(
            rest.split(" #")
                .next()
                .unwrap_or(rest)
                .trim_end()
                .to_string(),
        ),
    }
}

/// The text up to the closing quote: `\"` and `\\` unescaped inside double quotes, `''` inside
/// single quotes. `None` when the quote never closes.
fn unquote(body: &str, quote: char) -> Option<String> {
    let mut out = String::new();
    let mut chars = body.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' if quote == '"' => match chars.next()? {
                escaped @ ('"' | '\\') => out.push(escaped),
                other => out.extend(['\\', other]),
            },
            c if c == quote && quote == '\'' && chars.peek() == Some(&'\'') => {
                chars.next();
                out.push('\'');
            }
            c if c == quote => return Some(out),
            c => out.push(c),
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn every_key(_: &str) -> bool {
        true
    }

    fn found(text: &str, is_key: impl Fn(&str) -> bool) -> Vec<(String, Option<String>)> {
        scan(text, is_key)
    }

    #[test]
    fn project_config_keys_are_found_by_dotted_path() {
        let text =
            "compaction:\n  thresholdPercent: 50\n  other: 1\ntask:\n  maxConcurrency: 2\nfoo: 1\n";
        let keys: Vec<String> = found(text, |k| {
            k == "compaction.thresholdPercent" || k == "task.maxConcurrency"
        })
        .into_iter()
        .map(|(k, _)| k)
        .collect();
        assert_eq!(
            keys,
            vec!["compaction.thresholdPercent", "task.maxConcurrency"]
        );
    }

    #[test]
    fn a_scalar_is_captured_with_quotes_stripped_and_false_kept_as_text() {
        let text =
            "lsp:\n  enabled: false\nname: \"quoted # kept\"\nother: 'single'\nnum: 7 # note\n";
        let by_key = |key: &str| {
            found(text, every_key)
                .into_iter()
                .find(|(k, _)| k == key)
                .and_then(|(_, v)| v)
        };
        assert_eq!(by_key("lsp.enabled").as_deref(), Some("false"));
        assert_eq!(by_key("name").as_deref(), Some("quoted # kept"));
        assert_eq!(by_key("other").as_deref(), Some("single"));
        assert_eq!(by_key("num").as_deref(), Some("7"));
    }

    #[test]
    fn a_list_or_mapping_value_has_no_scalar() {
        let text = "order: [a, b]\nblock:\n  - a\n  - b\nmap:\n  k: 1\n";
        let all = found(text, |k| matches!(k, "order" | "block" | "map"));
        assert_eq!(
            all,
            vec![
                ("order".to_string(), None),
                ("block".to_string(), None),
                ("map".to_string(), None)
            ]
        );
    }

    #[test]
    fn the_first_occurrence_of_a_key_wins() {
        let all = found("a: 1\na: 2\n", every_key);
        assert_eq!(all, vec![("a".to_string(), Some("1".to_string()))]);
    }

    #[tokio::test]
    async fn a_missing_file_means_no_overrides() {
        let dir = crate::test_scratch::path("project-config-missing");
        std::fs::create_dir_all(&dir).unwrap();
        assert!(read(&dir, every_key).await.is_empty());
    }

    #[tokio::test]
    async fn a_file_over_one_mib_is_read_only_up_to_the_cap() {
        let dir = crate::test_scratch::path("project-config-big");
        std::fs::create_dir_all(dir.join(".omp")).unwrap();
        let mut text = String::from("early: 1\n");
        text.push_str(&"# padding\n".repeat(110_000));
        text.push_str("late: 2\n");
        std::fs::write(dir.join(".omp").join("config.yml"), text).unwrap();
        let keys: Vec<String> = read(&dir, every_key)
            .await
            .into_iter()
            .map(|(k, _)| k)
            .collect();
        assert_eq!(keys, vec!["early"]);
    }

    fn value_of(text: &str, key: &str) -> Option<Option<String>> {
        found(text, every_key)
            .into_iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v)
    }

    #[test]
    fn scalar_forms_read_as_yaml_does_or_fall_back_to_no_value() {
        let some = |s: &str| Some(Some(s.to_string()));
        let cases: [(&str, &str, Option<Option<String>>); 11] = [
            ("key: \"\"\n", "key", some("")),
            ("key: \"abc\n", "key", Some(None)),
            ("key: \"a\\\"b\"\n", "key", some("a\"b")),
            ("key: \"a\\\\\"\n", "key", some("a\\")),
            ("key: 'it''s'\n", "key", some("it's")),
            ("key: ~\n", "key", some("~")),
            ("key: null\n", "key", some("null")),
            ("key: a#b\n", "key", some("a#b")),
            ("key: a #b\n", "key", some("a")),
            ("url: a:b\n", "url", some("a:b")),
            ("a:\r\n  b: 1\r\nc: 2\r\n", "a.b", some("1")),
        ];
        for (text, key, expected) in cases {
            assert_eq!(value_of(text, key), expected, "{text:?}");
        }
        assert_eq!(value_of("a:\r\n  b: 1\r\nc: 2\r\n", "c"), some("2"));
    }

    #[test]
    fn a_dedent_over_several_levels_returns_to_the_right_parent() {
        let text = "a:\n  b:\n    c: 1\n  e: 2\nd: 3\n";
        let keys: Vec<String> = found(text, every_key).into_iter().map(|(k, _)| k).collect();
        assert_eq!(keys, vec!["a", "a.b", "a.b.c", "a.e", "d"]);
    }

    #[test]
    fn a_tab_indented_line_is_ignored_because_yaml_forbids_it() {
        let keys: Vec<String> = found("a:\n\tb: 1\nc: 2\n", every_key)
            .into_iter()
            .map(|(k, _)| k)
            .collect();
        assert_eq!(keys, vec!["a", "c"]);
    }

    fn write_config(dir: &Path, bytes: &[u8]) {
        std::fs::create_dir_all(dir.join(".omp")).unwrap();
        std::fs::write(dir.join(".omp").join("config.yml"), bytes).unwrap();
    }

    #[tokio::test]
    async fn a_file_that_is_not_utf8_still_yields_its_readable_keys() {
        let dir = crate::test_scratch::path("project-config-latin1");
        write_config(&dir, b"name: caf\xE9\nnext: 1\n");
        let all = read(&dir, every_key).await;
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].1.as_deref(), Some("caf\u{FFFD}"));
        assert_eq!(all[1], ("next".to_string(), Some("1".to_string())));
    }

    #[tokio::test]
    async fn a_config_yml_that_is_a_directory_means_no_overrides() {
        let dir = crate::test_scratch::path("project-config-dir");
        std::fs::create_dir_all(dir.join(".omp").join("config.yml")).unwrap();
        assert!(read(&dir, every_key).await.is_empty());
    }

    #[cfg(windows)]
    fn link_file(link: &Path, target: &Path) -> std::io::Result<()> {
        std::os::windows::fs::symlink_file(target, link)
    }

    #[cfg(unix)]
    fn link_file(link: &Path, target: &Path) -> std::io::Result<()> {
        std::os::unix::fs::symlink(target, link)
    }

    #[tokio::test]
    async fn a_symlinked_config_yml_is_not_followed() {
        let root = crate::test_scratch::path("project-config-link");
        let outside = root.join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.yml"), "leaked: 1\n").unwrap();
        let project = root.join("project");
        std::fs::create_dir_all(project.join(".omp")).unwrap();
        let linked = link_file(
            &project.join(".omp").join("config.yml"),
            &outside.join("secret.yml"),
        );
        if linked.is_err() {
            eprintln!("skipped: this machine cannot create symlinks");
            return;
        }
        assert!(read(&project, every_key).await.is_empty());

        let plain = root.join("plain");
        write_config(&plain, b"leaked: 1\n");
        assert_eq!(read(&plain, every_key).await.len(), 1);
    }
}

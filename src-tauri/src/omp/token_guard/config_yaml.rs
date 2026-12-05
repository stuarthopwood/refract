// Drops one stale `parent.leaf` key from omp's global `config.yml`. omp can only reset keys it
// knows, and each omp line knows only one of the two rare-tools keys, so the other is cut by hand.
// Line-based on purpose: the file keeps the user's comments and ordering, and there is no YAML crate.
// Quoted keys and flow maps (`tools: {xdev: true}`) are left untouched; tab indentation is invalid YAML and unsupported.

use std::io;
use std::path::Path;

use super::write_atomic_if_changed;

fn is_content(line: &str) -> bool {
    let trimmed = line.trim();
    !trimmed.is_empty() && !trimmed.starts_with('#')
}

fn indent_of(line: &str) -> usize {
    line.len() - line.trim_start_matches([' ', '\t']).len()
}

/// `key:` alone on the line (a trailing comment is fine), so the value is a block, not a scalar.
fn is_block_header(line: &str, key: &str) -> bool {
    let Some(rest) = line.trim_end().strip_prefix(key) else {
        return false;
    };
    let Some(rest) = rest.trim_start().strip_prefix(':') else {
        return false;
    };
    let rest = rest.trim();
    rest.is_empty() || rest.starts_with('#')
}

fn is_entry(line: &str, key: &str) -> bool {
    line.trim_start()
        .strip_prefix(key)
        .is_some_and(|rest| rest.trim_start().starts_with(':'))
}

/// `text` without `parent.leaf`, written either as `leaf:` inside a top-level `parent:` block or as
/// a top-level dotted `parent.leaf:` entry. `None` when the key is not there. A `parent:` block
/// left empty is dropped too, so omp never reads a null `parent`.
pub fn without_key(text: &str, parent: &str, leaf: &str) -> Option<String> {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let dotted = format!("{parent}.{leaf}");
    let mut remove = vec![false; lines.len()];
    let mut found = false;

    for (i, line) in lines.iter().enumerate() {
        if indent_of(line) == 0 && is_entry(line, &dotted) {
            remove[i] = true;
            found = true;
        }
    }

    for (i, line) in lines.iter().enumerate() {
        if indent_of(line) != 0 || !is_block_header(line, parent) {
            continue;
        }
        let block_end = lines[i + 1..]
            .iter()
            .position(|l| is_content(l) && indent_of(l) == 0)
            .map_or(lines.len(), |n| i + 1 + n);
        let child_indent = lines[i + 1..block_end]
            .iter()
            .find(|l| is_content(l))
            .map(|l| indent_of(l));
        let Some(child_indent) = child_indent else {
            continue;
        };
        let mut removed_here = false;
        for (j, line) in lines.iter().enumerate().take(block_end).skip(i + 1) {
            if is_content(line) && indent_of(line) == child_indent && is_entry(line, leaf) {
                remove[j] = true;
                removed_here = true;
            }
        }
        found |= removed_here;
        let anything_left = (i + 1..block_end).any(|j| is_content(lines[j]) && !remove[j]);
        if removed_here && !anything_left {
            remove[i] = true;
        }
    }

    found.then(|| {
        lines
            .iter()
            .zip(&remove)
            .filter(|(_, gone)| !**gone)
            .map(|(line, _)| *line)
            .collect()
    })
}

/// Removes `parent.leaf` from the YAML file at `path`. A missing file or key is not an error.
pub async fn remove_key_from_file(path: &Path, parent: &str, leaf: &str) -> io::Result<()> {
    let text = match tokio::fs::read_to_string(path).await {
        Ok(text) => text,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(err),
    };
    match without_key(&text, parent, leaf) {
        Some(updated) => write_atomic_if_changed(path, updated.as_bytes()).await,
        None => Ok(()),
    }
}

/// `value` with a trailing ` # comment` removed; a `#` inside quotes stays.
fn without_comment(value: &str) -> &str {
    let mut quote: Option<char> = None;
    let mut prev_space = true;
    for (i, c) in value.char_indices() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => {}
            None if c == '"' || c == '\'' => quote = Some(c),
            None if c == '#' && prev_space => return value[..i].trim_end(),
            None => {}
        }
        prev_space = c.is_whitespace();
    }
    value.trim_end()
}

/// One list entry: a double-quoted (JSON escapes), single-quoted or plain scalar. A mapping, a
/// nested list or an empty entry is refused, since the caller would copy it into another file.
fn scalar(raw: &str) -> Result<String, String> {
    let raw = without_comment(raw.trim());
    if raw.is_empty() {
        return Err("an empty list entry".to_string());
    }
    if raw.starts_with('"') {
        return serde_json::from_str::<String>(raw).map_err(|_| format!("unreadable entry {raw}"));
    }
    if let Some(inner) = raw.strip_prefix('\'').and_then(|r| r.strip_suffix('\'')) {
        return Ok(inner.replace("''", "'"));
    }
    let nested = raw.starts_with(['[', '{', '&', '*', '!', '|', '>']) || raw.contains(": ");
    if nested {
        return Err(format!("unsupported entry {raw}"));
    }
    Ok(raw.to_string())
}

/// The entries of a one-line `[a, "b"]` list; commas inside quotes do not split. A quote opens
/// only at the start of an entry, so `[C:\O'Brien, x]` keeps its apostrophe.
fn flow_list(inner: &str) -> Result<Vec<String>, String> {
    let mut items = Vec::new();
    let mut quote: Option<char> = None;
    let mut start = 0;
    let mut at_entry_start = true;
    let mut skip_next = false;
    for (i, c) in inner.char_indices() {
        if skip_next {
            skip_next = false;
            continue;
        }
        match quote {
            // `''` is an escaped apostrophe inside a single-quoted entry.
            Some('\'') if c == '\'' => {
                if inner[i + 1..].starts_with('\'') {
                    skip_next = true;
                } else {
                    quote = None;
                }
            }
            Some('"') if c == '\\' => skip_next = true,
            Some(q) if c == q => quote = None,
            Some(_) => {}
            None if c == ',' => {
                items.push(scalar(&inner[start..i])?);
                start = i + 1;
                at_entry_start = true;
                continue;
            }
            None if at_entry_start && (c == '"' || c == '\'') => quote = Some(c),
            None => {}
        }
        if !c.is_whitespace() {
            at_entry_start = false;
        }
    }
    let last = inner[start..].trim();
    if !last.is_empty() || !items.is_empty() {
        items.push(scalar(last)?);
    }
    Ok(items)
}

/// `"key":` or `'key':` at the start of a line: a spelling this reader does not follow.
fn is_quoted_key(line: &str, key: &str) -> bool {
    let trimmed = line.trim_start();
    ['"', '\''].into_iter().any(|q| {
        trimmed
            .strip_prefix(q)
            .and_then(|r| r.strip_prefix(key))
            .and_then(|r| r.strip_prefix(q))
            .is_some_and(|r| r.trim_start().starts_with(':'))
    })
}

/// Where the key at `path` is written within `lines` (the whole file, or one block's lines): a
/// dotted entry such as `images.urls.command:` or a nested block, at any depth. Returns the line
/// index and the indent of that line, `None` when the key is not there. A key written in a shape
/// this reader cannot follow (quoted key, flow map, scalar parent, tab indent) is an `Err`: reading
/// it as absent would let a caller replace the value.
fn find_path(lines: &[&str], path: &[&str]) -> Result<Option<(usize, usize)>, String> {
    let Some(level) = lines.iter().find(|l| is_content(l)).map(|l| indent_of(l)) else {
        return Ok(None);
    };
    let unsupported = || format!("{} is written in a form that cannot be read here", path[0]);
    for (i, line) in lines.iter().enumerate() {
        if !is_content(line) || indent_of(line) != level {
            continue;
        }
        if is_quoted_key(line, path[0]) {
            return Err(unsupported());
        }
        for depth in 1..=path.len() {
            let key = path[..depth].join(".");
            if !is_entry(line, &key) {
                continue;
            }
            if depth == path.len() {
                return Ok(Some((i, level)));
            }
            if !is_block_header(line.trim_start(), &key) {
                let value = line.split_once(':').map_or("", |(_, v)| v);
                if matches!(without_comment(value.trim()), "null" | "~") {
                    break;
                }
                return Err(unsupported());
            }
            let end = lines[i + 1..]
                .iter()
                .position(|l| is_content(l) && indent_of(l) <= level)
                .map_or(lines.len(), |n| i + 1 + n);
            let block = &lines[i + 1..end];
            if block.iter().any(|l| is_content(l) && l.starts_with('\t')) {
                return Err(unsupported());
            }
            return Ok(find_path(block, &path[depth..])?.map(|(j, indent)| (i + 1 + j, indent)));
        }
    }
    Ok(None)
}

/// The string list at `parent.leaf`; see `string_list_at`.
pub fn string_list(text: &str, parent: &str, leaf: &str) -> Result<Vec<String>, String> {
    string_list_at(text, &[parent, leaf])
}

/// The string list at `path`; an absent key or `null` is an empty list. A shape this line-based
/// reader does not understand (a multi-line flow list, a nested entry, an unreadable parent) is an
/// `Err`, so the caller can refuse to copy a value it might get wrong.
pub fn string_list_at(text: &str, path: &[&str]) -> Result<Vec<String>, String> {
    let lines: Vec<&str> = text.lines().collect();
    let Some((at, indent)) = find_path(&lines, path)? else {
        return Ok(Vec::new());
    };
    let name = path.join(".");
    let value = lines[at].split_once(':').map_or("", |(_, v)| v);
    let value = without_comment(value.trim());
    if value.is_empty() {
        let mut items = Vec::new();
        for line in &lines[at + 1..] {
            if !is_content(line) {
                continue;
            }
            let entry = line.trim_start().strip_prefix("- ");
            let in_block =
                indent_of(line) > indent || (indent_of(line) == indent && entry.is_some());
            if !in_block {
                break;
            }
            let Some(entry) = entry else {
                return Err(format!("{name} holds something other than a list of text"));
            };
            items.push(scalar(entry)?);
        }
        return Ok(items);
    }
    if value == "null" || value == "~" {
        return Ok(Vec::new());
    }
    match value.strip_prefix('[').and_then(|v| v.strip_suffix(']')) {
        Some(inner) => flow_list(inner),
        None => Err(format!("{name} is not a list of text")),
    }
}

/// The text at `path`; an absent, empty or `null` key is `None`. A number, a boolean, a list or a
/// map is an `Err`: the caller writes the value back as text, so any other type would change.
pub fn string_at(text: &str, path: &[&str]) -> Result<Option<String>, String> {
    let lines: Vec<&str> = text.lines().collect();
    let Some((at, level)) = find_path(&lines, path)? else {
        return Ok(None);
    };
    let not_text = || format!("{} is not text", path.join("."));
    let value = lines[at].split_once(':').map_or("", |(_, v)| v);
    let value = without_comment(value.trim());
    if value == "null" || value == "~" {
        return Ok(None);
    }
    if value.is_empty() {
        let nested = lines[at + 1..]
            .iter()
            .find(|l| is_content(l))
            .is_some_and(|l| indent_of(l) > level || l.trim_start().starts_with("- "));
        return if nested { Err(not_text()) } else { Ok(None) };
    }
    let plain = !value.starts_with(['"', '\'']);
    if plain && (matches!(value, "true" | "false") || value.parse::<f64>().is_ok()) {
        return Err(not_text());
    }
    scalar(value).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_the_leaf_and_keeps_its_siblings_and_comments() {
        let text = "tools:\n  artifactSpillThreshold: 30\n  # on demand\n  xdev: false\nother: 1\n";
        assert_eq!(
            without_key(text, "tools", "xdev").as_deref(),
            Some("tools:\n  artifactSpillThreshold: 30\n  # on demand\nother: 1\n")
        );
    }

    #[test]
    fn drops_a_parent_block_the_removal_leaves_empty() {
        let text = "a: 1\ntools:\n  xdev: true\nb: 2\n";
        assert_eq!(
            without_key(text, "tools", "xdev").as_deref(),
            Some("a: 1\nb: 2\n")
        );
    }

    #[test]
    fn drops_a_top_level_dotted_entry() {
        let text = "a: 1\ntools.xdev: false\nb: 2\n";
        assert_eq!(
            without_key(text, "tools", "xdev").as_deref(),
            Some("a: 1\nb: 2\n")
        );
    }

    #[test]
    fn leaves_other_keys_and_deeper_namesakes_alone() {
        assert_eq!(
            without_key("tools:\n  commands: true\n", "tools", "xdev"),
            None
        );
        assert_eq!(without_key("task:\n  xdev: 1\n", "tools", "xdev"), None);
        assert_eq!(
            without_key("tools:\n  nested:\n    xdev: 1\n", "tools", "xdev"),
            None
        );
        assert_eq!(without_key("tools: {xdev: true}\n", "tools", "xdev"), None);
        assert_eq!(without_key("", "tools", "xdev"), None);
    }

    #[test]
    fn keeps_crlf_line_endings() {
        let text = "tools:\r\n  commands: true\r\n  xdev: false\r\n";
        assert_eq!(
            without_key(text, "tools", "xdev").as_deref(),
            Some("tools:\r\n  commands: true\r\n")
        );
    }

    #[tokio::test]
    async fn rewrites_the_file_and_ignores_a_missing_one() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().to_path_buf();
        let file = dir.join("config.yml");
        std::fs::write(&file, "tools:\n  commands: true\n  xdev: false\n").unwrap();
        remove_key_from_file(&file, "tools", "xdev").await.unwrap();
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "tools:\n  commands: true\n"
        );
        remove_key_from_file(&dir.join("absent.yml"), "tools", "xdev")
            .await
            .unwrap();
    }

    #[test]
    fn reads_a_block_list_under_its_parent_and_ignores_siblings() {
        let text = "skills:\n  enabled: true\n  customDirectories:\n    - C:\\tools\\skills\n    - \"quoted dir\"  # note\n    - 'it''s'\n  ignoredSkills: [a, \"b, c\"]\nother: 1\n";
        assert_eq!(
            string_list(text, "skills", "customDirectories").unwrap(),
            vec!["C:\\tools\\skills", "quoted dir", "it's"]
        );
        assert_eq!(
            string_list(text, "skills", "ignoredSkills").unwrap(),
            vec!["a", "b, c"]
        );
    }

    #[test]
    fn reads_a_dotted_key_and_a_list_level_with_its_parent_key() {
        let text = "skills.customDirectories:\n- /a\n- /b\nnext: 1\n";
        assert_eq!(
            string_list(text, "skills", "customDirectories").unwrap(),
            vec!["/a", "/b"]
        );
    }

    #[test]
    fn an_absent_key_or_null_or_empty_list_is_empty() {
        assert!(string_list("", "skills", "ignoredSkills")
            .unwrap()
            .is_empty());
        assert!(string_list("tools:\n  x: 1\n", "skills", "ignoredSkills")
            .unwrap()
            .is_empty());
        let text = "skills:\n  ignoredSkills: []\n  customDirectories: null\n";
        assert!(string_list(text, "skills", "ignoredSkills")
            .unwrap()
            .is_empty());
        assert!(string_list(text, "skills", "customDirectories")
            .unwrap()
            .is_empty());
    }

    #[test]
    fn a_shape_it_cannot_read_is_an_error_not_a_guess() {
        for text in [
            "skills:\n  ignoredSkills: just-text\n",
            "skills:\n  ignoredSkills:\n    - name: x\n",
            "skills:\n  ignoredSkills:\n    - [a]\n",
            "skills:\n  ignoredSkills:\n    key: v\n",
            "skills:\n  ignoredSkills: [a,\n    b]\n",
        ] {
            assert!(
                string_list(text, "skills", "ignoredSkills").is_err(),
                "{text}"
            );
        }
    }

    #[test]
    fn crlf_line_endings_read_the_same() {
        let text = "skills:\r\n  ignoredSkills:\r\n    - a\r\n    - b\r\n";
        assert_eq!(
            string_list(text, "skills", "ignoredSkills").unwrap(),
            vec!["a", "b"]
        );
    }

    #[test]
    fn a_parent_in_a_shape_it_cannot_follow_is_an_error_not_an_empty_list() {
        for text in [
            "skills: {customDirectories: [/a]}\n",
            "\"skills\":\n  customDirectories:\n    - /a\n",
            "'skills':\n  customDirectories:\n    - /a\n",
            "skills: enabled\n",
            "skills:\n\tcustomDirectories:\n\t\t- /a\n",
            "skills:\n  \"customDirectories\":\n    - /a\n",
        ] {
            assert!(
                string_list(text, "skills", "customDirectories").is_err(),
                "{text}"
            );
        }
    }

    #[test]
    fn a_null_or_empty_parent_is_an_empty_list() {
        for text in [
            "skills: null\n",
            "skills: ~ # none\n",
            "skills:\n",
            "other: 1\n",
        ] {
            assert!(
                string_list(text, "skills", "customDirectories")
                    .unwrap()
                    .is_empty(),
                "{text}"
            );
        }
    }

    #[test]
    fn a_quote_opens_only_at_the_start_of_an_entry() {
        let text = "skills:\n  customDirectories: [C:\\O'Brien, x, 'it''s, ok', \"a,b\"]\n";
        assert_eq!(
            string_list(text, "skills", "customDirectories").unwrap(),
            vec!["C:\\O'Brien", "x", "it's, ok", "a,b"]
        );
    }

    #[test]
    fn reads_nested_and_dotted_paths_and_top_level_keys() {
        let text = "shellPath: 'C:\\sh\\bash.exe' # mine\nimages:\n  urls:\n    command: fetch\nbrowser.webkitPath: \"p q\"\nextensions:\n  - /e1\npython:\n  interpreter: null\n";
        assert_eq!(
            string_at(text, &["shellPath"]).unwrap().as_deref(),
            Some("C:\\sh\\bash.exe")
        );
        assert_eq!(
            string_at(text, &["images", "urls", "command"])
                .unwrap()
                .as_deref(),
            Some("fetch")
        );
        assert_eq!(
            string_at(text, &["browser", "webkitPath"])
                .unwrap()
                .as_deref(),
            Some("p q")
        );
        assert_eq!(string_at(text, &["python", "interpreter"]).unwrap(), None);
        assert_eq!(string_at(text, &["ovnfs", "path"]).unwrap(), None);
        assert_eq!(string_list_at(text, &["extensions"]).unwrap(), vec!["/e1"]);
    }

    #[test]
    fn a_value_of_another_type_is_an_error_not_text() {
        for text in [
            "bash:\n  direnv: true\n",
            "bash:\n  direnv: 3\n",
            "bash:\n  direnv:\n    a: 1\n",
            "bash:\n  direnv:\n    - a\n",
            "bash:\n  direnv: [a]\n",
            "bash: {direnv: off}\n",
        ] {
            assert!(string_at(text, &["bash", "direnv"]).is_err(), "{text}");
        }
        assert_eq!(
            string_at("bash:\n  direnv: off\n", &["bash", "direnv"])
                .unwrap()
                .as_deref(),
            Some("off")
        );
    }
}

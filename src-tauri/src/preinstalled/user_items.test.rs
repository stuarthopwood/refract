// Unit tests for `preinstalled::user_items`.

use super::*;
use std::collections::BTreeMap;

fn scratch(label: &str) -> PathBuf {
    let dir = crate::test_scratch::path(format!(
        "refract-user-items-{label}-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn write(dir: &Path, rel: &str, text: &str) {
    let file = dir.join(rel);
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, text).unwrap();
}

/// Every file under `dir` with its bytes, to prove nothing there changed.
fn snapshot(dir: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut out = BTreeMap::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(next) = stack.pop() {
        for entry in std::fs::read_dir(&next).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                stack.push(path);
            } else {
                out.insert(path.clone(), std::fs::read(&path).unwrap());
            }
        }
    }
    out
}

#[tokio::test]
async fn a_fake_agent_dir_lists_its_skills_then_hooks_by_name() {
    let agent = scratch("list");
    write(
        &agent,
        "skills/zeta/SKILL.md",
        "---\nname: zeta\ndescription: Last skill\n---\nbody\n",
    );
    write(
        &agent,
        "skills/alpha/SKILL.md",
        "---\ndescription: \"First skill\"\n---\n",
    );
    write(
        &agent,
        "hooks/guard.js",
        "// Blocks risky commands.\n// Second line.\n\nmodule.exports = {};\n",
    );
    write(&agent, "config.yml", "mine: true\n");

    let rows = list(&agent).await;

    let seen: Vec<_> = rows
        .iter()
        .map(|r| (r.kind, r.name.as_str(), r.description.as_str()))
        .collect();
    assert_eq!(
        seen,
        [
            (Kind::Skill, "alpha", "First skill"),
            (Kind::Skill, "zeta", "Last skill"),
            (Kind::Hook, "guard", "Blocks risky commands. Second line."),
        ]
    );
    assert_eq!(
        rows[0].path,
        agent
            .join("skills")
            .join("alpha")
            .join("SKILL.md")
            .to_string_lossy()
    );
}

#[tokio::test]
async fn a_block_description_and_a_block_comment_are_read() {
    let agent = scratch("blocks");
    write(
        &agent,
        "skills/long/SKILL.md",
        "---\nname: long\ndescription: >\n  Does one thing\n  across two lines\nother: x\n---\n",
    );
    write(
        &agent,
        "hooks/doc.js",
        "#!/usr/bin/env node\n/**\n * Warns first.\n *\n * @param x ignored\n */\nconst a = 1;\n",
    );

    let rows = list(&agent).await;

    assert_eq!(rows[0].description, "Does one thing across two lines");
    assert_eq!(rows[1].description, "Warns first.");
}

#[tokio::test]
async fn a_file_without_a_description_lists_with_an_empty_one() {
    let agent = scratch("bare");
    write(&agent, "skills/plain/SKILL.md", "no frontmatter\n");
    write(&agent, "hooks/plain.js", "module.exports = {};\n");

    let rows = list(&agent).await;

    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|r| r.description.is_empty()));
    assert_eq!(rows[0].name, "plain");
}

#[tokio::test]
async fn an_oversized_file_is_cut_at_the_cap_and_a_split_character_is_safe() {
    let agent = scratch("big");
    let filler = "é".repeat(MAX_FILE_BYTES as usize);
    write(
        &agent,
        "skills/late/SKILL.md",
        &format!("---\nname: late\n---\n{filler}\ndescription: never seen\n"),
    );
    write(
        &agent,
        "hooks/early.js",
        &format!("// Seen at the top.\n{filler}\n"),
    );
    write(
        &agent,
        "hooks/split.js",
        &format!("// {}\n", "é".repeat(MAX_FILE_BYTES as usize / 2)),
    );

    let rows = list(&agent).await;

    assert_eq!(
        rows.iter().find(|r| r.name == "late").unwrap().description,
        ""
    );
    assert_eq!(
        rows.iter().find(|r| r.name == "early").unwrap().description,
        "Seen at the top."
    );
    let split = rows.iter().find(|r| r.name == "split").unwrap();
    assert_eq!(split.description.chars().count(), MAX_DESCRIPTION_CHARS);
}

#[tokio::test]
async fn at_most_the_item_cap_is_listed() {
    let agent = scratch("cap");
    for i in 0..(MAX_ITEMS + 20) {
        write(&agent, &format!("skills/s{i:04}/SKILL.md"), "x");
    }
    write(&agent, "hooks/h.js", "x");

    let rows = list(&agent).await;

    assert_eq!(rows.len(), MAX_ITEMS);
    assert!(rows.iter().all(|r| r.kind == Kind::Skill));
}

#[tokio::test]
async fn a_missing_dir_and_unrelated_entries_list_nothing() {
    let missing = scratch("none").join("absent");
    assert!(list(&missing).await.is_empty());

    let agent = scratch("noise");
    write(&agent, "skills/not-a-skill/readme.md", "x");
    write(&agent, "skills/loose.md", "x");
    write(&agent, "hooks/notes.txt", "x");
    std::fs::create_dir_all(agent.join("hooks").join("folder.js")).unwrap();

    assert!(list(&agent).await.is_empty());
}

#[tokio::test]
async fn listing_leaves_the_dir_byte_identical() {
    let agent = scratch("readonly");
    write(&agent, "skills/mine/SKILL.md", "---\nname: mine\n---\n");
    write(&agent, "hooks/mine.js", "// Mine.\n");
    write(&agent, "config.yml", "skills:\n  customDirectories: []\n");
    let before = snapshot(&agent);

    list(&agent).await;

    assert_eq!(snapshot(&agent), before);
}

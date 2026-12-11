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
    assert_eq!(
        split.description.chars().count(),
        MAX_LISTED_DESCRIPTION_CHARS + 1
    );
    assert!(split.description.ends_with('…'));
}

const LISTED: usize = 1024;

/// The listed description of a skill whose frontmatter `description` is `text`.
async fn skill_description(text: &str) -> String {
    let agent = scratch("skill-desc");
    write(
        &agent,
        "skills/s/SKILL.md",
        &format!("---\nname: s\ndescription: {text}\n---\nbody\n"),
    );
    list(&agent).await.remove(0).description
}

/// The listed description of a hook whose header comment is the single line `text`.
async fn hook_description(text: &str) -> String {
    let agent = scratch("hook-desc");
    write(
        &agent,
        "hooks/h.js",
        &format!("// {text}\nmodule.exports = {{}};\n"),
    );
    list(&agent).await.remove(0).description
}

#[tokio::test]
async fn a_skill_description_of_exactly_the_limit_is_returned_unchanged() {
    let text = format!("{}a", "ab ".repeat(341));
    assert_eq!(text.chars().count(), LISTED);

    assert_eq!(skill_description(&text).await, text);
}

#[tokio::test]
async fn a_300_char_skill_description_is_listed_whole() {
    let text = "abcd ".repeat(60).trim_end().to_string();
    assert!(text.chars().count() > 200);

    assert_eq!(skill_description(&text).await, text);
}

#[tokio::test]
async fn a_longer_skill_description_is_cut_at_the_last_space_with_an_ellipsis() {
    let text = format!("{}  {}", "a".repeat(990), "b".repeat(33));
    assert_eq!(text.chars().count(), LISTED + 1);

    assert_eq!(
        skill_description(&text).await,
        format!("{}…", "a".repeat(990))
    );
}

#[tokio::test]
async fn a_long_skill_description_with_no_space_in_the_limit_is_hard_cut() {
    let unbroken = "x".repeat(1500);
    let space_after_limit = format!("{} tail", "x".repeat(1100));
    let expected = format!("{}…", "x".repeat(LISTED));

    assert_eq!(skill_description(&unbroken).await, expected);
    assert_eq!(skill_description(&space_after_limit).await, expected);
}

#[tokio::test]
async fn multi_byte_skill_text_is_cut_by_characters_at_the_limit() {
    let spaced = "é😀 ".repeat(400);
    let cut_at_space = skill_description(&spaced).await;
    assert_eq!(cut_at_space, format!("{}é😀…", "é😀 ".repeat(340)));
    assert!(cut_at_space.chars().count() <= LISTED + 1);

    let emoji = skill_description(&"😀".repeat(1100)).await;
    assert_eq!(emoji, format!("{}…", "😀".repeat(LISTED)));

    let accented = skill_description(&"é".repeat(1100)).await;
    assert_eq!(accented, format!("{}…", "é".repeat(LISTED)));
}

#[tokio::test]
async fn a_300_char_hook_header_comment_is_listed_whole() {
    let text = "word ".repeat(60).trim_end().to_string();

    assert_eq!(hook_description(&text).await, text);
}

// A word ending exactly at the cap and followed by whitespace is dropped: the cut is at the last whitespace within the first 1,024 characters, as specified.
#[tokio::test]
async fn a_long_hook_header_comment_is_cut_at_the_last_space_with_an_ellipsis() {
    let text = "word ".repeat(300).trim_end().to_string();

    assert_eq!(
        hook_description(&text).await,
        format!("{}word…", "word ".repeat(203))
    );
}

#[tokio::test]
async fn a_long_hook_header_comment_with_no_space_in_the_limit_is_hard_cut() {
    assert_eq!(
        hook_description(&"é".repeat(1300)).await,
        format!("{}…", "é".repeat(LISTED))
    );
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

#[tokio::test]
async fn a_frontmatter_name_overrides_the_folder_name() {
    let agent = scratch("named");
    write(
        &agent,
        "skills/folder/SKILL.md",
        "---\nname: shown-name\n---\n",
    );

    let rows = list(&agent).await;

    assert_eq!(rows[0].name, "shown-name");
    assert!(find(&agent, Kind::Skill, "shown-name").await.is_some());
    assert!(find(&agent, Kind::Skill, "folder").await.is_none());
}

#[tokio::test]
async fn a_name_longer_than_the_cap_is_clipped() {
    let agent = scratch("long-name");
    let long = "n".repeat(MAX_NAME_CHARS + 20);
    write(
        &agent,
        "skills/folder/SKILL.md",
        &format!("---\nname: {long}\n---\n"),
    );
    write(&agent, &format!("hooks/{long}.js"), "// Hook.\n");

    let rows = list(&agent).await;

    assert_eq!(rows.len(), 2);
    for row in &rows {
        assert_eq!(row.name.chars().count(), MAX_NAME_CHARS, "{:?}", row.kind);
    }
}

/// A file symlink where the platform allows one; `false` when creation is refused, so the test skips.
fn link_file(target: &Path, link: &Path) -> bool {
    #[cfg(windows)]
    let made = std::os::windows::fs::symlink_file(target, link);
    #[cfg(unix)]
    let made = std::os::unix::fs::symlink(target, link);
    made.is_ok()
}

#[tokio::test]
async fn a_hook_that_is_a_link_is_skipped() {
    let agent = scratch("link-hook");
    let outside = scratch("link-hook-outside");
    write(&outside, "real.js", "// Real.\n");
    write(&agent, "hooks/own.js", "// Own.\n");
    if !link_file(
        &outside.join("real.js"),
        &agent.join("hooks").join("linked.js"),
    ) {
        return;
    }

    let rows = list(&agent).await;

    let names: Vec<_> = rows.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, ["own"]);
}

#[cfg(windows)]
#[tokio::test]
async fn a_skill_folder_that_is_a_junction_is_listed_by_its_own_file() {
    let agent = scratch("junction-skill");
    let outside = scratch("junction-skill-outside");
    write(&outside, "SKILL.md", "---\nname: linked\n---\n");
    std::fs::create_dir_all(agent.join("skills")).unwrap();
    crate::test_scratch::make_junction(&agent.join("skills").join("linked"), &outside);

    let rows = list(&agent).await;

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].name, "linked");
    assert!(rows[0].path.ends_with("SKILL.md"));
}

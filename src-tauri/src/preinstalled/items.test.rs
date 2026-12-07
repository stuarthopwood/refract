// Unit tests for `preinstalled::items`.

use super::*;
use crate::preinstalled::{manifest, prepare};
use serde_json::json;
use std::collections::BTreeMap;
use std::path::PathBuf;

fn scratch(label: &str) -> PathBuf {
    let dir = crate::test_scratch::path(format!("refract-items-{label}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn skill_file(root: &Path) -> PathBuf {
    install::file_path(root, Kind::Skill, "refract-handoff").unwrap()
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
                let bytes = std::fs::read(&path).unwrap();
                out.insert(path, bytes);
            }
        }
    }
    out
}

#[tokio::test]
async fn the_bundled_skill_is_listed_with_its_file_and_is_not_edited() {
    let root = scratch("list");
    prepare(&root).await.unwrap();
    let saved = manifest::load(&root).await.unwrap();

    let rows = list(&root, &saved, &[]).await;

    let row = rows.iter().find(|r| r.name == "refract-handoff").unwrap();
    assert_eq!(row.kind, Kind::Skill);
    assert_eq!(row.path, skill_file(&root).to_string_lossy());
    assert!(row.enabled && !row.edited && row.clash.is_none());
    assert!(rows.iter().all(|r| r.kind != Kind::Command));
}

#[tokio::test]
async fn an_edited_file_reads_as_edited() {
    let root = scratch("edited");
    prepare(&root).await.unwrap();
    std::fs::write(skill_file(&root), "---\nname: refract-handoff\n---\nmine\n").unwrap();

    let saved = manifest::load(&root).await.unwrap();

    assert!(list(&root, &saved, &[]).await.iter().any(|r| r.edited));
}

#[tokio::test]
async fn an_entry_with_an_unsafe_name_is_left_out() {
    let root = scratch("unsafe");
    prepare(&root).await.unwrap();
    let mut saved = manifest::load(&root).await.unwrap();
    let mut bad = saved
        .items
        .iter()
        .find(|i| i.kind == Kind::Skill)
        .unwrap()
        .clone();
    bad.name = "../outside".to_string();
    saved.items.push(bad);

    let rows = list(&root, &saved, &[]).await;

    assert!(rows.iter().all(|r| !r.name.contains("..")));
}

#[test]
fn a_skill_command_from_another_folder_with_the_same_name_is_a_clash() {
    let base = Path::new("data").join("preinstalled");
    let ours = base.join("skills").join("refract-handoff").join("SKILL.md");
    let theirs = Path::new("home")
        .join(".omp")
        .join("skills")
        .join("refract-handoff")
        .join("SKILL.md");
    let command = |name: &str, source: &str, path: &Path| json!({ "name": name, "source": source, "path": path.to_string_lossy() });

    assert!(has_clash(
        "refract-handoff",
        &base,
        &[command("skill:refract-handoff", "skill", &theirs)]
    ));
    assert!(has_clash(
        "refract-handoff",
        &base,
        &[command("refract-handoff", "skill", &theirs)]
    ));
    assert!(!has_clash(
        "refract-handoff",
        &base,
        &[command("skill:refract-handoff", "skill", &ours)]
    ));
    assert!(!has_clash(
        "refract-handoff",
        &base,
        &[command("skill:other", "skill", &theirs)]
    ));
    assert!(!has_clash(
        "refract-handoff",
        &base,
        &[command("refract-handoff", "file", &theirs)]
    ));
    assert!(!has_clash(
        "refract-handoff",
        &base,
        &[json!({ "name": "skill:refract-handoff", "source": "skill" })]
    ));
}

#[test]
fn the_folder_check_ignores_drive_case_separators_and_the_extended_prefix() {
    let base = Path::new("C:\\Data\\preinstalled");
    let command =
        |path: &str| json!({ "name": "skill:refract-handoff", "source": "skill", "path": path });

    for ours in [
        "c:\\data\\preinstalled\\skills\\refract-handoff\\SKILL.md",
        "C:/Data/preinstalled/skills/refract-handoff/SKILL.md",
        "\\\\?\\C:\\Data\\preinstalled\\skills\\refract-handoff\\SKILL.md",
    ] {
        assert!(
            !has_clash("refract-handoff", base, &[command(ours)]),
            "{ours}"
        );
    }
    // A sibling whose name merely starts with ours is another folder.
    assert!(has_clash(
        "refract-handoff",
        base,
        &[command("C:\\Data\\preinstalled-other\\SKILL.md")]
    ));
}

#[tokio::test]
async fn a_same_name_user_skill_is_reported_on_the_row() {
    let root = scratch("clash");
    prepare(&root).await.unwrap();
    let saved = manifest::load(&root).await.unwrap();
    let raw = [
        json!({ "name": "skill:refract-handoff", "source": "skill", "path": "elsewhere/SKILL.md" }),
    ];

    let rows = list(&root, &saved, &raw).await;

    assert!(rows
        .iter()
        .find(|r| r.name == "refract-handoff")
        .unwrap()
        .clash
        .is_some());
}

#[tokio::test]
async fn disable_then_enable_leaves_the_file_bytes_and_hash_unchanged() {
    let root = scratch("toggle");
    prepare(&root).await.unwrap();
    let before = std::fs::read(skill_file(&root)).unwrap();
    let hash = manifest::load(&root)
        .await
        .unwrap()
        .items
        .iter()
        .find(|i| i.kind == Kind::Skill)
        .unwrap()
        .bundled_hash
        .clone();

    for enabled in [false, true] {
        manifest::update(&root, |m| {
            set_enabled(m, Kind::Skill, "refract-handoff", enabled).unwrap();
            Ok::<_, manifest::ManifestError>(())
        })
        .await
        .unwrap();
        let saved = manifest::load(&root).await.unwrap();
        let item = saved.items.iter().find(|i| i.kind == Kind::Skill).unwrap();
        assert_eq!(item.enabled, enabled);
        assert_eq!(item.bundled_hash, hash);
        assert_eq!(std::fs::read(skill_file(&root)).unwrap(), before);
    }
}

#[tokio::test]
async fn the_overlay_follows_the_flag() {
    let root = scratch("overlay-flag");
    prepare(&root).await.unwrap();

    let config = root.join("agent-absent").join("config.yml");
    let on = crate::omp::preinstalled_overlay::write(&root, &config, &[])
        .await
        .unwrap();
    let on_text = std::fs::read_to_string(&on).unwrap();
    let off =
        crate::omp::preinstalled_overlay::write(&root, &config, &["refract-handoff".to_string()])
            .await
            .unwrap();
    let off_text = std::fs::read_to_string(&off).unwrap();

    assert!(on_text.contains("ignoredSkills: []"), "{on_text}");
    assert!(off_text.contains("\"refract-handoff\""), "{off_text}");
}

#[tokio::test]
async fn install_overlay_and_toggle_leave_a_fake_agent_dir_untouched() {
    let root = scratch("agent-root");
    let agent = scratch("agent-dir");
    std::fs::write(
        agent.join("config.yml"),
        "skills:\n  customDirectories:\n    - /mine\n",
    )
    .unwrap();
    std::fs::create_dir_all(agent.join("skills")).unwrap();
    std::fs::write(agent.join("skills").join("note.md"), "mine").unwrap();
    let before = snapshot(&agent);

    prepare(&root).await.unwrap();
    crate::omp::preinstalled_overlay::write(&root, &agent.join("config.yml"), &[])
        .await
        .unwrap();
    manifest::update(&root, |m| {
        set_enabled(m, Kind::Skill, "refract-handoff", false).unwrap();
        Ok::<_, manifest::ManifestError>(())
    })
    .await
    .unwrap();

    assert_eq!(snapshot(&agent), before);
}

#[test]
fn only_skills_and_hooks_can_be_toggled_here() {
    let mut saved = Manifest::default();
    assert_eq!(parse_kind("skill"), Ok(Kind::Skill));
    assert_eq!(parse_kind("hook"), Ok(Kind::Hook));
    assert!(parse_kind("command").is_err());
    assert!(set_enabled(&mut saved, Kind::Command, "readme", false).is_err());
    assert!(set_enabled(&mut saved, Kind::Skill, "absent", false).is_err());
}

// Unit tests for `preinstalled::install`.

use super::*;
use std::collections::BTreeMap;

const SKILL_V1: BundledItem = BundledItem {
    kind: Kind::Skill,
    name: "probe-skill",
    content: "---\nname: probe-skill\ndescription: v1\n---\n",
};
const SKILL_V2: BundledItem = BundledItem {
    kind: Kind::Skill,
    name: "probe-skill",
    content: "---\nname: probe-skill\ndescription: v2\n---\n",
};
const HOOK: BundledItem = BundledItem {
    kind: Kind::Hook,
    name: "probe-hook",
    content: "export default () => {};\n",
};

fn scratch(label: &str) -> PathBuf {
    crate::test_scratch::path(format!("refract-install-{label}"))
}

fn skill_file(root: &Path) -> PathBuf {
    file_path(root, Kind::Skill, "probe-skill").unwrap()
}

async fn saved_hash(root: &Path, kind: Kind, name: &str) -> String {
    manifest::load(root)
        .await
        .unwrap()
        .items
        .into_iter()
        .find(|i| i.kind == kind && i.name == name)
        .expect("the manifest lists the item")
        .bundled_hash
}

/// Every file under `dir` with its bytes, to prove nothing changed.
fn snapshot(dir: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    fn walk(dir: &Path, out: &mut BTreeMap<PathBuf, Vec<u8>>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, out);
            } else {
                out.insert(path.clone(), std::fs::read(&path).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(dir, &mut out);
    out
}

#[tokio::test]
async fn a_first_install_writes_each_file_and_records_its_hash() {
    let root = scratch("first");

    let report = ensure_installed(&root, &[SKILL_V1, HOOK]).await;

    assert_eq!(report.written, vec!["probe-skill", "probe-hook"]);
    assert!(report.failed.is_empty());
    assert_eq!(
        std::fs::read_to_string(skill_file(&root)).unwrap(),
        SKILL_V1.content
    );
    let hook = root
        .join("preinstalled")
        .join("hooks")
        .join("probe-hook.js");
    assert_eq!(std::fs::read_to_string(hook).unwrap(), HOOK.content);
    assert_eq!(
        saved_hash(&root, Kind::Skill, "probe-skill").await,
        file_hash(SKILL_V1.content.as_bytes())
    );
}

#[tokio::test]
async fn a_second_install_writes_nothing() {
    let root = scratch("twice");
    ensure_installed(&root, &[SKILL_V1]).await;
    let before = std::fs::metadata(skill_file(&root))
        .unwrap()
        .modified()
        .unwrap();

    let report = ensure_installed(&root, &[SKILL_V1]).await;

    assert_eq!(report, InstallReport::default());
    let after = std::fs::metadata(skill_file(&root))
        .unwrap()
        .modified()
        .unwrap();
    assert_eq!(before, after);
}

#[tokio::test]
async fn an_unedited_file_is_replaced_when_the_bundle_changes() {
    let root = scratch("upgrade");
    ensure_installed(&root, &[SKILL_V1]).await;

    let report = ensure_installed(&root, &[SKILL_V2]).await;

    assert_eq!(report.written, vec!["probe-skill"]);
    assert_eq!(
        std::fs::read_to_string(skill_file(&root)).unwrap(),
        SKILL_V2.content
    );
    assert_eq!(
        saved_hash(&root, Kind::Skill, "probe-skill").await,
        file_hash(SKILL_V2.content.as_bytes())
    );
}

#[tokio::test]
async fn an_edited_file_survives_a_changed_bundle_and_still_reads_as_edited() {
    let root = scratch("edited");
    ensure_installed(&root, &[SKILL_V1]).await;
    std::fs::write(skill_file(&root), "my own skill\n").unwrap();

    let report = ensure_installed(&root, &[SKILL_V2]).await;

    assert!(report.written.is_empty());
    let on_disk = std::fs::read(skill_file(&root)).unwrap();
    assert_eq!(on_disk, b"my own skill\n");
    let recorded = saved_hash(&root, Kind::Skill, "probe-skill").await;
    assert_eq!(recorded, file_hash(SKILL_V2.content.as_bytes()));
    assert_ne!(file_hash(&on_disk), recorded, "the file is still Edited");

    let again = ensure_installed(&root, &[SKILL_V2]).await;
    assert!(again.written.is_empty());
    assert_eq!(std::fs::read(skill_file(&root)).unwrap(), b"my own skill\n");
}

#[tokio::test]
async fn a_deleted_file_is_written_again() {
    let root = scratch("deleted");
    ensure_installed(&root, &[SKILL_V1]).await;
    std::fs::remove_file(skill_file(&root)).unwrap();

    let report = ensure_installed(&root, &[SKILL_V1]).await;

    assert_eq!(report.written, vec!["probe-skill"]);
    assert_eq!(
        std::fs::read_to_string(skill_file(&root)).unwrap(),
        SKILL_V1.content
    );
}

#[tokio::test]
async fn a_file_on_disk_with_no_manifest_is_adopted_when_it_matches_the_bundle() {
    let root = scratch("adopt-same");
    std::fs::create_dir_all(skill_file(&root).parent().unwrap()).unwrap();
    std::fs::write(skill_file(&root), SKILL_V1.content).unwrap();

    let report = ensure_installed(&root, &[SKILL_V1]).await;

    assert_eq!(report, InstallReport::default());
    assert_eq!(
        saved_hash(&root, Kind::Skill, "probe-skill").await,
        file_hash(SKILL_V1.content.as_bytes())
    );
}

#[tokio::test]
async fn a_file_on_disk_with_no_manifest_counts_as_edited_when_it_differs() {
    let root = scratch("adopt-different");
    std::fs::create_dir_all(skill_file(&root).parent().unwrap()).unwrap();
    std::fs::write(skill_file(&root), "my own skill\n").unwrap();

    let report = ensure_installed(&root, &[SKILL_V1]).await;

    assert_eq!(report, InstallReport::default());
    let on_disk = std::fs::read(skill_file(&root)).unwrap();
    assert_eq!(on_disk, b"my own skill\n");
    let recorded = saved_hash(&root, Kind::Skill, "probe-skill").await;
    assert_eq!(recorded, file_hash(SKILL_V1.content.as_bytes()));
    assert_ne!(file_hash(&on_disk), recorded, "the file reads as Edited");
}

#[tokio::test]
async fn an_upgraded_bundle_description_reaches_the_manifest() {
    let root = scratch("description");
    ensure_installed(&root, &[SKILL_V1]).await;

    ensure_installed(&root, &[SKILL_V2]).await;

    let saved = manifest::load(&root).await.unwrap();
    let row = saved
        .items
        .iter()
        .find(|i| i.name == "probe-skill")
        .unwrap();
    assert_eq!(row.description, "v2");
}

#[tokio::test]
async fn installing_never_changes_a_fake_agent_dir() {
    let root = scratch("agent-root");
    let agent = scratch("agent-dir");
    std::fs::create_dir_all(agent.join("skills").join("mine")).unwrap();
    std::fs::write(agent.join("config.yml"), "skills:\n  ignoredSkills: []\n").unwrap();
    std::fs::write(agent.join("skills").join("mine").join("SKILL.md"), "mine").unwrap();
    let before = snapshot(&agent);

    ensure_installed(&root, &[SKILL_V1, HOOK]).await;
    ensure_installed(&root, &[SKILL_V2, HOOK]).await;

    assert_eq!(snapshot(&agent), before);
}

#[tokio::test]
async fn a_name_that_could_leave_the_folder_is_refused_and_nothing_is_written() {
    let root = scratch("unsafe");
    let evil = BundledItem {
        kind: Kind::Skill,
        name: "../escape",
        content: "x",
    };

    let report = ensure_installed(&root, &[evil]).await;

    assert_eq!(report.failed.len(), 1);
    assert!(report.written.is_empty());
    assert!(!root.join("escape").exists());
    assert_eq!(relative_path(Kind::Skill, "a/b"), None);
    assert_eq!(relative_path(Kind::Hook, ""), None);
    assert_eq!(relative_path(Kind::Command, "readme"), None);
}

#[tokio::test]
async fn an_unreadable_manifest_installs_nothing() {
    let root = scratch("bad-manifest");
    let file = root.join("preinstalled").join("manifest.json");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, b"{ not json").unwrap();

    let report = ensure_installed(&root, &[SKILL_V1]).await;

    assert_eq!(report.failed.len(), 1);
    assert!(!skill_file(&root).exists());
    assert_eq!(std::fs::read(&file).unwrap(), b"{ not json");
}

#[tokio::test]
async fn reset_restores_an_edited_file_and_clears_edited_but_keeps_the_flag() {
    let root = scratch("reset");
    ensure_installed(&root, &[SKILL_V1, HOOK]).await;
    std::fs::write(skill_file(&root), "my own skill\n").unwrap();
    manifest::update(&root, |m| {
        m.items
            .iter_mut()
            .find(|i| i.name == "probe-skill")
            .unwrap()
            .enabled = false;
        Ok::<_, ManifestError>(())
    })
    .await
    .unwrap();

    reset(&root, &[SKILL_V1, HOOK], Kind::Skill, "probe-skill")
        .await
        .unwrap();

    let on_disk = std::fs::read(skill_file(&root)).unwrap();
    assert_eq!(on_disk, SKILL_V1.content.as_bytes());
    let recorded = saved_hash(&root, Kind::Skill, "probe-skill").await;
    assert_eq!(
        file_hash(&on_disk),
        recorded,
        "the row no longer reads as Edited"
    );
    let saved = manifest::load(&root).await.unwrap();
    assert!(
        !saved
            .items
            .iter()
            .find(|i| i.name == "probe-skill")
            .unwrap()
            .enabled
    );
}

#[tokio::test]
async fn reset_rewrites_a_deleted_hook_and_refuses_what_is_not_bundled() {
    let root = scratch("reset-refuse");
    ensure_installed(&root, &[HOOK]).await;
    let hook_path = file_path(&root, Kind::Hook, "probe-hook").unwrap();
    std::fs::remove_file(&hook_path).unwrap();

    reset(&root, &[HOOK], Kind::Hook, "probe-hook")
        .await
        .unwrap();
    let refused = [
        reset(&root, &[HOOK], Kind::Hook, "other").await,
        reset(&root, &[HOOK], Kind::Command, "probe-hook").await,
        reset(&root, &[HOOK], Kind::Skill, "../escape").await,
    ];

    assert_eq!(std::fs::read_to_string(&hook_path).unwrap(), HOOK.content);
    assert!(refused
        .iter()
        .all(|r| matches!(r, Err(ResetError::NotBundled(_)))));
}

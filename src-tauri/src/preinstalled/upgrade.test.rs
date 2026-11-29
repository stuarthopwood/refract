// A simulated version bump over one data folder: an edited default of each kind (command, skill,
// hook) must survive, in the order `prepare` runs install then reconcile (#2049, FR-316).

use super::bundled::BundledItem;
use super::commands::{effective, save_command};
use super::install::{ensure_installed, file_path};
use super::manifest::{self, content_hash, file_hash, Item, Kind, Origin};
use std::collections::HashSet;
use std::path::Path;

const SKILL_V1: BundledItem = BundledItem {
    kind: Kind::Skill,
    name: "bump-skill",
    content: "---\nname: bump-skill\ndescription: v1\n---\n",
};
const SKILL_V2: BundledItem = BundledItem {
    kind: Kind::Skill,
    name: "bump-skill",
    content: "---\nname: bump-skill\ndescription: v2\n---\n",
};
const HOOK_V1: BundledItem = BundledItem {
    kind: Kind::Hook,
    name: "bump-hook",
    content: "export default () => {};\n",
};
const HOOK_V2: BundledItem = BundledItem {
    kind: Kind::Hook,
    name: "bump-hook",
    content: "export default () => { /* v2 */ };\n",
};

fn command(prompt: &str) -> Item {
    Item {
        kind: Kind::Command,
        name: "bump-cmd".to_string(),
        path: None,
        bundled_hash: content_hash("Bundled", prompt),
        enabled: true,
        origin: Origin::Default,
        description: "Bundled".to_string(),
        prompt: Some(prompt.to_string()),
    }
}

/// What `prepare` does for one bundle: install the files, then reconcile the manifest.
async fn launch(root: &Path, files: &[BundledItem], prompt: &str) {
    let report = ensure_installed(root, files).await;
    assert!(report.failed.is_empty(), "{:?}", report.failed);
    let mut bundle = vec![command(prompt)];
    bundle.extend(files.iter().map(BundledItem::to_item));
    manifest::reconcile_in(root, &bundle).await.unwrap();
}

#[tokio::test]
async fn an_edited_default_of_each_kind_survives_a_version_bump() {
    let root = crate::test_scratch::path("refract-upgrade-each-kind");
    launch(&root, &[SKILL_V1, HOOK_V1], "Prompt v1").await;
    manifest::update(&root, |m| {
        let none = HashSet::new();
        save_command(m, "bump-cmd", "Bundled", "My own prompt", &none).unwrap();
        Ok::<_, manifest::ManifestError>(())
    })
    .await
    .unwrap();
    std::fs::write(
        file_path(&root, Kind::Skill, "bump-skill").unwrap(),
        "my skill",
    )
    .unwrap();
    std::fs::write(
        file_path(&root, Kind::Hook, "bump-hook").unwrap(),
        "my hook",
    )
    .unwrap();

    launch(&root, &[SKILL_V2, HOOK_V2], "Prompt v2").await;

    let saved = manifest::load(&root).await.unwrap();
    let list = effective(&saved, &HashSet::new());
    let cmd = list.iter().find(|c| c.name == "bump-cmd").unwrap();
    assert_eq!(cmd.prompt, "My own prompt");
    assert!(cmd.edited, "the command still reads as Edited");
    for (item, name, edit) in [
        (&SKILL_V2, "bump-skill", "my skill"),
        (&HOOK_V2, "bump-hook", "my hook"),
    ] {
        let on_disk = std::fs::read(file_path(&root, item.kind, name).unwrap()).unwrap();
        assert_eq!(on_disk, edit.as_bytes(), "{name} kept the developer's text");
        let row = saved
            .items
            .iter()
            .find(|i| i.kind == item.kind && i.name == name)
            .unwrap();
        assert_eq!(row.bundled_hash, file_hash(item.content.as_bytes()));
        assert_ne!(
            file_hash(&on_disk),
            row.bundled_hash,
            "{name} reads as Edited"
        );
    }
}

#[tokio::test]
async fn an_unedited_default_of_each_kind_takes_the_new_bundle() {
    let root = crate::test_scratch::path("refract-upgrade-unedited");
    launch(&root, &[SKILL_V1, HOOK_V1], "Prompt v1").await;

    launch(&root, &[SKILL_V2, HOOK_V2], "Prompt v2").await;

    let saved = manifest::load(&root).await.unwrap();
    let list = effective(&saved, &HashSet::new());
    let cmd = list.iter().find(|c| c.name == "bump-cmd").unwrap();
    assert_eq!(cmd.prompt, "Prompt v2");
    assert!(!cmd.edited);
    for (item, name) in [(&SKILL_V2, "bump-skill"), (&HOOK_V2, "bump-hook")] {
        let on_disk = std::fs::read(file_path(&root, item.kind, name).unwrap()).unwrap();
        assert_eq!(
            on_disk,
            item.content.as_bytes(),
            "{name} took the new bundle"
        );
        let row = saved
            .items
            .iter()
            .find(|i| i.kind == item.kind && i.name == name)
            .unwrap();
        assert_eq!(
            row.bundled_hash,
            file_hash(&on_disk),
            "{name} reads as unedited"
        );
    }
}

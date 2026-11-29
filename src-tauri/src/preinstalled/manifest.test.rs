// Unit tests for `preinstalled::manifest`.

use super::*;

fn scratch(label: &str) -> PathBuf {
    crate::test_scratch::path(format!(
        "refract-preinstalled-{label}-{}",
        uuid::Uuid::new_v4()
    ))
}

fn command(name: &str, description: &str, prompt: &str, origin: Origin) -> Item {
    let bundled_hash = match origin {
        Origin::Default => content_hash(description, prompt),
        Origin::User => String::new(),
    };
    Item {
        kind: Kind::Command,
        name: name.to_string(),
        path: None,
        bundled_hash,
        enabled: true,
        origin,
        description: description.to_string(),
        prompt: Some(prompt.to_string()),
    }
}

fn manifest_of(items: Vec<Item>) -> Manifest {
    Manifest {
        version: VERSION,
        items,
    }
}

#[tokio::test]
async fn a_saved_manifest_loads_back_unchanged() {
    let dir = scratch("round-trip");
    let manifest = manifest_of(vec![
        command("readme", "Read the handoff", "Read it.", Origin::Default),
        command("mine", "Mine", "Do mine.", Origin::User),
    ]);

    save(&dir, &manifest).await.unwrap();

    assert_eq!(load(&dir).await.unwrap(), manifest);
}

#[tokio::test]
async fn a_missing_file_reads_as_an_empty_manifest() {
    let dir = scratch("missing");

    assert_eq!(load(&dir).await.unwrap(), Manifest::default());
    assert!(!file_in(&dir).exists(), "reading must not create the file");
}

#[tokio::test]
async fn a_corrupt_file_is_refused_and_left_byte_identical() {
    let dir = scratch("corrupt");
    let file = file_in(&dir);
    tokio::fs::create_dir_all(file.parent().unwrap())
        .await
        .unwrap();
    tokio::fs::write(&file, b"{ not json").await.unwrap();

    assert!(matches!(load(&dir).await, Err(ManifestError::Corrupt(_))));
    let refused = save(&dir, &Manifest::default()).await;
    assert!(matches!(refused, Err(ManifestError::Corrupt(_))));
    let touched = update(&dir, |m| {
        m.items.push(command("a", "A", "a", Origin::User));
        Ok::<_, ManifestError>(())
    })
    .await;
    assert!(matches!(touched, Err(ManifestError::Corrupt(_))));

    assert_eq!(tokio::fs::read(&file).await.unwrap(), b"{ not json");
    let siblings = std::fs::read_dir(file.parent().unwrap()).unwrap().count();
    assert_eq!(
        siblings, 1,
        "no quarantine copy or temp file is left behind"
    );
}

#[tokio::test]
async fn a_newer_version_file_is_refused_and_left_byte_identical() {
    let dir = scratch("newer");
    let file = file_in(&dir);
    tokio::fs::create_dir_all(file.parent().unwrap())
        .await
        .unwrap();
    let body = br#"{"version": 99, "items": [{"surprise": true}]}"#;
    tokio::fs::write(&file, body).await.unwrap();

    assert_eq!(load(&dir).await, Err(ManifestError::NewerVersion(99)));
    assert_eq!(
        save(&dir, &Manifest::default()).await,
        Err(ManifestError::NewerVersion(99))
    );

    assert_eq!(tokio::fs::read(&file).await.unwrap(), body);
}

#[tokio::test]
async fn two_concurrent_updates_both_survive() {
    let dir = scratch("concurrent");
    let add = |name: &'static str| {
        let dir = dir.clone();
        async move {
            update(&dir, |m| {
                m.items.push(command(name, name, name, Origin::User));
                Ok::<_, ManifestError>(())
            })
            .await
        }
    };

    let (a, b) = tokio::join!(add("one"), add("two"));
    a.unwrap();
    b.unwrap();

    let names: Vec<String> = load(&dir)
        .await
        .unwrap()
        .items
        .into_iter()
        .map(|i| i.name)
        .collect();
    assert_eq!(names.len(), 2);
    assert!(names.contains(&"one".to_string()) && names.contains(&"two".to_string()));
}

#[tokio::test]
async fn an_update_that_fails_writes_nothing() {
    let dir = scratch("failed-update");

    let refusal = ManifestError::Write("refused".to_string());
    let result: Result<(), ManifestError> = update(&dir, |m| {
        m.items.push(command("a", "A", "a", Origin::User));
        Err(ManifestError::Write("refused".to_string()))
    })
    .await;

    assert_eq!(result, Err(refusal));
    assert!(!file_in(&dir).exists());
}

#[test]
fn reconcile_replaces_an_unedited_default_with_the_new_bundle() {
    let mut manifest = manifest_of(vec![command(
        "readme",
        "Old",
        "Old prompt",
        Origin::Default,
    )]);
    let bundled = [command("readme", "New", "New prompt", Origin::Default)];

    assert!(reconcile(&mut manifest, &bundled));

    assert_eq!(manifest.items, bundled.to_vec());
}

#[test]
fn reconcile_keeps_an_edited_default_and_records_the_new_bundled_hash() {
    let mut edited = command("readme", "Old", "Old prompt", Origin::Default);
    edited.prompt = Some("My own prompt".to_string());
    let mut manifest = manifest_of(vec![edited]);
    let bundled = [command("readme", "New", "New prompt", Origin::Default)];

    assert!(reconcile(&mut manifest, &bundled));

    let kept = &manifest.items[0];
    assert_eq!(kept.prompt.as_deref(), Some("My own prompt"));
    assert_eq!(kept.description, "Old");
    assert_eq!(kept.bundled_hash, bundled[0].bundled_hash);
}

#[test]
fn reconcile_adds_a_missing_default_and_never_removes_a_user_item() {
    let mut manifest = manifest_of(vec![command("mine", "Mine", "Mine.", Origin::User)]);
    let bundled = [command("readme", "Read", "Read it.", Origin::Default)];

    assert!(reconcile(&mut manifest, &bundled));

    let names: Vec<&str> = manifest.items.iter().map(|i| i.name.as_str()).collect();
    assert_eq!(names, ["mine", "readme"]);
}

#[test]
fn reconcile_leaves_a_user_item_that_shares_a_default_name_alone() {
    let mine = command("readme", "Mine", "Mine.", Origin::User);
    let mut manifest = manifest_of(vec![mine.clone()]);

    let changed = reconcile(
        &mut manifest,
        &[command("readme", "Read", "Read it.", Origin::Default)],
    );

    assert!(!changed);
    assert_eq!(manifest.items, vec![mine]);
}

#[test]
fn reconcile_reports_no_change_when_already_in_step() {
    let bundled = [command("readme", "Read", "Read it.", Origin::Default)];
    let mut manifest = manifest_of(bundled.to_vec());

    assert!(!reconcile(&mut manifest, &bundled));
}

#[tokio::test]
async fn reconcile_in_persists_the_default_once() {
    let dir = scratch("reconcile-in");
    let bundled = [command("readme", "Read", "Read it.", Origin::Default)];

    let first = reconcile_in(&dir, &bundled).await.unwrap();
    let second = reconcile_in(&dir, &bundled).await.unwrap();

    assert_eq!(first, second);
    assert_eq!(load(&dir).await.unwrap().items, bundled.to_vec());
}

#[test]
fn the_content_hash_separates_description_from_prompt() {
    assert_ne!(content_hash("ab", "c"), content_hash("a", "bc"));
    assert_eq!(content_hash("a", "b"), content_hash("a", "b"));
}

#[test]
fn reconcile_keeps_a_disabled_default_disabled_through_an_upgrade() {
    let mut old = command("readme", "Old", "Old prompt", Origin::Default);
    old.enabled = false;
    let mut manifest = manifest_of(vec![old]);
    let bundled = [command("readme", "New", "New prompt", Origin::Default)];

    assert!(reconcile(&mut manifest, &bundled));

    let upgraded = &manifest.items[0];
    assert!(!upgraded.enabled);
    assert_eq!(upgraded.prompt.as_deref(), Some("New prompt"));
    assert_eq!(upgraded.description, "New");
}

#[test]
fn reconcile_drops_a_default_the_bundle_no_longer_ships_and_keeps_a_user_item() {
    let mut manifest = manifest_of(vec![
        command("gone", "Gone", "Gone.", Origin::Default),
        command("gone", "Mine", "Mine.", Origin::User),
        command("readme", "Read", "Read it.", Origin::Default),
    ]);
    let bundled = [command("readme", "Read", "Read it.", Origin::Default)];

    assert!(reconcile(&mut manifest, &bundled));

    let kept: Vec<(&str, Origin)> = manifest
        .items
        .iter()
        .map(|i| (i.name.as_str(), i.origin))
        .collect();
    assert_eq!(kept, [("gone", Origin::User), ("readme", Origin::Default)]);
}

#[tokio::test]
async fn a_save_writes_this_builds_version_whatever_the_manifest_said() {
    let dir = scratch("version");
    let mut manifest = manifest_of(vec![]);
    manifest.version = 0;

    save(&dir, &manifest).await.unwrap();

    let written: Value =
        serde_json::from_slice(&tokio::fs::read(file_in(&dir)).await.unwrap()).unwrap();
    assert_eq!(written["version"], VERSION);
}

#[tokio::test]
async fn a_file_over_one_mebibyte_is_refused_unread_and_left_in_place() {
    let dir = scratch("oversize");
    let file = file_in(&dir);
    tokio::fs::create_dir_all(file.parent().unwrap())
        .await
        .unwrap();
    let body = format!(
        r#"{{"version":1,"items":[]}}{}"#,
        " ".repeat(MAX_FILE_BYTES as usize)
    );
    tokio::fs::write(&file, &body).await.unwrap();

    assert!(matches!(load(&dir).await, Err(ManifestError::Corrupt(_))));
    assert!(matches!(
        save(&dir, &Manifest::default()).await,
        Err(ManifestError::Corrupt(_))
    ));
    assert_eq!(tokio::fs::read(&file).await.unwrap(), body.as_bytes());
}

#[tokio::test]
async fn a_file_of_exactly_one_mebibyte_still_loads() {
    let dir = scratch("at-cap");
    let file = file_in(&dir);
    tokio::fs::create_dir_all(file.parent().unwrap())
        .await
        .unwrap();
    let head = r#"{"version":1,"items":[]}"#;
    let body = format!("{head}{}", " ".repeat(MAX_FILE_BYTES as usize - head.len()));
    tokio::fs::write(&file, &body).await.unwrap();

    assert_eq!(load(&dir).await.unwrap(), Manifest::default());
}

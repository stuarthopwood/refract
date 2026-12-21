use super::*;

async fn scratch_dir() -> std::path::PathBuf {
    let dir = crate::test_scratch::path(format!("refract-placements-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir)
        .await
        .expect("create scratch dir");
    dir
}

fn object(value: Value) -> Map<String, Value> {
    value.as_object().expect("an object").clone()
}

#[test]
fn an_older_file_without_the_keys_reads_row_and_footer_off_and_every_size_medium() {
    let placements = parse(&Map::new());
    assert!(!placements.row && !placements.footer);
    assert_eq!(placements.corner_size, CharacterSize::Medium);
    assert_eq!(placements.row_size, CharacterSize::Medium);
    assert_eq!(placements.footer_size, CharacterSize::Medium);
}

#[test]
fn a_non_boolean_switch_reads_off() {
    for bad in [json!("true"), json!(1), json!(null), json!([]), json!({})] {
        let parsed = parse(&object(json!({ ROW_KEY: bad, FOOTER_KEY: bad })));
        assert!(!parsed.row && !parsed.footer, "{bad}");
    }
}

#[test]
fn an_unknown_or_mistyped_size_reads_medium() {
    for bad in [
        json!("huge"),
        json!("Small"),
        json!(""),
        json!(128),
        json!(null),
        json!(["small"]),
    ] {
        let parsed = parse(&object(json!({
            CORNER_SIZE_KEY: bad,
            ROW_SIZE_KEY: bad,
            FOOTER_SIZE_KEY: bad,
        })));
        assert_eq!(parsed.corner_size, CharacterSize::Medium, "{bad}");
        assert_eq!(parsed.row_size, CharacterSize::Medium, "{bad}");
        assert_eq!(parsed.footer_size, CharacterSize::Medium, "{bad}");
    }
}

#[test]
fn each_valid_size_is_read_for_its_own_placement() {
    let parsed = parse(&object(json!({
        CORNER_SIZE_KEY: "large",
        ROW_SIZE_KEY: "small",
        FOOTER_SIZE_KEY: "medium",
    })));
    assert_eq!(parsed.corner_size, CharacterSize::Large);
    assert_eq!(parsed.row_size, CharacterSize::Small);
    assert_eq!(parsed.footer_size, CharacterSize::Medium);
}

#[test]
fn from_wire_accepts_only_the_three_placements_and_four_sizes() {
    assert_eq!(Placement::from_wire("corner"), Some(Placement::Corner));
    assert_eq!(Placement::from_wire("row"), Some(Placement::Row));
    assert_eq!(Placement::from_wire("footer"), Some(Placement::Footer));
    for bad in ["Row", "composer", "", "header"] {
        assert_eq!(Placement::from_wire(bad), None, "{bad}");
    }
    assert_eq!(
        CharacterSize::from_wire("small"),
        Some(CharacterSize::Small)
    );
    assert_eq!(
        CharacterSize::from_wire("large"),
        Some(CharacterSize::Large)
    );
    assert_eq!(
        CharacterSize::from_wire("xlarge"),
        Some(CharacterSize::Xlarge)
    );
    for bad in ["Large", "xl", "XLarge", "", "128"] {
        assert_eq!(CharacterSize::from_wire(bad), None, "{bad}");
    }
}

#[tokio::test]
async fn a_fresh_store_opens_with_the_defaults_and_keeps_the_corner_on() {
    let store = SettingsStore::open(&scratch_dir().await).await.unwrap();
    let settings = store.get();
    assert_eq!(
        settings.character_placements,
        CharacterPlacements::default()
    );
    assert!(settings.personal_agent_character);
    let wire = serde_json::to_value(&settings).unwrap();
    assert_eq!(wire[ROW_KEY], json!(false));
    assert_eq!(wire[FOOTER_KEY], json!(false));
    assert_eq!(wire[ROW_SIZE_KEY], json!("medium"));
}

#[tokio::test]
async fn each_switch_round_trips_and_touches_only_itself() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_personal_agent_character_placement(Placement::Row, true)
        .await
        .unwrap();

    let reopened = SettingsStore::open(&dir).await.unwrap();
    let settings = reopened.get();
    assert!(settings.character_placements.row);
    assert!(!settings.character_placements.footer);
    assert!(settings.personal_agent_character);
    assert_eq!(reopened.serialize_for_disk()[ROW_KEY], json!(true));
    assert_eq!(reopened.serialize_for_disk()[FOOTER_KEY], json!(false));
    let wire = serde_json::to_value(&settings).unwrap();
    assert_eq!(wire[ROW_KEY], json!(true));
    for key in [
        ROW_KEY,
        FOOTER_KEY,
        CORNER_SIZE_KEY,
        ROW_SIZE_KEY,
        FOOTER_SIZE_KEY,
    ] {
        assert!(!settings.extra.contains_key(key), "{key} leaked into extra");
    }

    let mut store = reopened;
    store
        .set_personal_agent_character_placement(Placement::Footer, true)
        .await
        .unwrap();
    store
        .set_personal_agent_character_placement(Placement::Row, false)
        .await
        .unwrap();
    let settings = SettingsStore::open(&dir).await.unwrap().get();
    assert!(!settings.character_placements.row && settings.character_placements.footer);
}

#[tokio::test]
async fn the_corner_switch_is_the_older_key() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_personal_agent_character_placement(Placement::Corner, false)
        .await
        .unwrap();

    let settings = SettingsStore::open(&dir).await.unwrap().get();
    assert!(!settings.personal_agent_character);
    assert_eq!(
        settings.character_placements,
        CharacterPlacements::default()
    );
}

#[tokio::test]
async fn each_size_round_trips_and_touches_only_its_placement() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_personal_agent_character_size(Placement::Corner, CharacterSize::Large)
        .await
        .unwrap();
    store
        .set_personal_agent_character_size(Placement::Footer, CharacterSize::Small)
        .await
        .unwrap();

    let reopened = SettingsStore::open(&dir).await.unwrap();
    let placements = reopened.get().character_placements;
    assert_eq!(placements.corner_size, CharacterSize::Large);
    assert_eq!(placements.row_size, CharacterSize::Medium);
    assert_eq!(placements.footer_size, CharacterSize::Small);
    assert!(!placements.row && !placements.footer);
    let disk = reopened.serialize_for_disk();
    assert_eq!(disk[CORNER_SIZE_KEY], json!("large"));
    assert_eq!(disk[ROW_SIZE_KEY], json!("medium"));
    assert_eq!(disk[FOOTER_SIZE_KEY], json!("small"));
}

#[tokio::test]
async fn a_stored_invalid_size_reads_medium_without_rewriting_the_file() {
    let dir = scratch_dir().await;
    let file = dir.join("settings.json");
    let stored = json!({ ROW_SIZE_KEY: "gigantic", ROW_KEY: true }).to_string();
    tokio::fs::write(&file, &stored).await.unwrap();

    let store = SettingsStore::open(&dir).await.unwrap();

    let placements = store.get().character_placements;
    assert_eq!(placements.row_size, CharacterSize::Medium);
    assert!(placements.row);
    assert_eq!(tokio::fs::read_to_string(&file).await.unwrap(), stored);
}

#[test]
fn the_corner_reads_xlarge_and_row_and_footer_read_it_as_large() {
    let parsed = parse(&object(json!({
        CORNER_SIZE_KEY: "xlarge",
        ROW_SIZE_KEY: "xlarge",
        FOOTER_SIZE_KEY: "xlarge",
    })));
    assert_eq!(parsed.corner_size, CharacterSize::Xlarge);
    assert_eq!(parsed.row_size, CharacterSize::Large);
    assert_eq!(parsed.footer_size, CharacterSize::Large);
}

#[tokio::test]
async fn a_stored_xlarge_on_a_list_placement_reads_large_without_rewriting_the_file() {
    let dir = scratch_dir().await;
    let file = dir.join("settings.json");
    let stored = json!({ ROW_SIZE_KEY: "xlarge", CORNER_SIZE_KEY: "xlarge" }).to_string();
    tokio::fs::write(&file, &stored).await.unwrap();

    let store = SettingsStore::open(&dir).await.unwrap();

    let placements = store.get().character_placements;
    assert_eq!(placements.row_size, CharacterSize::Large);
    assert_eq!(placements.corner_size, CharacterSize::Xlarge);
    assert_eq!(tokio::fs::read_to_string(&file).await.unwrap(), stored);
}

#[tokio::test]
async fn an_xlarge_corner_size_round_trips() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_personal_agent_character_size(Placement::Corner, CharacterSize::Xlarge)
        .await
        .unwrap();

    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(
        reopened.get().character_placements.corner_size,
        CharacterSize::Xlarge
    );
    assert_eq!(
        reopened.serialize_for_disk()[CORNER_SIZE_KEY],
        json!("xlarge")
    );
}

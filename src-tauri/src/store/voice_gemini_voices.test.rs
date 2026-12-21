use super::*;
use crate::store::settings::log_capture;
use crate::store::settings::voice::VoiceGeminiSettings;
use serde_json::json;

fn object(value: Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap()
}

async fn scratch_dir() -> std::path::PathBuf {
    let dir = crate::test_scratch::path(format!(
        "refract-voice-gemini-voices-{}",
        uuid::Uuid::new_v4()
    ));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    dir
}

async fn disk(dir: &std::path::Path) -> Value {
    serde_json::from_slice(&tokio::fs::read(dir.join("settings.json")).await.unwrap()).unwrap()
}

fn voice(id: &str, status: CustomVoiceStatus) -> CustomVoice {
    CustomVoice {
        id: id.to_owned(),
        display_name: format!("Name of {id}"),
        status,
    }
}

/// The live-sample voice ID is kept out of every file, so it is built from two halves.
fn sample_id() -> String {
    ["voice_1tonhl8", "ik79n"].concat()
}

#[tokio::test]
async fn a_fresh_store_has_no_custom_voices_one_orus_voice_and_never_the_sample_id() {
    let dir = scratch_dir().await;
    let store = SettingsStore::open(&dir).await.unwrap();
    let gemini = &store.get().voice.gemini;
    assert!(gemini.custom_voices.is_empty());
    assert_eq!(gemini.live_voice, "Orus");
    assert_eq!(gemini.live_fallback_voice, "Orus");
    let wire = serde_json::to_value(store.get()).unwrap();
    assert_eq!(wire[CUSTOM_VOICES_KEY], json!([]));
    assert!(wire.get(REPLIES_VOICE_KEY).is_none());
    assert!(!wire.to_string().contains(&sample_id()));
}

#[test]
fn no_shipped_gemini_fixture_holds_the_sample_voice_id() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/voice/gemini/fixtures");
    let needle = sample_id();
    let mut scanned = 0;
    for entry in std::fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if !path.is_file() {
            continue;
        }
        let text = String::from_utf8_lossy(&std::fs::read(&path).unwrap()).into_owned();
        assert!(
            !text.contains(&needle),
            "{} holds the sample id",
            path.display()
        );
        scanned += 1;
    }
    assert!(scanned > 0, "the fixture folder was empty or moved");
}

#[tokio::test]
async fn an_added_voice_survives_a_reopen_with_its_wire_shape() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .add_custom_voice(voice("voice_abc", CustomVoiceStatus::NotChecked))
        .await
        .unwrap();

    assert_eq!(
        disk(&dir).await[CUSTOM_VOICES_KEY],
        json!([{ "id": "voice_abc", "displayName": "Name of voice_abc", "status": "notChecked" }])
    );
    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(
        reopened.get().voice.gemini.custom_voices,
        vec![voice("voice_abc", CustomVoiceStatus::NotChecked)]
    );
}

#[tokio::test]
async fn adding_the_same_id_twice_is_refused_and_stores_nothing_more() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .add_custom_voice(voice("voice_abc", CustomVoiceStatus::Checked))
        .await
        .unwrap();
    let err = store
        .add_custom_voice(voice("voice_abc", CustomVoiceStatus::NotChecked))
        .await
        .unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput);
    assert_eq!(
        store.get().voice.gemini.custom_voices,
        vec![voice("voice_abc", CustomVoiceStatus::Checked)]
    );
}

#[tokio::test]
async fn the_twenty_first_voice_is_refused() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    for n in 0..MAX_CUSTOM_VOICES {
        store
            .add_custom_voice(voice(&format!("voice_{n}"), CustomVoiceStatus::Checked))
            .await
            .unwrap();
    }
    let err = store
        .add_custom_voice(voice("voice_extra", CustomVoiceStatus::Checked))
        .await
        .unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput);
    assert_eq!(store.get().voice.gemini.custom_voices.len(), 20);
}

#[tokio::test]
async fn removing_the_selected_voice_returns_it_to_orus_but_other_removals_keep_it() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    for id in ["voice_a", "voice_b"] {
        store
            .add_custom_voice(voice(id, CustomVoiceStatus::Checked))
            .await
            .unwrap();
    }
    store.set_voice_live_voice("voice_a".into()).await.unwrap();
    store
        .set_voice_live_fallback_voice("Kore".into())
        .await
        .unwrap();

    store.remove_custom_voice("voice_b").await.unwrap();
    assert_eq!(store.get().voice.gemini.live_voice, "voice_a");

    store.remove_custom_voice("voice_a").await.unwrap();
    assert_eq!(store.get().voice.gemini.live_voice, "Orus");
    assert_eq!(store.get().voice.gemini.live_fallback_voice, "Kore");
    assert_eq!(disk(&dir).await[VOICE_KEY], json!("Orus"));
    // Removing again is not an error.
    store.remove_custom_voice("voice_a").await.unwrap();
}

#[tokio::test]
async fn statuses_update_only_the_named_voices() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    for id in ["voice_a", "voice_b", "voice_c"] {
        store
            .add_custom_voice(voice(id, CustomVoiceStatus::NotChecked))
            .await
            .unwrap();
    }
    store
        .set_custom_voice_statuses(&[
            ("voice_a".into(), CustomVoiceStatus::Checked),
            ("voice_c".into(), CustomVoiceStatus::Unavailable),
        ])
        .await
        .unwrap();
    let statuses: Vec<_> = store
        .get()
        .voice
        .gemini
        .custom_voices
        .iter()
        .map(|v| v.status)
        .collect();
    assert_eq!(
        statuses,
        [
            CustomVoiceStatus::Checked,
            CustomVoiceStatus::NotChecked,
            CustomVoiceStatus::Unavailable
        ]
    );
}

fn migrated(file: Value) -> Map<String, Value> {
    let mut map = object(file);
    migrate_replies_voice(&mut map);
    map
}

fn voices_of(map: &Map<String, Value>) -> (Value, Value) {
    (map[VOICE_KEY].clone(), map[FALLBACK_KEY].clone())
}

/// A hand-written settings file, as a pre-#3046 build left it.
async fn open_with(file: Value) -> (std::path::PathBuf, SettingsStore) {
    let dir = scratch_dir().await;
    tokio::fs::write(dir.join("settings.json"), file.to_string())
        .await
        .unwrap();
    let store = SettingsStore::open(&dir).await.unwrap();
    (dir, store)
}

fn custom_voices_json(id: &str) -> Value {
    json!([{ "id": id, "displayName": "Mine", "status": "notChecked" }])
}

#[test]
fn the_migration_makes_the_replies_voice_main_and_the_old_live_voice_the_fallback() {
    let cases = [
        (
            json!({ REPLIES_VOICE_KEY: "Puck", VOICE_KEY: "Kore" }),
            "Puck",
            "Kore",
        ),
        (json!({ REPLIES_VOICE_KEY: "Puck" }), "Puck", "Orus"),
        (json!({ VOICE_KEY: "Kore" }), "Kore", "Kore"),
        (json!({}), "Orus", "Orus"),
    ];
    for (file, main, fallback) in cases {
        let map = migrated(file.clone());
        assert_eq!(voices_of(&map), (json!(main), json!(fallback)), "{file}");
        assert!(!map.contains_key(REPLIES_VOICE_KEY), "{file}");
    }
}

#[test]
fn an_old_live_voice_that_is_a_custom_id_or_a_voice_key_never_becomes_the_fallback() {
    let saved = migrated(json!({
        CUSTOM_VOICES_KEY: custom_voices_json("voice_abc"),
        VOICE_KEY: "voice_abc",
    }));
    assert_eq!(voices_of(&saved), (json!("voice_abc"), json!("Orus")));

    for bad in ["voice_abc", "voicekey_x"] {
        let map = migrated(json!({ REPLIES_VOICE_KEY: "Puck", VOICE_KEY: bad }));
        assert_eq!(voices_of(&map), (json!("Puck"), json!("Orus")), "{bad}");
    }
    let only = migrated(json!({ VOICE_KEY: "voicekey_x" }));
    assert_eq!(voices_of(&only), (json!("Orus"), json!("Orus")));
}

#[test]
fn running_the_migration_twice_changes_nothing_and_drops_a_stray_replies_key() {
    let once = migrated(json!({ REPLIES_VOICE_KEY: "Puck", VOICE_KEY: "Kore" }));
    let mut twice = once.clone();
    migrate_replies_voice(&mut twice);
    assert_eq!(once, twice);

    let stray = migrated(json!({
        REPLIES_VOICE_KEY: "Zephyr",
        VOICE_KEY: "Kore",
        FALLBACK_KEY: "Puck",
    }));
    assert_eq!(voices_of(&stray), (json!("Kore"), json!("Puck")));
    assert!(!stray.contains_key(REPLIES_VOICE_KEY));
}

#[test]
fn a_replies_voice_that_is_not_usable_is_skipped_and_the_log_holds_the_reason_not_the_value() {
    let cursor = log_capture::cursor();
    let map = migrated(json!({ REPLIES_VOICE_KEY: "voicekey_x", VOICE_KEY: "Kore" }));
    let lines = cursor.lines();
    assert_eq!(voices_of(&map), (json!("Kore"), json!("Kore")));
    let reason = VoiceGeminiSettings::default()
        .check_main_voice("voicekey_x")
        .unwrap_err();
    assert!(lines.iter().any(|line| line.contains(reason)), "{lines:?}");
    assert!(
        lines.iter().all(|line| !line.contains("voicekey_x")),
        "{lines:?}"
    );

    let unsaved = migrated(json!({ REPLIES_VOICE_KEY: "voice_x", VOICE_KEY: "Kore" }));
    assert_eq!(voices_of(&unsaved), (json!("Kore"), json!("Kore")));
    let both = migrated(json!({ REPLIES_VOICE_KEY: "voice_x", VOICE_KEY: "voicekey_y" }));
    assert_eq!(voices_of(&both), (json!("Orus"), json!("Orus")));
}

#[tokio::test]
async fn loading_a_replies_voice_and_a_legacy_live_voice_migrates_them_for_good() {
    let (dir, mut store) = open_with(json!({ REPLIES_VOICE_KEY: "Puck", VOICE_KEY: "Kore" })).await;
    let gemini = &store.get().voice.gemini;
    assert_eq!(gemini.live_voice, "Puck");
    assert_eq!(gemini.live_fallback_voice, "Kore");
    assert!(!store.get().extra.contains_key(REPLIES_VOICE_KEY));
    assert!(serde_json::to_value(store.get())
        .unwrap()
        .get(REPLIES_VOICE_KEY)
        .is_none());

    store.set_voice_persona("x".into()).await.unwrap();
    let on_disk = disk(&dir).await;
    assert!(on_disk.get(REPLIES_VOICE_KEY).is_none());
    assert_eq!(on_disk[VOICE_KEY], json!("Puck"));
    assert_eq!(on_disk[FALLBACK_KEY], json!("Kore"));

    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(reopened.get().voice.gemini.live_voice, "Puck");
    assert_eq!(reopened.get().voice.gemini.live_fallback_voice, "Kore");
    assert!(!reopened.get().extra.contains_key(REPLIES_VOICE_KEY));
}

#[tokio::test]
async fn on_a_cold_start_with_no_voice_list_a_saved_custom_replies_voice_survives_a_restart() {
    let longest = format!("voice_{}", "a".repeat(64));
    let (dir, store) = open_with(json!({
        CUSTOM_VOICES_KEY: custom_voices_json(&longest),
        REPLIES_VOICE_KEY: longest,
        VOICE_KEY: "Kore",
    }))
    .await;
    assert_eq!(store.get().voice.gemini.live_voice, longest);
    assert_eq!(store.get().voice.gemini.live_fallback_voice, "Kore");

    let mut restarted = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(restarted.get().voice.gemini.live_voice, longest);
    assert_eq!(restarted.get().voice.gemini.live_fallback_voice, "Kore");

    restarted.set_voice_persona("x".into()).await.unwrap();
    let after_write = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(after_write.get().voice.gemini.live_voice, longest);
    assert_eq!(after_write.get().voice.gemini.live_fallback_voice, "Kore");
}

#[tokio::test]
async fn a_main_voice_that_is_not_a_valid_custom_id_is_kept_as_stored_on_load() {
    let too_long = format!("voice_{}", "a".repeat(65));
    for stored in [too_long.as_str(), "voicekey_x"] {
        let (_dir, store) = open_with(json!({ FALLBACK_KEY: "Kore", VOICE_KEY: stored })).await;
        assert_eq!(store.get().voice.gemini.live_voice, stored);
    }
}

#[test]
fn reading_drops_unusable_entries() {
    let parsed = parse_custom_voices(&object(json!({
        CUSTOM_VOICES_KEY: [
            { "id": "voice_ok", "displayName": "  Fine  ", "status": "checked" },
            { "id": "voice_ok", "displayName": "Repeat", "status": "checked" },
            { "id": "voicekey_abc", "displayName": "Token", "status": "checked" },
            { "id": "nonsense", "displayName": "Bad id", "status": "checked" },
            { "id": "voice_noname", "displayName": "   ", "status": "checked" },
            { "id": "voice_status", "displayName": "Odd", "status": "maybe" },
            "not an object"
        ]
    })));
    assert_eq!(parsed.len(), 1);
    assert_eq!(parsed[0].display_name, "Fine");
}

#[test]
fn a_display_name_is_trimmed_and_limited_to_forty_characters() {
    assert_eq!(
        validate_display_name("  My voice "),
        Ok("My voice".to_owned())
    );
    assert!(validate_display_name("   ").is_err());
    assert!(validate_display_name("bad\nname").is_err());
    assert!(validate_display_name(&"é".repeat(40)).is_ok());
    assert!(validate_display_name(&"é".repeat(41)).is_err());
}

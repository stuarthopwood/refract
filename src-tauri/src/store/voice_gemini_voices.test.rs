use super::*;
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
async fn a_fresh_store_has_no_custom_voices_no_replies_voice_and_never_the_sample_id() {
    let dir = scratch_dir().await;
    let store = SettingsStore::open(&dir).await.unwrap();
    let gemini = &store.get().voice.gemini;
    assert!(gemini.custom_voices.is_empty());
    assert_eq!(gemini.replies_voice, None);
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
async fn removing_the_selected_voice_returns_replies_to_the_default_but_other_removals_keep_it() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    for id in ["voice_a", "voice_b"] {
        store
            .add_custom_voice(voice(id, CustomVoiceStatus::Checked))
            .await
            .unwrap();
    }
    store
        .set_voice_replies_gemini_voice(Some("voice_a".into()))
        .await
        .unwrap();

    store.remove_custom_voice("voice_b").await.unwrap();
    assert_eq!(
        store.get().voice.gemini.replies_voice.as_deref(),
        Some("voice_a")
    );

    store.remove_custom_voice("voice_a").await.unwrap();
    assert_eq!(store.get().voice.gemini.replies_voice, None);
    assert!(disk(&dir).await.get(REPLIES_VOICE_KEY).is_none());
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

#[tokio::test]
async fn the_replies_voice_must_be_a_prebuilt_name_or_a_stored_custom_id() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .add_custom_voice(voice("voice_mine", CustomVoiceStatus::Checked))
        .await
        .unwrap();

    for good in ["Kore", "voice_mine"] {
        store
            .set_voice_replies_gemini_voice(Some(good.into()))
            .await
            .unwrap();
        assert_eq!(
            store.get().voice.gemini.replies_voice.as_deref(),
            Some(good)
        );
    }
    for bad in ["voice_other", "voicekey_abc", "not a name", ""] {
        let err = store
            .set_voice_replies_gemini_voice(Some(bad.into()))
            .await
            .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput, "{bad}");
    }
    assert_eq!(
        store.get().voice.gemini.replies_voice.as_deref(),
        Some("voice_mine")
    );
    store.set_voice_replies_gemini_voice(None).await.unwrap();
    assert_eq!(store.get().voice.gemini.replies_voice, None);
}

#[test]
fn reading_drops_unusable_entries_and_a_replies_voice_that_points_nowhere() {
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

    let gone = object(json!({ REPLIES_VOICE_KEY: "voice_gone" }));
    assert_eq!(parse_replies_voice(&gone, &parsed), None);
    let kept = object(json!({ REPLIES_VOICE_KEY: "voice_ok" }));
    assert_eq!(
        parse_replies_voice(&kept, &parsed).as_deref(),
        Some("voice_ok")
    );
    assert!(VoiceGeminiSettings::default().custom_voices.is_empty());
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

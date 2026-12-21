use super::*;
use crate::avatar::test_support::{make_state, personal_id, png_512, project_id, write_user_pack};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::json;

#[tokio::test]
async fn get_characters_lists_the_six_bundled_characters_and_the_default() {
    let state = make_state().await;
    let view = avatar_get_characters(state, vec![])
        .await
        .expect("characters");
    assert_eq!(view["defaultCharacterId"], "bot-1");
    let ids: Vec<_> = view["characters"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        ["bot-1", "bot-2", "bot-3", "bot-4", "girl-1", "holo-1"]
    );
    assert_eq!(view["characters"][0]["source"], "bundled");
    assert_eq!(view["characters"][4]["shortName"], "Juno");
    assert!(view["characters"][0].get("frames").is_none());
    assert_eq!(view["rejected"], json!([]));
}

#[tokio::test]
async fn get_manifest_follows_the_selected_character_and_defaults_to_bolt() {
    let state = make_state().await;
    let view = avatar_get_manifest(state.clone(), vec![])
        .await
        .expect("manifest");
    assert_eq!(view["id"], "bot-1");
    assert_eq!(view["canvasResolution"], 512);
    assert_eq!(view["emotionToFrame"]["sleepy"], "idle");

    state
        .settings
        .lock()
        .await
        .set_personal_agent_character_id("holo-1")
        .await
        .unwrap();
    let view = avatar_get_manifest(state, vec![]).await.expect("manifest");
    assert_eq!(view["id"], "holo-1");
    assert_eq!(view["shortName"], "Halo");
}

#[tokio::test]
async fn get_state_is_null_before_a_signal_and_the_last_snapshot_after() {
    let state = make_state().await;
    let id = personal_id(&state).await;
    let before = avatar_get_state(state.clone(), vec![json!(id)])
        .await
        .unwrap();
    assert!(before.is_null());

    avatar_user_active(state.clone(), vec![json!(id), json!(true)])
        .await
        .unwrap();
    let after = avatar_get_state(state.clone(), vec![json!(id)])
        .await
        .unwrap();
    assert_eq!(after["agentId"], json!(id));
    assert_eq!(after["restEmotion"], "listening");
    assert_eq!(after["frameKey"], "idle");
}

#[tokio::test]
async fn get_state_rejects_an_empty_id_and_is_null_for_a_project_or_unknown_id() {
    let state = make_state().await;
    let personal = personal_id(&state).await;
    let project = project_id(&state, &personal).await;
    for args in [vec![], vec![json!("")], vec![json!(3)]] {
        let err = avatar_get_state(state.clone(), args).await.unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
    for id in [json!(project), json!("nope")] {
        let found = avatar_get_state(state.clone(), vec![id]).await.unwrap();
        assert!(found.is_null());
    }
}

#[tokio::test]
async fn user_active_false_returns_the_character_to_the_session_rest() {
    let state = make_state().await;
    let id = personal_id(&state).await;
    for active in [true, false] {
        avatar_user_active(state.clone(), vec![json!(id), json!(active)])
            .await
            .unwrap();
    }
    let after = avatar_get_state(state, vec![json!(id)]).await.unwrap();
    assert_eq!(after["restEmotion"], "idle");
    assert_eq!(after["seq"], 2);
}

#[tokio::test]
async fn user_active_validates_arguments_and_refuses_a_project_session() {
    let state = make_state().await;
    let personal = personal_id(&state).await;
    let project = project_id(&state, &personal).await;

    for args in [
        vec![],
        vec![json!("")],
        vec![json!(personal)],
        vec![json!(personal), json!("true")],
    ] {
        let err = avatar_user_active(state.clone(), args).await.unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
    for id in [json!(project), json!("unknown")] {
        let err = avatar_user_active(state.clone(), vec![id, json!(true)])
            .await
            .unwrap_err();
        assert_eq!(err.code, "not-personal-agent");
    }
    assert!(state.session_manager.avatar().state(&project).is_none());
}

fn rewrite_manifest(dir: &std::path::Path, edit: impl FnOnce(&mut serde_json::Value)) {
    let file = dir.join("manifest.json");
    let mut doc: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    edit(&mut doc);
    std::fs::write(&file, doc.to_string()).unwrap();
}

#[tokio::test]
async fn get_characters_lists_user_packs_after_the_bundled_ones_and_rejects_bad_ones() {
    // Bundled first, then packs by folder name; a bad pack is a row.
    let state = make_state().await;
    write_user_pack(&state.data_dir, "zeta-pack");
    write_user_pack(&state.data_dir, "alpha-pack");
    let broken = state.data_dir.join("characters").join("broken");
    std::fs::create_dir_all(&broken).unwrap();
    std::fs::write(broken.join("manifest.json"), "{ not json").unwrap();

    let view = avatar_get_characters(state, vec![]).await.unwrap();

    let rows: Vec<_> = view["characters"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| (c["id"].as_str().unwrap(), c["source"].as_str().unwrap()))
        .collect();
    assert_eq!(rows.len(), 8);
    assert_eq!(rows[5], ("holo-1", "bundled"));
    assert_eq!(rows[6], ("alpha-pack", "user"));
    assert_eq!(rows[7], ("zeta-pack", "user"));
    assert_eq!(view["characters"][6]["name"], "Pack alpha-pack");
    assert_eq!(view["characters"][6]["shortName"], "Pk alpha-pack");
    let rejected = view["rejected"].as_array().unwrap();
    assert_eq!(rejected.len(), 1);
    assert_eq!(rejected[0]["folder"], "broken");
    assert_eq!(rejected[0]["file"], "manifest.json");
    assert!(!rejected[0]["reason"].as_str().unwrap().is_empty());
}

#[tokio::test]
async fn get_manifest_returns_a_stored_valid_pack_with_source_user() {
    let state = make_state().await;
    write_user_pack(&state.data_dir, "my-pack");
    state
        .settings
        .lock()
        .await
        .set_personal_agent_character_id("my-pack")
        .await
        .unwrap();

    let view = avatar_get_manifest(state, vec![]).await.unwrap();

    assert_eq!(view["id"], "my-pack");
    assert_eq!(view["source"], "user");
    assert_eq!(view["shortName"], "Pk my-pack");
    assert_eq!(view["frames"]["idle"], "idle.png");
}

#[tokio::test]
async fn get_manifest_marks_a_bundled_character_as_bundled() {
    let view = avatar_get_manifest(make_state().await, vec![])
        .await
        .unwrap();
    assert_eq!(view["source"], "bundled");
}

#[tokio::test]
async fn get_manifest_falls_back_for_a_vanished_or_invalid_pack_and_keeps_the_stored_id() {
    // Resolved at read time; the store is never rewritten.
    let state = make_state().await;
    let dir = write_user_pack(&state.data_dir, "fading-pack");
    state
        .settings
        .lock()
        .await
        .set_personal_agent_character_id("fading-pack")
        .await
        .unwrap();

    rewrite_manifest(&dir, |doc| doc["canvasResolution"] = json!(256));
    let invalid = avatar_get_manifest(state.clone(), vec![]).await.unwrap();
    assert_eq!(invalid["id"], "bot-1");
    assert_eq!(invalid["source"], "bundled");

    std::fs::remove_dir_all(&dir).unwrap();
    let vanished = avatar_get_manifest(state.clone(), vec![]).await.unwrap();
    assert_eq!(vanished["id"], "bot-1");

    let settings = state.settings.lock().await;
    assert_eq!(settings.personal_agent_character_id(), "fading-pack");
    let on_disk = std::fs::read_to_string(state.data_dir.join("settings.json")).unwrap();
    assert!(on_disk.contains("fading-pack"));
}

#[tokio::test]
async fn get_frame_returns_a_png_data_url_for_a_valid_pack() {
    let state = make_state().await;
    write_user_pack(&state.data_dir, "my-pack");

    let frame = avatar_get_frame(state, vec![json!("my-pack"), json!("working")])
        .await
        .unwrap();

    let url = frame["dataUrl"].as_str().unwrap();
    let encoded = url
        .strip_prefix("data:image/png;base64,")
        .expect("a PNG data URL");
    // The frame is the pack's own file, byte for byte.
    assert_eq!(BASE64.decode(encoded).unwrap(), png_512());
}

#[tokio::test]
async fn get_frame_refuses_bad_arguments_a_bundled_id_and_a_frame_key_outside_the_six() {
    let state = make_state().await;
    write_user_pack(&state.data_dir, "my-pack");
    for args in [
        vec![],
        vec![json!("my-pack")],
        vec![json!(1), json!("idle")],
        vec![json!("my-pack"), json!(1)],
        vec![json!("my-pack"), json!("sparkle")],
        vec![json!("my-pack"), json!("sleepy")],
        vec![json!("My Pack"), json!("idle")],
        vec![json!("../escape"), json!("idle")],
        vec![json!("-leading-dash"), json!("idle")],
        vec![json!("a".repeat(41)), json!("idle")],
        vec![json!(""), json!("idle")],
        vec![json!("bot-1"), json!("idle")],
    ] {
        let err = avatar_get_frame(state.clone(), args.clone())
            .await
            .unwrap_err();
        assert_eq!(err.code, "invalid-argument", "{args:?}");
    }
}

#[tokio::test]
async fn get_frame_maps_an_unknown_pack_to_character_not_found() {
    let state = make_state().await;
    let err = avatar_get_frame(state, vec![json!("no-such-pack"), json!("idle")])
        .await
        .unwrap_err();
    assert_eq!(err.code, "character-not-found");
}

#[tokio::test]
async fn get_frame_maps_a_pack_that_no_longer_validates_to_character_invalid_with_the_reason() {
    let state = make_state().await;
    let dir = write_user_pack(&state.data_dir, "my-pack");
    std::fs::write(dir.join("idle.png"), b"not a png").unwrap();

    let err = avatar_get_frame(state, vec![json!("my-pack"), json!("idle")])
        .await
        .unwrap_err();

    assert_eq!(err.code, "character-invalid");
    assert!(!err.message.is_empty());
}

#[tokio::test]
async fn ensure_characters_dir_creates_the_folder_and_is_idempotent() {
    let state = make_state().await;
    let expected = state.data_dir.join("characters");
    assert!(!expected.exists());
    assert_eq!(
        ensure_characters_dir(&state.data_dir).await.unwrap(),
        expected
    );
    assert!(expected.is_dir());
    assert_eq!(
        ensure_characters_dir(&state.data_dir).await.unwrap(),
        expected
    );
}

#[tokio::test]
async fn show_characters_folder_reports_a_fixed_message_when_the_folder_cannot_be_created() {
    // A file where the folder belongs makes creation fail before anything is opened.
    let state = make_state().await;
    std::fs::write(state.data_dir.join("characters"), b"in the way").unwrap();
    let err = avatar_show_characters_folder(state, vec![])
        .await
        .unwrap_err();
    assert_eq!(err.code, "unsupported");
    assert_eq!(err.message, "could not open the characters folder");
}

#[tokio::test]
async fn show_characters_folder_creates_the_folder_and_opens_that_path() {
    let state = make_state().await;
    let expected = state.data_dir.join("characters");
    let opened = std::sync::Mutex::new(None);
    show_characters_folder(&state.data_dir, |dir| {
        *opened.lock().unwrap() = Some(dir);
        Ok(())
    })
    .await
    .unwrap();
    assert!(expected.is_dir());
    assert_eq!(opened.into_inner().unwrap(), Some(expected));
}

#[tokio::test]
async fn show_characters_folder_hides_the_os_detail_when_the_opener_fails() {
    let state = make_state().await;
    let err = show_characters_folder(&state.data_dir, |_| {
        Err("C:\\secret\\path denied".to_string())
    })
    .await
    .unwrap_err();
    assert_eq!(err.code, "unsupported");
    assert_eq!(err.message, "could not open the characters folder");
}

#[cfg(windows)]
#[tokio::test]
async fn show_characters_folder_refuses_a_linked_characters_folder() {
    let state = make_state().await;
    let elsewhere = crate::test_scratch::path("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    crate::test_scratch::make_junction(&state.data_dir.join("characters"), &elsewhere);
    let opened = std::sync::atomic::AtomicBool::new(false);
    let err = show_characters_folder(&state.data_dir, |_| {
        opened.store(true, std::sync::atomic::Ordering::SeqCst);
        Ok(())
    })
    .await
    .unwrap_err();
    assert_eq!(err.code, "unsupported");
    assert!(!opened.load(std::sync::atomic::Ordering::SeqCst));
}

#[tokio::test]
async fn a_character_is_selectable_when_bundled_or_a_pack_that_scans_valid_now() {
    let state = make_state().await;
    let dir = write_user_pack(&state.data_dir, "my-pack");
    for id in ["bot-1", "my-pack"] {
        assert!(
            is_selectable_character(&state.data_dir, id).await.unwrap(),
            "{id}"
        );
    }
    for id in ["nope-pack", "My Pack", "", "../my-pack"] {
        assert!(
            !is_selectable_character(&state.data_dir, id).await.unwrap(),
            "{id}"
        );
    }
    rewrite_manifest(&dir, |doc| doc["accentHex"] = json!("red"));
    assert!(!is_selectable_character(&state.data_dir, "my-pack")
        .await
        .unwrap());
}

#[test]
fn import_kind_is_exactly_folder_or_zip() {
    assert_eq!(
        import_kind_arg(&[json!("folder")]).unwrap(),
        ImportKind::Folder
    );
    assert_eq!(import_kind_arg(&[json!("zip")]).unwrap(), ImportKind::Zip);
    for bad in [json!("Zip"), json!(""), json!("tar"), json!(3), Value::Null] {
        let err = import_kind_arg(&[bad.clone()]).unwrap_err();
        assert_eq!(err.code, "invalid-argument", "{bad}");
    }
    assert_eq!(import_kind_arg(&[]).unwrap_err().code, "invalid-argument");
}

#[test]
fn every_import_refusal_maps_to_its_ruled_code_carrying_the_payload() {
    let cases = [
        (ImportError::Invalid("p".into()), "character-import-invalid"),
        (
            ImportError::ExistsBuiltin("p".into()),
            "character-import-exists-builtin",
        ),
        (
            ImportError::ExistsInstalled("p".into()),
            "character-import-exists-installed",
        ),
        (
            ImportError::ExistsRejected("p".into()),
            "character-import-exists-rejected",
        ),
        (ImportError::Limit("p".into()), "character-import-limit"),
        (
            ImportError::FolderFull("p".into()),
            "character-import-folder-full",
        ),
        (
            ImportError::TooLarge("p".into()),
            "character-import-too-large",
        ),
        (
            ImportError::Unsupported("p".into()),
            "character-import-unsupported",
        ),
        (
            ImportError::NotAPack("p".into()),
            "character-import-not-a-pack",
        ),
        (
            ImportError::Unreadable("p".into()),
            "character-import-unreadable",
        ),
    ];
    for (err, code) in cases {
        let mapped = import_error(err);
        assert_eq!(mapped.code, code);
        assert_eq!(mapped.message, "p");
    }
}

#[test]
fn an_imported_pack_serialises_like_a_get_characters_entry() {
    let pack = ImportedPack {
        id: "my-pack".into(),
        name: "My Pack".into(),
        short_name: "Mine".into(),
    };
    assert_eq!(
        imported_summary(&pack),
        json!({ "id": "my-pack", "name": "My Pack", "shortName": "Mine", "source": "user" })
    );
}

#[tokio::test]
async fn import_pack_refuses_a_bad_kind_before_opening_any_dialog() {
    let state = make_state().await;
    let err = avatar_import_pack(state, vec![json!("rar")])
        .await
        .unwrap_err();
    assert_eq!(err.code, "invalid-argument");
}

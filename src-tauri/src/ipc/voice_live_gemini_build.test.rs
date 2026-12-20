use super::*;

#[tokio::test]
async fn a_live_port_refusal_fails_the_build_and_frees_the_slot() {
    let (state, id) = ready_state().await;
    put_model(&state.data_dir);
    state
        .settings
        .lock()
        .await
        .set_voice_input_enabled(true)
        .await
        .expect("enable voice");
    let registry = LiveRegistry::default();
    let build_state = &state;

    // The recording starts after the start checks passed, so only the port itself can refuse.
    let outcome = start_conversation(
        &state,
        &registry,
        &args(&id, false),
        move |session_id| async move {
            super::super::super::voice::start_recording(
                build_state.clone(),
                vec![json!({ "sessionId": "personal" })],
            )
            .await
            .expect("recording");
            build_deps(build_state, session_id).await
        },
    )
    .await;

    assert_eq!(outcome.unwrap_err().code, "recording-active");
    assert!(!registry.any_active());
    registry
        .reserve(&id)
        .expect("the failed build must leave the slot free");
}

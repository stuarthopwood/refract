use super::*;
use crate::voice::gemini::live::sidecar_audio::{LiveRoute, SidecarAudio};
use crate::voice::sidecar::SidecarEvent;

fn live_holds(h: &Harness) -> usize {
    h.manager.inner().lock().live_holds
}

#[tokio::test(start_paused = true)]
async fn dropping_the_live_port_releases_the_hold_and_rearms_idle_shutdown() {
    let h = harness();
    let port = h.manager.live_port().unwrap();
    assert_eq!(live_holds(&h), 1);
    advance(IDLE_SHUTDOWN * 2).await;
    assert!(
        h.commands("shutdown").is_empty(),
        "a held sidecar is never idled out"
    );

    drop(port);
    // The idle timer's sleep starts when its task first runs, so let it run before the clock moves.
    settle().await;
    let released = Instant::now();
    assert_eq!(live_holds(&h), 0);
    advance(IDLE_SHUTDOWN).await;

    let shutdowns = h.commands("shutdown");
    assert_eq!(shutdowns.len(), 1);
    assert_eq!(shutdowns[0].1 - released, IDLE_SHUTDOWN);
}

#[tokio::test(start_paused = true)]
async fn a_released_live_hold_lets_dictation_start_and_a_refused_port_takes_no_hold() {
    let h = harness();
    let failed_live = h.manager.live_port().unwrap();
    drop(failed_live);

    h.start("a").await.unwrap();
    assert_eq!(live_holds(&h), 0);
    assert!(matches!(
        h.manager.live_port().err(),
        Some(VoiceError::RecordingActive(_))
    ));
    assert_eq!(live_holds(&h), 0);
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_exit_under_a_live_hold_still_releases_it_when_the_port_drops() {
    let h = harness();
    let port = h.manager.live_port().unwrap();
    settle().await;

    h.spawner
        .crashes
        .lock()
        .unwrap()
        .remove(0)
        .send(())
        .unwrap();
    settle().await;
    drop(port);

    assert_eq!(live_holds(&h), 0);
    h.start("a").await.unwrap();
    assert_eq!(h.spawns(), 2);
    assert_eq!(h.manager.recording().unwrap().session_id, "a");
}

#[tokio::test(start_paused = true)]
async fn a_live_audio_connect_that_fails_releases_the_hold_and_rearms_idle_shutdown() {
    let h = harness();
    let port = h.manager.live_port().unwrap();
    assert_eq!(live_holds(&h), 1);

    let route = Arc::new(LiveRoute::default());
    let (result, ()) = tokio::join!(SidecarAudio::connect(port, route.clone()), async {
        tokio::time::sleep(Duration::from_millis(1)).await;
        route.deliver(&SidecarEvent::Exited);
    });
    settle().await;
    let released = Instant::now();

    assert!(result.is_err());
    assert_eq!(
        live_holds(&h),
        0,
        "a failed connect must not keep the sidecar held"
    );
    advance(IDLE_SHUTDOWN).await;
    let shutdowns = h.commands("shutdown");
    assert_eq!(shutdowns.len(), 1);
    assert_eq!(shutdowns[0].1 - released, IDLE_SHUTDOWN);
}

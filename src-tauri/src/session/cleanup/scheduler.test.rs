use super::*;

use std::sync::atomic::AtomicUsize;
use std::sync::Arc;

fn counting_schedule(
    quit_after: Arc<AtomicBool>,
) -> (Arc<AtomicUsize>, tokio::task::JoinHandle<()>) {
    let ticks = Arc::new(AtomicUsize::new(0));
    let seen = ticks.clone();
    let quit = quit_after.clone();
    let handle = tokio::spawn(run_schedule(
        FIRST_RUN_DELAY,
        PERIOD,
        move || quit.load(Ordering::SeqCst),
        move || {
            let seen = seen.clone();
            async move {
                seen.fetch_add(1, Ordering::SeqCst);
            }
        },
    ));
    (ticks, handle)
}

async fn advance(by: Duration) {
    // The task must have registered its sleep before the clock moves, or the deadline shifts.
    tokio::task::yield_now().await;
    tokio::time::advance(by).await;
    // The scheduled task needs a few polls to wake from its sleep and run the tick.
    for _ in 0..10 {
        tokio::task::yield_now().await;
    }
}

#[tokio::test(start_paused = true)]
async fn should_wait_a_minute_for_the_first_run_then_run_every_six_hours() {
    let (ticks, handle) = counting_schedule(Arc::new(AtomicBool::new(false)));

    advance(FIRST_RUN_DELAY - Duration::from_secs(1)).await;
    assert_eq!(ticks.load(Ordering::SeqCst), 0);

    advance(Duration::from_secs(2)).await;
    assert_eq!(ticks.load(Ordering::SeqCst), 1);

    advance(PERIOD - Duration::from_secs(1)).await;
    assert_eq!(ticks.load(Ordering::SeqCst), 1);

    advance(Duration::from_secs(2)).await;
    assert_eq!(ticks.load(Ordering::SeqCst), 2);
    handle.abort();
}

#[tokio::test(start_paused = true)]
async fn should_stop_without_running_once_the_app_is_quitting() {
    let (ticks, handle) = counting_schedule(Arc::new(AtomicBool::new(true)));

    advance(FIRST_RUN_DELAY + Duration::from_secs(1)).await;

    assert_eq!(ticks.load(Ordering::SeqCst), 0);
    assert!(handle.is_finished());
}

#[test]
fn should_give_the_single_flight_to_one_caller_and_free_it_on_drop() {
    let _serial = TEST_SERIAL.blocking_lock();
    let first = try_begin();
    assert!(first.is_some());
    assert!(is_running());
    assert!(try_begin().is_none());

    drop(first);
    let again = try_begin();
    assert!(again.is_some());
}

#[tokio::test]
async fn should_not_start_a_scheduled_run_while_a_delete_is_in_flight() {
    let claim = crate::ipc::sessions_lifecycle::delete_in_flight::claim("scheduler-test-delete")
        .expect("claim is free");

    assert!(activity_blocks_run());
    assert!(tick_gate().is_none());

    drop(claim);
}

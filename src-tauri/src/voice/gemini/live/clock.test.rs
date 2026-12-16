use super::*;

fn secs(n: u64) -> Duration {
    Duration::from_secs(n)
}

async fn settle() {
    for _ in 0..5 {
        tokio::task::yield_now().await;
    }
}

#[tokio::test]
async fn fake_clock_only_moves_when_advanced() {
    let clock = FakeClock::new();
    assert_eq!(clock.now(), Duration::ZERO);
    clock.advance(secs(7));
    assert_eq!(clock.now(), secs(7));
}

#[tokio::test]
async fn fake_sleep_wakes_only_at_its_deadline() {
    let clock = FakeClock::new();
    let sleeper = clock.clone();
    let task = tokio::spawn(async move { sleeper.sleep(secs(5)).await });

    settle().await;
    clock.advance(secs(4));
    settle().await;
    assert!(!task.is_finished(), "woke one second early");

    clock.advance(secs(1));
    task.await.unwrap();
    assert_eq!(clock.sleepers(), 0);
}

#[tokio::test]
async fn fake_clock_wakes_each_sleeper_at_its_own_deadline() {
    let clock = FakeClock::new();
    let short = clock.clone();
    let long = clock.clone();
    let first = tokio::spawn(async move { short.sleep(secs(1)).await });
    let second = tokio::spawn(async move { long.sleep(secs(10)).await });
    settle().await;

    clock.advance(secs(1));
    first.await.unwrap();
    settle().await;
    assert!(!second.is_finished());
    assert_eq!(clock.sleepers(), 1);

    clock.advance(secs(9));
    second.await.unwrap();
}

#[tokio::test]
async fn fake_zero_sleep_resolves_without_advancing() {
    FakeClock::new().sleep(Duration::ZERO).await;
}

#[tokio::test(start_paused = true)]
async fn system_clock_sleeps_and_reports_elapsed_time() {
    let clock = SystemClock::new();
    clock.sleep(secs(5)).await;
    assert!(clock.now() >= secs(5));
}

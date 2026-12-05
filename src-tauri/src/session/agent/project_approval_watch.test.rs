use super::*;

#[tokio::test]
async fn a_poll_that_panics_stops_the_process() {
    let poll = tokio::spawn(async {
        if true {
            panic!("poll failed");
        }
        Polled::Done
    });

    assert_eq!(verdict(poll.await), Some(CHANGED));
}

#[tokio::test]
async fn a_poll_that_is_cancelled_stops_the_process() {
    let poll = tokio::spawn(async {
        std::future::pending::<()>().await;
        Polled::Done
    });
    poll.abort();

    assert_eq!(verdict(poll.await), Some(CHANGED));
}

#[tokio::test]
async fn a_poll_that_found_drift_stops_the_process_with_its_notice() {
    let poll = tokio::spawn(async { Polled::Drift("drifted") });

    assert_eq!(verdict(poll.await), Some("drifted"));
}

#[tokio::test]
async fn a_poll_that_finished_because_the_process_left_stops_nothing() {
    let poll = tokio::spawn(async { Polled::Done });

    assert_eq!(verdict(poll.await), None);
}

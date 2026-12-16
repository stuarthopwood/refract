use std::collections::VecDeque;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use super::*;

/// Opens the scripted sockets in order; a `None` entry is an attempt that cannot connect.
fn scripted(
    attempts: Arc<AtomicUsize>,
    script: Vec<Option<FakeTransport>>,
) -> TransportFactory {
    let queue = Arc::new(Mutex::new(VecDeque::from(script)));
    Arc::new(move || {
        attempts.fetch_add(1, Ordering::SeqCst);
        let next = queue.lock().unwrap().pop_front().flatten();
        Box::pin(async move {
            match next {
                Some(socket) => Ok(Box::new(socket) as Box<dyn LiveTransport>),
                None => Err(LiveFailure::Gemini(GeminiError::Offline)),
            }
        })
    })
}

async fn advance(rig: &Rig, by: Duration) {
    rig.clock.advance(by);
    settle().await;
}

#[tokio::test]
async fn a_1006_drop_retries_after_250ms_then_1s_then_3s_and_replays_the_gap_audio() {
    let first = FakeTransport::new();
    let second = FakeTransport::new();
    push(&second, json!({ "setupComplete": {} }));
    let attempts = Arc::new(AtomicUsize::new(0));
    let factory = scripted(
        attempts.clone(),
        vec![Some(first.clone()), None, None, Some(second.clone())],
    );
    let rig = rig_with(vec![first, second], Some(factory), false);
    rig.audio.hold_capture_open();
    ready(&rig).await;
    push(
        &rig.sockets[0],
        json!({ "sessionResumptionUpdate": { "newHandle": "h-1", "resumable": true } }),
    );
    settle().await;

    rig.sockets[0].push_close(1006, "abnormal closure");
    settle().await;
    rig.audio.push_capture(vec![9; 1280]);
    settle().await;
    assert_eq!(attempts.load(Ordering::SeqCst), 1);

    advance(&rig, Duration::from_millis(249)).await;
    assert_eq!(attempts.load(Ordering::SeqCst), 1);
    advance(&rig, Duration::from_millis(1)).await;
    assert_eq!(attempts.load(Ordering::SeqCst), 2);

    advance(&rig, Duration::from_millis(999)).await;
    assert_eq!(attempts.load(Ordering::SeqCst), 2);
    advance(&rig, Duration::from_millis(1)).await;
    assert_eq!(attempts.load(Ordering::SeqCst), 3);

    advance(&rig, Duration::from_millis(2999)).await;
    assert_eq!(attempts.load(Ordering::SeqCst), 3);
    advance(&rig, Duration::from_millis(1)).await;
    assert_eq!(attempts.load(Ordering::SeqCst), 4);

    let reopened = frames(&rig.sockets[1]);
    assert!(reopened[0]["setup"].is_object() && reopened[0].to_string().contains("h-1"));
    let replayed = audio_frames(&rig.sockets[1]);
    assert_eq!(replayed.len(), 1);
    let data = replayed[0]["realtimeInput"]["audio"]["data"]
        .as_str()
        .unwrap();
    assert_eq!(BASE64.decode(data).unwrap(), vec![9u8; 1280]);
    assert!(rig.sockets[0].closed_by_client());
    assert!(rig.handle.is_active());
    assert_eq!(ended_count(&rig), 0);
    assert!(rig.events.error().is_none());
}

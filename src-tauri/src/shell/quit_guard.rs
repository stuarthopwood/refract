// Quit guard: closing the window or restarting for an update asks first when the renderer holds
// unsaved Markdown edits (#878 FR-041), or when a Session removal is still running.
// The removal prompt is a native dialog because the renderer may already be closing.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewWindow, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

use crate::events::{self, WINDOW_CLOSE_REQUESTED};
use crate::ipc::sessions_lifecycle::delete_in_flight;
use crate::ipc::{invalid_argument, AppState, Dispatcher, HandlerFuture};

/// How long the renderer has to say it saw the question (`prompting`, `allow` or `cancel`). It bounds
/// a hung or not-yet-loaded renderer only: once it answers `prompting`, the user takes as long as they like.
const ACK_TIMEOUT: Duration = Duration::from_secs(5);

/// Set once the user chose "Quit anyway" on a window close; the close it triggers consumes it, so
/// it never outlives that one close.
static QUIT_CONFIRMED: AtomicBool = AtomicBool::new(false);

/// True while a quit is being decided, so a second close click or "Update now" does not stack another.
static PROMPTING: AtomicBool = AtomicBool::new(false);

static CLOSE_ASK: CloseAsk = CloseAsk::new();

/// Registers `window.answerClose` with the dispatcher.
pub fn register(d: &mut Dispatcher) {
    d.register("window.answerClose", window_answer_close);
}

/// What the renderer says about a close it was asked about.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CloseAnswer {
    /// An unsaved-edits prompt is on screen; the user decides, so the acknowledgement timer stops.
    Prompting,
    Allow,
    Cancel,
}

impl CloseAnswer {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "prompting" => Some(Self::Prompting),
            "allow" => Some(Self::Allow),
            "cancel" => Some(Self::Cancel),
            _ => None,
        }
    }
}

/// The one question in flight. Each question has its own id, so a late answer to a question that
/// already timed out can never decide the next one.
struct CloseAsk {
    next_id: AtomicU64,
    slot: Mutex<Option<(u64, UnboundedSender<CloseAnswer>)>>,
}

impl CloseAsk {
    const fn new() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            slot: Mutex::new(None),
        }
    }

    fn begin(&self) -> (u64, UnboundedReceiver<CloseAnswer>) {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = unbounded_channel();
        *self.slot.lock().expect("close ask mutex poisoned") = Some((id, tx));
        (id, rx)
    }

    /// False when `id` is not the question in flight.
    fn deliver(&self, id: u64, answer: CloseAnswer) -> bool {
        let slot = self.slot.lock().expect("close ask mutex poisoned");
        matches!(slot.as_ref(), Some((current, tx)) if *current == id && tx.send(answer).is_ok())
    }

    fn end(&self, id: u64) {
        let mut slot = self.slot.lock().expect("close ask mutex poisoned");
        if matches!(slot.as_ref(), Some((current, _)) if *current == id) {
            *slot = None;
        }
    }
}

/// Waits for the renderer's decision. Anything but an explicit `allow` keeps the window open: a silent
/// renderer must never let edits it might hold be thrown away.
async fn wait_for_decision(
    rx: &mut UnboundedReceiver<CloseAnswer>,
    ack_timeout: Duration,
) -> CloseAnswer {
    let mut answer = match tokio::time::timeout(ack_timeout, rx.recv()).await {
        Ok(Some(answer)) => answer,
        Ok(None) | Err(_) => return CloseAnswer::Cancel,
    };
    while answer == CloseAnswer::Prompting {
        answer = rx.recv().await.unwrap_or(CloseAnswer::Cancel);
    }
    answer
}

/// Asks the renderer whether the app may close. False when it declined, or did not answer in time.
async fn renderer_allows_close(app: &AppHandle) -> bool {
    let (id, mut rx) = CLOSE_ASK.begin();
    events::emit(app, WINDOW_CLOSE_REQUESTED, serde_json::json!({ "id": id }));
    let answer = wait_for_decision(&mut rx, ACK_TIMEOUT).await;
    CLOSE_ASK.end(id);
    if answer == CloseAnswer::Cancel {
        log::info!("refract-tauri: close held back by the renderer (cancelled or unanswered)");
    }
    answer == CloseAnswer::Allow
}

/// Holds a window close back until the renderer and any running removal allow it, then closes the window.
pub fn on_close_requested(window: &WebviewWindow, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    if QUIT_CONFIRMED.swap(false, Ordering::SeqCst) {
        return;
    }
    api.prevent_close();
    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        if confirm_quit(window.app_handle()).await {
            QUIT_CONFIRMED.store(true, Ordering::SeqCst);
            let _ = window.close();
        }
    });
}

/// True when the app may quit: the renderer holds no unsaved edits (or the user dealt with them), and
/// nothing is being deleted (or the user chose to quit anyway).
/// Holds no state, so a caller that then fails to quit leaves the guard intact.
pub async fn confirm_quit(app: &AppHandle) -> bool {
    if PROMPTING.swap(true, Ordering::SeqCst) {
        return false;
    }
    let allowed = renderer_allows_close(app).await && removal_allows_quit(app).await;
    PROMPTING.store(false, Ordering::SeqCst);
    allowed
}

/// Nothing is being deleted, or the user chose "Quit anyway".
async fn removal_allows_quit(app: &AppHandle) -> bool {
    if !delete_in_flight::any_in_flight() {
        return true;
    }
    let app = app.clone();
    tokio::task::spawn_blocking(move || {
        app.dialog()
            .message("A Session is still being deleted. Quit anyway?")
            .title("Quit Refract?")
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Quit anyway".into(),
                "Keep waiting".into(),
            ))
            .blocking_show()
    })
    .await
    .unwrap_or(false)
}

/// `window.answerClose(id, 'prompting' | 'allow' | 'cancel')`. An answer to a question that is no
/// longer open is ignored.
fn window_answer_close(_state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let id = args.first().and_then(Value::as_u64);
        let answer = args
            .get(1)
            .and_then(Value::as_str)
            .and_then(CloseAnswer::parse);
        let (Some(id), Some(answer)) = (id, answer) else {
            return Err(invalid_argument(
                "window.answerClose expects (id, 'prompting' | 'allow' | 'cancel')",
            ));
        };
        CLOSE_ASK.deliver(id, answer);
        Ok(Value::Null)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHORT: Duration = Duration::from_millis(50);

    #[test]
    fn answers_parse_exactly_and_reject_anything_else() {
        assert_eq!(
            CloseAnswer::parse("prompting"),
            Some(CloseAnswer::Prompting)
        );
        assert_eq!(CloseAnswer::parse("allow"), Some(CloseAnswer::Allow));
        assert_eq!(CloseAnswer::parse("cancel"), Some(CloseAnswer::Cancel));
        assert_eq!(CloseAnswer::parse("Allow"), None);
        assert_eq!(CloseAnswer::parse(""), None);
    }

    #[test]
    fn close_event_name_matches_the_renderer_contract() {
        assert_eq!(WINDOW_CLOSE_REQUESTED, "window:close-requested");
    }

    #[test]
    fn only_the_open_question_accepts_an_answer() {
        let ask = CloseAsk::new();
        let (first, _rx) = ask.begin();
        assert!(!ask.deliver(first + 1, CloseAnswer::Allow));
        assert!(ask.deliver(first, CloseAnswer::Allow));
        ask.end(first);
        assert!(!ask.deliver(first, CloseAnswer::Allow));
    }

    #[test]
    fn a_late_answer_to_an_older_question_cannot_decide_the_next_one() {
        let ask = CloseAsk::new();
        let (old, old_rx) = ask.begin();
        drop(old_rx);
        let (next, mut rx) = ask.begin();
        assert!(!ask.deliver(old, CloseAnswer::Allow));
        ask.end(old);
        assert!(ask.deliver(next, CloseAnswer::Cancel));
        assert_eq!(rx.try_recv(), Ok(CloseAnswer::Cancel));
    }

    #[tokio::test]
    async fn allow_is_the_only_answer_that_lets_the_close_through() {
        for (sent, expected) in [
            (CloseAnswer::Allow, CloseAnswer::Allow),
            (CloseAnswer::Cancel, CloseAnswer::Cancel),
        ] {
            let ask = CloseAsk::new();
            let (id, mut rx) = ask.begin();
            ask.deliver(id, sent);
            assert_eq!(wait_for_decision(&mut rx, SHORT).await, expected);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_silent_renderer_keeps_the_window_open() {
        let ask = CloseAsk::new();
        let (_id, mut rx) = ask.begin();
        assert_eq!(wait_for_decision(&mut rx, SHORT).await, CloseAnswer::Cancel);
    }

    #[tokio::test]
    async fn a_dropped_channel_keeps_the_window_open() {
        let (tx, mut rx) = unbounded_channel::<CloseAnswer>();
        drop(tx);
        assert_eq!(wait_for_decision(&mut rx, SHORT).await, CloseAnswer::Cancel);
    }

    #[tokio::test(start_paused = true)]
    async fn a_prompting_renderer_gets_all_the_time_the_user_needs() {
        let ask = CloseAsk::new();
        let (id, mut rx) = ask.begin();
        ask.deliver(id, CloseAnswer::Prompting);
        let waiter = tokio::spawn(async move { wait_for_decision(&mut rx, SHORT).await });
        tokio::time::sleep(SHORT * 100).await;
        assert!(!waiter.is_finished());
        ask.deliver(id, CloseAnswer::Allow);
        assert_eq!(waiter.await.unwrap(), CloseAnswer::Allow);
    }
}

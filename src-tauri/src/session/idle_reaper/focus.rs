// Window focus and per-Session "last shown" stamps for the idle reaper (#846): the renderer does not
// report focus, so the window event is the one source.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use crate::session::cleanup::run::now_ms;

/// What the reaper needs of the window at one moment.
#[derive(Clone, Copy, Debug)]
pub struct FocusSnapshot {
    pub focused: bool,
    pub focus_lost_ms: Option<i64>,
}

struct Inner {
    focused: bool,
    focus_lost_ms: Option<i64>,
    /// The last moment each Session left a pane while the window was focused.
    last_shown_ms: HashMap<String, i64>,
}

/// Shared by the window-event hook, `SessionManager::set_visible` and the reaper.
pub struct WindowFocus {
    inner: Mutex<Inner>,
}

impl Default for WindowFocus {
    // Starts focused: until the first event arrives, an open Session is treated as watched.
    fn default() -> Self {
        Self {
            inner: Mutex::new(Inner {
                focused: true,
                focus_lost_ms: None,
                last_shown_ms: HashMap::new(),
            }),
        }
    }
}

impl WindowFocus {
    /// The one function the shell calls from its window-event closure.
    pub fn on_window_event(&self, event: &tauri::WindowEvent) {
        if let tauri::WindowEvent::Focused(focused) = event {
            self.set_focused(*focused, now_ms());
        }
    }

    fn set_focused(&self, focused: bool, now: i64) {
        let mut inner = self.inner.lock().expect("window focus mutex poisoned");
        if inner.focused && !focused {
            inner.focus_lost_ms = Some(now);
        }
        inner.focused = focused;
    }

    /// Stamps each Session that left a pane. Unfocused, it was last watched when focus was lost.
    pub fn on_visible_change(&self, previous: &HashSet<String>, next: &HashSet<String>) {
        let mut inner = self.inner.lock().expect("window focus mutex poisoned");
        let stamp = if inner.focused {
            now_ms()
        } else {
            inner.focus_lost_ms.unwrap_or_else(now_ms)
        };
        for id in previous.difference(next) {
            inner.last_shown_ms.insert(id.clone(), stamp);
        }
    }

    /// Drops a deleted Session's stamp so the map cannot outgrow the registry.
    pub fn forget(&self, session_id: &str) {
        self.inner
            .lock()
            .expect("window focus mutex poisoned")
            .last_shown_ms
            .remove(session_id);
    }

    pub fn snapshot(&self) -> FocusSnapshot {
        let inner = self.inner.lock().expect("window focus mutex poisoned");
        FocusSnapshot {
            focused: inner.focused,
            focus_lost_ms: inner.focus_lost_ms,
        }
    }

    pub fn last_shown_ms(&self, session_id: &str) -> Option<i64> {
        self.inner
            .lock()
            .expect("window focus mutex poisoned")
            .last_shown_ms
            .get(session_id)
            .copied()
    }
}

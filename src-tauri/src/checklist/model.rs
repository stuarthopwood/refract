// The Checklist wire and file model (ADR 0011). Rust is the source of truth; the key
// names are the protocol's contract and `src/shared/checklist.ts` mirrors them by hand. The golden
// fixture ties the two sides, so a key added here fails the TypeScript test until it is mirrored.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

// CAPS-BEGIN: `src/shared/checklist.test.ts` reads this block as text; keep one `pub const NAME: type = value;` per line.
/// Schema version of the on-disk checklist file. Version 2 added item `dependsOn`; 3 added `timeBox`,
/// `alarm`, `startedAt`, `completedAt` and the file's `timers`; 4 added `assignee` and
/// `updatedBySession` and replaced the list's `agentSeenRev` and `issuedSeenRev` with `readers`, one
/// cursor per reader Session; 5 added item `autoRun`, the timers' run stamps and the send record's
/// `trigger`. An older file reads unchanged and is rewritten as version 5 on its next save.
pub const FILE_VERSION: u32 = 5;
/// How long after its instant a scheduled run may still be sent, in milliseconds; later is Missed.
pub const AUTO_RUN_LATE_MS: i64 = 120_000;
/// Byte cap for an item's text.
pub const MAX_TEXT_BYTES: usize = 200;
/// Byte cap for a checklist title.
pub const MAX_TITLE_BYTES: usize = 120;
/// Byte cap for an item's group label.
pub const MAX_GROUP_BYTES: usize = 60;
/// Byte cap for an item's value.
pub const MAX_VALUE_BYTES: usize = 1024;
/// Longest duration a time box may have, in minutes (one week).
pub const MAX_DURATION_MINUTES: u32 = 10080;
/// Longest warning an alarm may ask for, in minutes (one day).
pub const MAX_WARN_MINUTES: u32 = 1440;
/// Minutes of warning an alarm uses when it names none.
pub const DEFAULT_WARN_MINUTES: u32 = 5;
/// Byte cap for a message attached to an item.
pub const MAX_ITEM_MESSAGE_BYTES: usize = 4096;
/// Byte cap for a request id.
pub const MAX_REQUEST_ID_BYTES: usize = 64;
/// Most items one checklist may hold.
pub const MAX_ITEMS: usize = 40;
/// Most archived checklists kept per Session.
pub const MAX_ARCHIVED: usize = 5;
/// Most ops accepted in one update call.
pub const MAX_OPS: usize = 20;
/// Most send records kept before the oldest is evicted.
pub const MAX_SEND_RECORDS: usize = 500;
/// Most removed-item ids remembered for the agent's changes view.
pub const MAX_REMOVED: usize = 40;
/// Most recent request ids remembered for retries.
pub const MAX_RECENT_REQUESTS: usize = 16;
/// Most developer changes reported in one result.
pub const MAX_USER_CHANGES: usize = 20;
/// Most item ids one item may depend on.
pub const MAX_DEPENDS_ON: usize = 10;
// CAPS-END

/// Progress state of a checklist item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemStatus {
    Upcoming,
    Next,
    InProgress,
    Blocked,
    Complete,
}

impl ItemStatus {
    /// Every status, in display order.
    pub const ALL: [Self; 5] = [
        Self::Upcoming,
        Self::Next,
        Self::InProgress,
        Self::Blocked,
        Self::Complete,
    ];
}

/// Who an item belongs to. The agent picks it per item at `create` and `add`; it is fixed after.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemOwner {
    Agent,
    Human,
    Either,
}

impl ItemOwner {
    /// Every owner value.
    pub const ALL: [Self; 3] = [Self::Agent, Self::Human, Self::Either];
}

/// Who made a change: the agent or the developer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Actor {
    Agent,
    Developer,
}

/// Kind of operation applied to an item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OpKind {
    Add,
    Edit,
    Move,
    Remove,
    SetStatus,
    SetValue,
}

/// How long a step may take or when it is due. Instants are UTC ISO 8601 strings in the format of
/// `createdAt`; `time_box::due_at` and friends read them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TimeBox {
    /// Starts when the step goes `in_progress`.
    Duration {
        minutes: u32,
    },
    Due {
        at: String,
    },
    Window {
        start: String,
        end: String,
    },
}

/// The bell on a timed step. `warn_minutes` of 0 means no warning and absent means the default.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alarm {
    pub on: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warn_minutes: Option<u32>,
}

/// Which instant a scheduled run waits for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AutoRunWhen {
    Due,
    WindowStart,
    At,
}

/// The developer's request that Refract sends the "complete this step" turn by itself. `at` is a UTC
/// instant in the format of `createdAt` and is present exactly when `when` is `At`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoRun {
    pub when: AutoRunWhen,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<String>,
}

/// Runtime alarm and run state for one step, kept beside the items so a stamp or a snooze never
/// bumps `rev`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimerEntry {
    pub checklist_id: String,
    pub item_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warned_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due_fired_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snoozed_until: Option<String>,
    /// The scheduled turn was sent (or Run now sent it) at this instant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_fired_at: Option<String>,
    /// The run was found missed, or failed to send, at this instant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_missed_at: Option<String>,
}

/// One record per op kind per item: the raw material of the agent's `userChanges`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastDeveloperOp {
    pub kind: OpKind,
    pub rev: u64,
    pub fields: Vec<String>,
}

/// One checklist entry with its status, owner, value and change stamps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    pub status: ItemStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_status: Option<ItemStatus>,
    pub owner: ItemOwner,
    pub requires_value: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_by: Option<Actor>,
    pub agent_completable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    pub rev: u64,
    pub status_rev: u64,
    pub created_by: Actor,
    pub updated_by: Actor,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed_by: Option<Actor>,
    pub edited_by_developer: bool,
    pub last_developer_ops: Vec<LastDeveloperOp>,
    /// Ids this item waits for; written by `add` and `edit`, cleared of a removed id (#2167).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub depends_on: Vec<String>,
    /// Derived: the incomplete subset of `depends_on`, refreshed on load and after every op. Never
    /// read from or written to disk; only the wire carries it.
    #[serde(default, skip_deserializing, skip_serializing_if = "Vec::is_empty")]
    pub waiting_on: Vec<String>,
    /// How long the step may take, or when it is due; absent when untimed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time_box: Option<TimeBox>,
    /// The bell; absent until the developer or the agent sets one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alarm: Option<Alarm>,
    /// Stamped when the step enters `in_progress`; cleared when it leaves for anything but `complete`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    /// Stamped on `complete`; cleared on a reopen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<String>,
    /// The Manager Session that owns the step in a Director tree; absent when the Director owns it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assignee: Option<String>,
    /// The Session whose agent last changed the step; absent until a tree member changes it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_by_session: Option<String>,
    /// Developer-written: send "complete this step" by itself at the chosen instant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_run: Option<AutoRun>,
}

/// A retired item id. The id is never reused (the counter only rises); this list is only for the
/// `userChanges` report and `item_removed`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovedEntry {
    pub id: String,
    pub rev: u64,
    pub by: Actor,
}

/// A remembered request id with the revision and ids it produced.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentRequest {
    pub request_id: String,
    pub rev: u64,
    pub added_ids: Vec<String>,
}

/// What one reader Session has been told: `seen_rev` is the watermark of developer changes it has
/// confirmed, `issued_seen_rev` the highest watermark a result handed it. Several agents read one
/// tree list, so each keeps its own pair.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderCursor {
    pub seen_rev: u64,
    pub issued_seen_rev: u64,
}

/// One checklist: title, items, revision and the bookkeeping that keeps agent and developer edits apart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Checklist {
    pub id: String,
    pub title: String,
    pub rev: u64,
    pub next_item_seq: u64,
    /// Keyed by reader Session id; a Session with no entry has seen nothing.
    #[serde(default)]
    pub readers: BTreeMap<String, ReaderCursor>,
    /// Versions 1 to 3 kept one pair of cursors on the list. They are read so an older file can
    /// seed its Session's reader entry, and never written back.
    #[serde(default, rename = "agentSeenRev", skip_serializing)]
    legacy_agent_seen_rev: Option<u64>,
    #[serde(default, rename = "issuedSeenRev", skip_serializing)]
    legacy_issued_seen_rev: Option<u64>,
    pub created_at: String,
    pub items: Vec<ChecklistItem>,
    pub removed: Vec<RemovedEntry>,
    pub recent_requests: Vec<RecentRequest>,
}

/// What the developer's send did with an item: complete, ask or attach a value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SendAction {
    Complete,
    Ask,
    Value,
}

/// What started a "complete this step" turn when it was not the Do this step button.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Trigger {
    Scheduled,
    RunNow,
}

impl Trigger {
    /// The wire name, shared with the envelope attribute and the TypeScript mirror.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Scheduled => "scheduled",
            Self::RunNow => "runNow",
        }
    }
}

/// Hash-only: the turn text is never stored (design "Envelope").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendRecord {
    pub checklist_id: String,
    pub item_id: String,
    pub rev: u64,
    pub action: SendAction,
    pub text_hash: String,
    /// The Session the turn went to; empty on a record written before items could go to an assignee,
    /// which means the home Session.
    #[serde(default)]
    pub session_id: String,
    /// Absent for the button and for every record written before version 5.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger: Option<Trigger>,
}

/// A queued "complete this step" turn. `turn_marker` is the checklist `rev` after the item went
/// `in_progress`, which is also the item's `statusRev`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingComplete {
    pub checklist_id: String,
    pub item_id: String,
    pub turn_marker: u64,
    pub started: bool,
    /// The Session whose turn settles the entry; empty means the home Session, as for `SendRecord`.
    #[serde(default)]
    pub session_id: String,
}

/// The per-Session file: the active checklist, the archive and the persisted counters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistFile {
    pub version: u32,
    pub next_checklist_seq: u64,
    pub active: Option<Checklist>,
    /// Newest last; values are dropped when a checklist is archived.
    pub archived: Vec<Checklist>,
    pub send_records: Vec<SendRecord>,
    pub pending_complete: Vec<PendingComplete>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub timers: Vec<TimerEntry>,
}

impl ChecklistFile {
    /// An empty file with no active checklist.
    pub fn empty() -> Self {
        Self {
            version: FILE_VERSION,
            next_checklist_seq: 1,
            active: None,
            archived: Vec::new(),
            send_records: Vec::new(),
            pending_complete: Vec::new(),
            timers: Vec::new(),
        }
    }
}

impl Checklist {
    /// A new empty checklist with the given id, title and creation time.
    pub fn empty(id: String, title: String, created_at: String) -> Self {
        Self {
            id,
            title,
            rev: 0,
            next_item_seq: 1,
            readers: BTreeMap::new(),
            legacy_agent_seen_rev: None,
            legacy_issued_seen_rev: None,
            created_at,
            items: Vec::new(),
            removed: Vec::new(),
            recent_requests: Vec::new(),
        }
    }

    /// The reader's cursor, all zero for a Session that has not read the list.
    pub fn cursor(&self, reader: &str) -> ReaderCursor {
        self.readers.get(reader).copied().unwrap_or_default()
    }

    /// The reader's cursor for update, created on first use.
    pub fn cursor_mut(&mut self, reader: &str) -> &mut ReaderCursor {
        self.readers.entry(reader.to_string()).or_default()
    }

    /// Gives a Session that has no cursor yet one that starts at `rev`, so its first read does not
    /// replay changes made before it joined and its first update may quote the current `baseRev`
    /// without a prior `get`. A migrated list's own reader already has an entry.
    pub fn ensure_reader(&mut self, reader: &str) {
        let rev = self.rev;
        self.readers
            .entry(reader.to_string())
            .or_insert(ReaderCursor {
                seen_rev: rev,
                issued_seen_rev: rev,
            });
    }

    /// Moves the pre-version-4 cursors into `reader`'s entry: the list was that Session's own.
    pub fn seed_legacy_reader(&mut self, reader: &str) {
        let seen = self.legacy_agent_seen_rev.take();
        let issued = self.legacy_issued_seen_rev.take();
        if seen.is_none() && issued.is_none() {
            return;
        }
        let cursor = self.cursor_mut(reader);
        cursor.seen_rev = cursor.seen_rev.max(seen.unwrap_or(0));
        cursor.issued_seen_rev = cursor.issued_seen_rev.max(issued.unwrap_or(0));
    }

    /// Forgets the pre-version-4 cursors of a list that is archived, which nobody reads.
    pub fn drop_legacy_cursors(&mut self) {
        self.legacy_agent_seen_rev = None;
        self.legacy_issued_seen_rev = None;
    }
}

#[cfg(test)]
#[path = "model.test.rs"]
mod tests;

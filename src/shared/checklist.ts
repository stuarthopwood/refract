// Hand-written mirror of `src-tauri/src/checklist/model.rs`. Rust is the source of
// truth; `checklist.test.ts` reads the golden fixture and the Rust constants block so a key or cap
// that drifts on either side fails a test. Standalone, like `todo.ts`: the OMP todo is a different thing.

/** The five item statuses, in display order. */
export const ITEM_STATUSES = ['upcoming', 'next', 'in_progress', 'blocked', 'complete'] as const;
/** One of the item statuses. */
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** Who an item belongs to. The agent picks it per item at create and add; it is fixed after. */
export const ITEM_OWNERS = ['agent', 'human', 'either'] as const;
/** One of the item owners. */
export type ItemOwner = (typeof ITEM_OWNERS)[number];

/** Who made a change: the agent or the developer. */
export type Actor = 'agent' | 'developer';
/** Kind of operation applied to an item. */
export type OpKind = 'add' | 'edit' | 'move' | 'remove' | 'setStatus' | 'setValue';
/** What a developer send did with an item. */
export type SendAction = 'complete' | 'ask' | 'value';

/** A recent developer operation on an item, used to tell the agent what changed. */
export interface LastDeveloperOp {
  kind: OpKind;
  rev: number;
  fields: string[];
}

/** A step's time box: a duration from the moment it starts, a due instant, or a window; instants are UTC ISO 8601. */
export type TimeBox =
  | { kind: 'duration'; minutes: number }
  | { kind: 'due'; at: string }
  | { kind: 'window'; start: string; end: string };

/** The bell on a timed step; `warnMinutes` 0 means no warning and absent means the default. */
export interface Alarm {
  on: boolean;
  warnMinutes?: number;
}

/** When an armed step runs: at its due instant, at its window's start, or at a set time. */
export type AutoRunWhen = 'due' | 'windowStart' | 'at';

/** The run a developer armed on a timed step; `at` is a UTC ISO 8601 instant, required when `when` is `at`. */
export interface AutoRun {
  when: AutoRunWhen;
  at?: string;
}

/** Where an armed run stands: `off` has none, `armed` is waiting or about to fire, `ran` was sent, `missed` was too late or failed. */
export type AutoRunState = 'off' | 'armed' | 'ran' | 'missed';

/** What started a "complete this step" turn that was not the Do this step button. */
export type Trigger = 'scheduled' | 'runNow';

/** Runtime alarm state for one step, kept beside the items so a snooze or a fired stamp never bumps `rev`. */
export interface TimerEntry {
  checklistId: string;
  itemId: string;
  warnedAt?: string;
  dueFiredAt?: string;
  snoozedUntil?: string;
  /** The scheduled turn was sent (or Run now sent it) at this instant. */
  runFiredAt?: string;
  /** The run was found missed, or failed, at this instant. */
  runMissedAt?: string;
}

/** One checklist entry with its status, owner, value and change stamps. */
export interface ChecklistItem {
  id: string;
  text: string;
  status: ItemStatus;
  previousStatus?: ItemStatus;
  owner: ItemOwner;
  requiresValue: boolean;
  value?: string;
  valueBy?: Actor;
  agentCompletable: boolean;
  group?: string;
  rev: number;
  statusRev: number;
  createdBy: Actor;
  updatedBy: Actor;
  completedBy?: Actor;
  editedByDeveloper: boolean;
  lastDeveloperOps: LastDeveloperOp[];
  /** Item ids this one waits for; omitted when empty. */
  dependsOn?: string[];
  /** Derived by Rust on every snapshot: the incomplete subset of `dependsOn`; omitted when empty. */
  waitingOn?: string[];
  /** How long this step may take, or when it is due; omitted when untimed. */
  timeBox?: TimeBox;
  /** The bell: whether the step alarms and how early it warns; omitted until the developer or agent sets one. */
  alarm?: Alarm;
  /** Stamped when the step enters `in_progress`; cleared when it leaves for anything but `complete`. */
  startedAt?: string;
  /** Stamped on `complete`; cleared on a reopen. */
  completedAt?: string;
  /** The Manager Session that owns this step in a Director tree; omitted when unassigned (the Director's) and never `null`. */
  assignee?: string;
  /** The Session whose call last changed the step; omitted until a tree member changes it. */
  updatedBySession?: string;
  /** A run the developer armed: the step is sent to the agent by itself at the run instant; omitted when off. */
  autoRun?: AutoRun;
  /** Derived by Rust on every snapshot from the file and the clock; omitted when `off`. */
  autoRunState?: AutoRunState;
}

/** The role a `refract_checklist` result reports for its caller in a Director tree. */
export type ChecklistRole = 'director' | 'manager';

/** A step another Manager changed since the caller last read, as a `refract_checklist` result lists it beside `userChanges`. */
export interface PeerChange {
  rev: number;
  itemId: string;
  /** The Session id of the Manager that made the change. */
  by: string;
  status: ItemStatus;
}

/** A removed item's id, kept so the agent can be told it is gone. */
export interface RemovedEntry {
  id: string;
  rev: number;
  by: Actor;
}

/** A remembered request id with the revision and ids it produced. */
export interface RecentRequest {
  requestId: string;
  rev: number;
  addedIds: string[];
}

/** What one reader Session has been told: its confirmed developer-change watermark and the highest one a result handed it. */
export interface ReaderCursor {
  seenRev: number;
  issuedSeenRev: number;
}

/** One checklist with its items and the bookkeeping that separates agent and developer edits. */
export interface Checklist {
  id: string;
  title: string;
  rev: number;
  nextItemSeq: number;
  /** Keyed by reader Session id; a Session with no entry has seen nothing. */
  readers: Record<string, ReaderCursor>;
  createdAt: string;
  items: ChecklistItem[];
  removed: RemovedEntry[];
  recentRequests: RecentRequest[];
}

/** A developer send already issued for an item, so a repeat is not sent twice. */
export interface SendRecord {
  checklistId: string;
  itemId: string;
  rev: number;
  action: SendAction;
  textHash: string;
  /** The Session the turn went to; empty on a legacy record, meaning the home Session. */
  sessionId: string;
  /** What started the turn when it was not the Do this step button; absent for the button and every ask or value. */
  trigger?: Trigger;
}

/** A send that completes an item once the agent's turn finishes. */
export interface PendingComplete {
  checklistId: string;
  itemId: string;
  turnMarker: number;
  started: boolean;
  sessionId: string;
}

/** The per-Session checklist file: active checklist, archive and counters. */
export interface ChecklistFile {
  version: number;
  nextChecklistSeq: number;
  active: Checklist | null;
  archived: Checklist[];
  sendRecords: SendRecord[];
  timers: TimerEntry[];
  pendingComplete: PendingComplete[];
}

/** Rust `MAX_*` constants in `checklist/model.rs`, camelCased (`MAX_TEXT_BYTES` -> `maxTextBytes`). */
export const CHECKLIST_CAPS = {
  fileVersion: 5,
  autoRunLateMs: 120000,
  maxTextBytes: 200,
  maxTitleBytes: 120,
  maxGroupBytes: 60,
  maxValueBytes: 1024,
  maxDurationMinutes: 10080,
  maxWarnMinutes: 1440,
  defaultWarnMinutes: 5,
  maxItemMessageBytes: 4096,
  maxRequestIdBytes: 64,
  maxItems: 40,
  maxArchived: 5,
  maxOps: 20,
  maxSendRecords: 500,
  maxRemoved: 40,
  maxRecentRequests: 16,
  maxUserChanges: 20,
  maxDependsOn: 10,
} as const;

// `Record<keyof T, true>` makes each list exhaustive: adding a field to an interface fails to compile
// until it is listed here, and the test compares the lists with the fixture's keys.
const key = <T>(keys: Record<keyof T, true>): string[] => Object.keys(keys);

/** Property names of the file object, checked against the fixture. */
export const FILE_KEYS = key<ChecklistFile>({
  version: true,
  nextChecklistSeq: true,
  active: true,
  archived: true,
  sendRecords: true,
  pendingComplete: true,
  timers: true,
});
/** Property names of a checklist, checked against the fixture. */
export const CHECKLIST_KEYS = key<Checklist>({
  id: true,
  title: true,
  rev: true,
  nextItemSeq: true,
  readers: true,
  createdAt: true,
  items: true,
  removed: true,
  recentRequests: true,
});
/** Property names of a reader's cursor. */
export const READER_CURSOR_KEYS = key<ReaderCursor>({ seenRev: true, issuedSeenRev: true });
/** Property names of an item, checked against the fixture. */
export const ITEM_KEYS = key<ChecklistItem>({
  id: true,
  text: true,
  status: true,
  previousStatus: true,
  owner: true,
  requiresValue: true,
  value: true,
  valueBy: true,
  agentCompletable: true,
  group: true,
  rev: true,
  statusRev: true,
  createdBy: true,
  updatedBy: true,
  completedBy: true,
  editedByDeveloper: true,
  lastDeveloperOps: true,
  dependsOn: true,
  waitingOn: true,
  timeBox: true,
  alarm: true,
  startedAt: true,
  completedAt: true,
  assignee: true,
  updatedBySession: true,
  autoRun: true,
  autoRunState: true,
});
/** Property names of a last-developer-op entry. */
export const LAST_DEVELOPER_OP_KEYS = key<LastDeveloperOp>({ kind: true, rev: true, fields: true });
/** Property names of a removed entry. */
export const REMOVED_KEYS = key<RemovedEntry>({ id: true, rev: true, by: true });
/** Property names of a recent request. */
export const RECENT_REQUEST_KEYS = key<RecentRequest>({ requestId: true, rev: true, addedIds: true });
/** Property names of a send record. */
export const SEND_RECORD_KEYS = key<SendRecord>({
  checklistId: true,
  itemId: true,
  rev: true,
  action: true,
  textHash: true,
  sessionId: true,
  trigger: true,
});
/** Property names of a timer entry. */
export const TIMER_ENTRY_KEYS = key<TimerEntry>({
  checklistId: true,
  itemId: true,
  warnedAt: true,
  dueFiredAt: true,
  snoozedUntil: true,
  runFiredAt: true,
  runMissedAt: true,
});
/** Property names of a pending-complete entry. */
export const PENDING_COMPLETE_KEYS = key<PendingComplete>({
  checklistId: true,
  itemId: true,
  turnMarker: true,
  started: true,
  sessionId: true,
});

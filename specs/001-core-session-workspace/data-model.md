# Data model: Core session workspace

Terms follow [CONTEXT.md](../../CONTEXT.md). Two kinds of data exist: what Refract stores (small JSON files) and what OMP already stores (Conversations). Refract never copies Conversation content.

## Stored by Refract

All files live in Electron's `userData` directory (`app.getPath('userData')`) and are written atomically: write `<name>.json.tmp`, flush, then rename over `<name>.json`. A file that fails to parse is renamed `<name>.json.corrupt-<timestamp>` and Refract starts with an empty one, so a bad file never blocks launch.

### `registry.json`

```ts
interface Registry {
  version: 1;
  repositories: Repository[];
  sessions: Session[];
}

interface Repository {
  id: string;              // uuid
  path: string;            // absolute path of the main checkout
  name: string;            // folder name, shown as the list group title
  defaultBranch: string;   // read from git when added; one-click creation's Base branch and the picker's preselection
  addedAt: string;         // ISO 8601
}

interface Session {
  id: string;                  // uuid
  repositoryId: string;
  name: string;                // display label; renamable; never affects branch or folder
  branch: string;              // generated, e.g. "swift-otter"; the Base branch picker lists it under the Session's name
  baseBranch: string;          // branch it was created from
  worktreePath: string;        // absolute; also the agent's cwd
  sessionDir: string | null;   // OMP's session directory for that cwd; null until first learned (see below)
  currentConversation: string | null; // absolute path of the current Conversation's file; null before the first message
  lastMessageCount: number | null;    // messageCount at the last settle; a lower observed count on reattach re-baselines this (FINDINGS item 44) rather than failing
  lastModel?: { provider: string; id: string; name?: string }; // T062: last known model from get_state; absent = unknown
  lastThinkingLevel?: string;  // T062: last known thinking level/reasoning effort from get_state; absent = unknown
  createdAt: string;
  lastActivityAt: string;
  archivedAt: string | null;   // non-null = archived
  archivedBy?: 'cleanup';      // issue #476: set only when cleanup archived it; absent = archived by hand or not archived
  deletePending?: { startedAt: string; confirmedUncommitted: number; confirmedUnpushed: number; residue: string[] }; // issue #657, FR-555: set before a delete removes anything; absent = not being deleted
  currentTurnSubagents?: string[]; // issue #489 durable turn marker, 2026-10-07: toolCallId:specIndex keys for the current turn's subagents; absent = none (no migration needed)
}
```

`archivedBy` (issue #476, FR-273): `'cleanup'` only when Session cleanup archived this Session, never set by a hand archive. It is cleared on unarchive, and only a Session carrying it is ever auto-deleted. A row with any other value reads as absent.

`deletePending` (issue #657, FR-555 to FR-558): written in one registry write before the agent is stopped or anything is removed, cleared only with the row. `residue` holds `worktree`, `branch`, `conversation`, `needs-confirm` or `held` for what a delete could not finish; a row that carries it shows **Delete incomplete** and is never offered as a leftover (FR-570).

Rules:

- `worktreePath` is unique across all Sessions. `branch` is unique within a Repository.
- `name` (the display label shown in the list, chat header, branch picker, and notifications) is entirely independent of `branch` and `worktreePath`: renaming a Session (`sessions.rename`) only ever writes `name`, never touches the git branch or the worktree folder on disk, and takes effect immediately everywhere the name is shown (no restart, no re-list beyond the normal `session:list-changed` refresh).
- `sessionDir` is learned once: after the first agent process for a Session reports `get_state`, take `dirname(sessionFile)`. Refract does not compute OMP's directory-name encoding itself. Until the first message is sent, no file exists (OMP creates it lazily), so `sessionDir` is set when the first `sessionFile` is observed on a settled turn.
- `lastModel`/`lastThinkingLevel` (T062, docs/spike/FINDINGS.md item 30): written by `SessionAgent.syncFromState` from `get_state`'s own `model`/`thinkingLevel` fields at session start and after every settle, the same points `sessionDir`/`lastMessageCount` are written from. Persisted (registry-backed) last-known state, not only live-runtime state: unlike a `SessionRuntime` field, they are never cleared when the agent stops, so they remain the last values actually observed across a Stop and across an app restart. Absent means unknown (never started, or `get_state` has never reported a model for this Session yet), not "no model" -- existing registry rows with no such keys are read the same way, so no migration is needed. `name` inside `lastModel` is the displa…
- `currentTurnSubagents` (issue #489, durable turn marker, 2026-10-07, spec 004 FR-007): the current turn's subagent instances, as `${toolCallId}:${specIndex}` keys -- the same correlation key `SessionAgent.reconcileSubagentsOnAttach` and `transcript.ts`'s `settleStaleSubagentRows` use to match a `SubagentSummary` to its chat-transcript `kind: 'subagent'` row. Written by `SessionAgent.handleTaskStart` the instant a `task` call starts (one registry write per batch): the write is queued immediately onto `atomicJson.ts`'s per-file atomic write queue and lands within milliseconds, not awaited (the `task` call is dispatched inside omp before Refract's `handleTaskStart` sees the frame, so awaiting it would gate nothing useful). It survives an omp process crash, a Refract restart, and a normal shutdown; it can be lost only if the Electron main process itself dies in the narrow window between the task frame and the atomic rename, or if the write itself fails (logged) -- in either case the Session degrades to the pre-marker behaviour: the stale `running` row is settled to `exited` with no pill, same as before this feature. Cleared only at the next `agent_start` frame -- the SAME boundary that clears the in-memory `SessionRuntime.subagents` array, never by a steer (`chat.sendNow`) or a consumed `followUp` queued while a subagent was still running inside the same OMP run. Replaces an earlier transcript-position heuristic ("the last `kind: 'user'` item") that could not tell a steer mid-subagent apart from a genuinely new turn without also resurfacing an EARLIER turn's already-finished subagents as "current". Absent means no subagents are currently in scope (a fresh registry row, or a turn that started none) -- existing registry rows with no such key are read the same way, so no migration is needed.
- Deleting a Session removes its entry and its worktree; the `sessionDir` files are deleted only when the user confirmed Delete.
- No Session may exist without its own Repository still present in the registry (Clarifications 2026-10-06, FR-059). Removing a Repository from Refract removes only the Repository's own entry; it never touches disk and never removes a Session record as a side effect. `removeRepository` refuses (throws) while the Repository still owns any Session, active or archived, so a Session can never be left referencing a Repository id that no longer exists; the `repositories.remove` IPC handler checks the Repository's Session count first and never calls `removeRepository` while any remain, making the registry's own refusal a backstop rather than the primary gate.

### `settings.json`

```ts
interface Settings {
  version: 1;
  approvalMode: 'ask' | 'edit-freely' | 'auto';   // default 'ask'
  chatWidth: 'full' | 'reading-column';           // FR-049/FR-073, default 'full'
  sessionListCollapse: SessionListCollapse;       // default { collapsedRepositoryIds: [], archivedOpen: false }
  showAgentStoppedBar: boolean;                   // FR-105/FR-107 (issue #1205), default true
  activityText: 'plain' | 'playful';              // FR-111 (issue #526), default 'plain'
}
```

`sessionCleanup` (issue #476) is described in its own section below.

`showAgentStoppedBar` only hides the "Agent stopped" bar; a stopped Session always opens history-only whatever its value (FR-103). A `settings.json` written before issue #1205 has no such field and reads as `true`. A `settings.json` written before issue #526 has no `activityText` and reads as `'plain'`.

Mapping to OMP's `--approval-mode`: `ask` = `always-ask`, `edit-freely` = `write`, `auto` = `yolo`.

### `SessionListCollapse` (issue #735)

```ts
interface SessionListCollapse {
  collapsedRepositoryIds: string[];
  archivedOpen: boolean;
}
```

Only the DIFFERENCE from each group's default is stored: a Repository id absent from
`collapsedRepositoryIds` is open (a newly added Repository starts open); `archivedOpen` defaults
`false`. Set whole via `settings.setSessionListCollapse(value)`; the renderer's
`session-list-store.ts` is the sole writer -- it reads `Settings` once at startup (in the same
`Promise.all` as `sessions.list`/`settings.get`, so the toolbar and groups render only once that
has happened), persists every later toggle debounced by about 300ms (flushed on
`beforeunload`/`pagehide`), and never re-reads its own setter reply or a later
`settings:changed` broadcast. `collapsedRepositoryIds` is pruned to existing Repository ids only
after a successful `repositories.list` load or a successful `repositories.remove`.

### `sessionCleanup` and `sessionCleanupLast` (issue #476, FR-268 to FR-278)

```ts
interface SessionCleanupSettings {
  archiveAfterDays: 1 | 3 | 7 | 14 | 30 | null;   // null = Never; default 7
  deleteAfterDays: 7 | 14 | 30 | 60 | 90 | null;  // null = Never; default null
  deleteListed: boolean;                            // default false
}
```

`Settings.sessionCleanup` is set whole through `settings.setSessionCleanup`, which rejects any value outside those lists with `invalid-argument` and clears `deleteListed` whenever `deleteAfterDays` changes. `deleteListed` is written only by main: `sessions.cleanupPreview` sets it to `true` when a delete period is set, and a scheduled run deletes only while it is `true` (FR-274); the renderer cannot set it. A missing key reads as the defaults, an explicit `null` as Never, and an out-of-range value as the default.

`sessionCleanupLast` is the `CleanupSummary` JSON of the latest run that archived, deleted or failed something. It has no `Settings` field: it rides in the settings file's unknown keys, so every save keeps it. A run that did nothing never replaces it, and `sessions.cleanupLast` returns `null` before the first one.

### `processes.json`

```ts
interface ProcessRecord { pid: number; startTime: string; sessionId: string }
```

One record per running `omp` root process, written when it starts and removed when it exits. `startTime` is the process creation time as read from Windows. At app start, every record whose pid is still running with the same creation time and an `omp` image name is stopped (`taskkill /T /F`); every other record is discarded. This is the fallback for a run where job-object assignment failed (see research.md decision 4).

### `sessions/<sessionId>/subagent-synthesis.json` (issue #1925)

```ts
type SubagentSynthesisCache = Record<string /* toolCallId */, { overallGoal?: string; stageTitle?: string /* issue #2557 */; roles: (string | null)[] /* by spec index */ }>;
```

The model-written labels of each live `task()` call, so a restart or replay shows them with no new model call. Written atomically (temp file then rename) once per `toolCallId` when the `tiny`-role call returns; an absent or corrupt file is read as empty, and a history item with no entry stays unlabelled. Lives under the data folder, not the worktree. `role`, `overallGoal` and `stageTitle` are mirrored on the in-memory `SubagentSummary`; an entry written before `stageTitle` existed loads with no title and its Stage shows its agent names; `filesTouched` and `recentSteps` are held only in memory.

### `checklists/<sessionId>.json` (epic #2015, issue #2167, FR-330)

```ts
interface ChecklistFile { version: 2; active: Checklist | null; /* archived checklists */ }
interface ChecklistItem { id: string; text: string; status: ItemStatus; /* ... */ dependsOn?: string[]; waitingOn?: string[] }
```

One file per Session, in the checklist folder of the data folder. `version` is 2. Refract loads versions 1 and 2 and refuses 3 and above, leaving the file untouched; a version 1 file loads with empty `dependsOn` on every item and is saved as version 2 on the next write.

`dependsOn` lists the ids of the items an item must wait for. It holds at most 10 ids, has no duplicates, never names the item itself, and has no loop through other items. It is omitted from the file when empty. Item ids are never reused, so a stored id is stable. Removing an item removes its id from every `dependsOn` that listed it.

`waitingOn` is derived: Rust recomputes it as the incomplete subset of `dependsOn` (empty once the item is complete) after every change and every load, so a stored value never goes stale. The renderer reads it and never writes it.

### Project trust (FR-604, FR-613)

`Repository.trusted` (boolean) lives in the registry. A registry written before it existed loads every Project as trusted; a Project added afterwards starts untrusted. `Session.branchUntrusted` is set once at creation for a fork pull request branch and is never cleared. The rule `Session::loads_project_config` reads both and is derived, never stored.

## Derived from OMP (not stored by Refract)

### Conversation

Read by scanning `Session.sessionDir` for `*.jsonl` files:

| Field | Source |
|---|---|
| `file` | absolute path |
| `id` | the UUID suffix of the file name |
| `createdAt` | ISO timestamp prefix of the file name (no file open needed) |
| `title` | `title` field of the first line of the file, may be empty |
| `preview` | first user message, found by streaming complete JSONL lines up to a 64 KiB hard cap (not a fixed byte window), truncated to 120 characters; empty if the cap is hit before a user message is found (issue #862: OMP's own `memory_recall`/prelude entries can push it well past 8 KB) |
| `isCurrent` | `file === Session.currentConversation` |

A Conversation's history is loaded by attaching an agent to it and calling `get_messages`, not by parsing the file, so its format stays OMP's business. A Conversation reaching real end-of-file within the scan cap with no user message anywhere is not listed; one whose cap is hit first (preview empty, title still read) is still listed, never hidden (research.md decision 21).

**Amended 2026-10-23 (issue #1205, FR-103):** a stopped Session's current Conversation is now shown without an agent, so its history is read from the file: every `type: "message"` record's `message` object (roles `user`, `assistant`, `toolResult`, with `toolCall` content parts) is collected in file order and passed to `omp::transcript::TranscriptState::from_history`, the same builder that turns `get_messages` output into `TranscriptItem`s. The record format is confirmed against a real session file before the reader is built (tasks.md Phase 78); the title line and OMP's prelude entries (`model_change`, `thinking_level_change`, `custom`, `custom_message`) are skipped. Once the agent starts, `get_messages` stays the source of truth, as before.

## Held in memory

### SessionRuntime (one per Session with a live or recently live agent)

```ts
type SessionStatus = 'idle' | 'working' | 'needs-you' | 'stopped';

interface SessionRuntime {
  sessionId: string;
  status: SessionStatus;
  stopReason?: 'agent-exited' | 'worktree-missing' | 'start-failed' | 'not-started';
  stopDetail?: string;                  // exit code, missing path, or setup message
  launchedMode: Settings['approvalMode'];
  pendingMode: Settings['approvalMode'] | null;  // set while a mode change waits for idle
  unread: boolean;
  transcript: TranscriptItem[];         // current Conversation, normalised
  queue: { followUp: string[]; steering: string[] };  // mirrors OMP queue_update
  pending: PendingRequest[];            // approvals and questions waiting for the user
  activity: SessionActivity | null;     // FR-109 (issue #526), Activity line inputs, see contracts/ipc.md `session:activity`
}
```

A Session that has never been opened this run has no `SessionRuntime`. Its list status is `stopped` with `stopReason: 'not-started'`, which the UI shows as idle-and-asleep, not as an error.

### TranscriptItem

```ts
type TranscriptItem =
  | { kind: 'user'; id: string; text: string; at: number }
  | { kind: 'assistant-text'; id: string; text: string; streaming: boolean }
  | { kind: 'thinking'; id: string; text: string; streaming: boolean;   // omitted when the text is empty
      startedAt?: number; endedAt?: number }   // T075: absent when the source carries no usable timing
  | { kind: 'tool'; id: string; toolCallId: string; tool: string; target: string;
      status: 'running' | 'done' | 'error'; startedAt: number; durationMs?: number;
      args: unknown; output?: string; diff?: string; details?: unknown }   // details: raw result.details (T072/T073's `ask` answer)
  | { kind: 'subagent'; id: string; toolCallId: string; name: string; task: string;   // T078: one per batch task() entry
      status: 'running' | 'done' | 'error'; startedAt: number; durationMs?: number; result?: string; jobId?: string }
  | { kind: 'agent-message'; id: string; from: string; to: string; text: string; at: number }   // T079
  | { kind: 'advisory'; id: string; severity: 'nit' | 'concern' | 'blocker';   // T084, FR-051
      advisor?: string; turnsAgo?: number; guidance?: string; text: string }
  | { kind: 'request'; id: string; requestId: string; resolved?: 'approved' | 'denied' | 'answered' | 'cancelled' }
  | { kind: 'notice'; id: string; level: 'info' | 'warning' | 'error'; text: string };
```

Built in the main process from OMP frames (see [contracts/omp-usage.md](contracts/omp-usage.md)); the renderer only renders items. A `tool` item's `details` carries whatever `tool_execution_end`/history's `toolResult.details` sent, read generically by a tool-specific renderer instead of a one-off field per tool: T073's `ask` answer reads `details.selectedOptions`/`details.customInput` from it. A `subagent` item's `jobId` only ever correlates a batch `task()` call's `tool_execution_end` `details.progress[]` with the later `custom`/`async-result` message's `details.jobs[]` (FINDINGS item 22(e)); it is never rendered. `agent-message` renders an IRC-style message between a subagent and the main agent, or between subagents (FR-048); FINDINGS item 22(f) could not confirm OMP's wire shape for this, so the main process reads for it defensively (a `custom` message or an unrecognised top-level frame that looks like one) rather than one exact assumed shape. `advisory` (T084, FR-051) is parsed from a `custom` message's `content` string, which embeds one or more `<advisory severity="..." advisor="..." turnsAgo="..." guidance="...">note text</advisory>` elements (FINDINGS item 22(f): every such message carries `customType: 'advisor'`); an unknown/missing `severity` reads as `'nit'`, and a message that looks like one of these but fails to parse becomes a plain `notice` instead, never a raw-tag-text `advisory`.

### PendingRequest

```ts
type PendingRequest =
  | { kind: 'approval'; requestId: string; tool: string; target: string; details: string[] }
  | { kind: 'question'; requestId: string; title: string; message?: string; options: string[]; optionDetails?: (string | undefined)[]; inputKind: 'choice' | 'text' | 'confirm' }
  | { kind: 'ask'; requestId: string; questions: AskQuestion[]; deadlineAt?: number; hostCallId?: string };  // hostCallId (FR-133, #1989): set when the ask came from the `refract_ask` host tool, `requestId` is then that call's id; never a deadlineAt

interface AskQuestion {
  id: string; question: string; header?: string;
  options: { label: string; description?: string; recommended?: boolean; reason?: string }[]; multi: boolean; recommended?: number;   // per-option recommended/reason come only from refract_ask; recommended (index) only from a native ask (FR-131)
}
```

`requestId` is the `id` of the OMP `extension_ui_request`. Requests do not survive a process restart: on a restart they are dropped and the Session shows a notice. `kind:'ask'` (issue #572) is the structured multi-question dialog, built only once `set_ask_dialog` is confirmed enabled for this OMP process (contracts/omp-usage.md "Start-up sequence"); `kind:'question'` (`inputKind` tells `choice`/`text`/`confirm` apart) stays the one-question-at-a-time fallback, built the same way whether the dialog was never enabled or a given `select`/`input`/`editor`/`confirm` frame simply arrived outside an `ask` dialog (for example an extension's own prompt). `deadlineAt` is an epoch-ms value computed once, when the frame arrives, from OMP's own `timeout` (already milliseconds, not seconds -- `rpc.md`'s own example shows `"timeout": 30000`; gate-fix, round 1 High, a prior `secs * 1000` conversion made every deadline about 1000x too late); Refract never counts it down itself, only renders it as a static line.

A `refract_ask` request is never persisted (FR-135): it dies with the process like every other pending request. It does not depend on `set_ask_dialog`: it arrives as a `host_tool_call`, not as an `extension_ui_request`, and works whether or not the native dialog is enabled.

## State transitions

`SessionStatus` changes only in these ways:

| From | Event | To |
|---|---|---|
| `stopped` | user opens the Session and the agent starts and reattaches | `idle` |
| `stopped` | start fails (missing worktree, setup problem, verification mismatch) | `stopped` (with `stopReason`) |
| `idle` | `prompt` accepted with `agentInvoked: true` (or `agent_start` from a queued message) | `working` |
| `working` | an approval or question arrives | `needs-you` |
| `needs-you` | the request is answered and the turn continues | `working` |
| `working` | `session_settled` | `idle` |
| any live | process exits without Refract asking it to | `stopped` (`agent-exited`) |
| `idle` with `pendingMode` set | restart with the new mode and reattach succeeds | `idle` |

`unread` becomes true when a Session reaches `idle` after `working` while it is not the visible Session or the window is not focused. It clears when the user opens that Session.

## Reattach verification (FR-013, FR-024)

After starting an agent, binding it with `switch_session` to the saved Conversation, and reading `get_state`:

1. `sessionFile` must equal `Session.currentConversation` (case-insensitive path compare).
2. `messageCount` must be `> 0`. It may differ from `Session.lastMessageCount` in either direction: OMP appends messages (advisor, hooks, background notices) outside the turn and `session_settled` flow Refract counts, so exact equality would fail a healthy Session after a Stop or Recover; OMP can also drop messages (at least aborted assistant turns) on reload, so a lower count is not itself a failure either (FINDINGS item 44). A lower count re-baselines `lastMessageCount` to the observed value and shows a one-time notice; it does not fail verification.
3. If either fails, the Session becomes `stopped` with a notice saying which check failed. The empty session OMP created is left unused and no message can be sent until the user chooses recover or another Conversation.

## Checklist time boxes (issue #2643, FR-640 to FR-659)

`ChecklistItem` gains, all optional and omitted when absent: `timeBox`, `alarm`, `startedAt`, `completedAt`.

```ts
type TimeBox =
  | { kind: 'duration'; minutes: number }            // 1..10080; due = startedAt + minutes, only while in_progress
  | { kind: 'due'; at: string }                      // UTC instant
  | { kind: 'window'; start: string; end: string }   // end after start; due = end
interface Alarm { on: boolean; warnMinutes?: number } // 0 = no warning; absent = 5; max 1440
```

`startedAt` is stamped when the item enters `in_progress` and cleared when it leaves for any status but `complete`; `completedAt` is stamped on `complete` and cleared on a reopen. Time taken is `completedAt - startedAt` and exists only when both do.

`ChecklistFile` gains `timers: TimerEntry[]` (default empty, `FILE_VERSION` 3; versions 1 and 2 load with no time box and are rewritten as 3):

```ts
interface TimerEntry { checklistId: string; itemId: string; warnedAt?: string; dueFiredAt?: string; snoozedUntil?: string }
```

Entries are dropped when the item is removed or completed or the checklist is archived or replaced. They never change `rev` and never reach `userChanges`. State (`none`, `not_started`, `starts_in`, `running`, `warning`, `overdue`, `done`) is derived from the item and `now`, never stored.

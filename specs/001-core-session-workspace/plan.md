# Implementation Plan: Core session workspace

**Branch**: `001-core-session-workspace` (no branch created; work lands on `main`) | **Date**: 2026-09-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-core-session-workspace/spec.md`

## Summary

Build the first usable slice of Refract: an Electron desktop app whose left pane lists Repositories and their Sessions (one git worktree each) and whose centre pane chats with the OMP coding agent. Each Session runs its own `omp --mode rpc-ui` child process in its worktree; Refract normalises OMP's frame stream into a transcript, answers approvals and questions, queues follow-ups, reattaches saved Conversations after restarts, and keeps every agent inside a kill-on-close Windows Job Object. Design rationale and probe results are in [research.md](research.md); the two interface contracts are in [contracts/](contracts/).

## Technical Context

**Language/Version**: TypeScript (`strict: true`) on Node 24.21.0 as bundled by Electron 44.5.1; React 19.3.0 in the renderer.

**Primary Dependencies**: `electron` 44.5.1, `electron-vite` 5.0.0, `react` 19.3.0, `zustand` 5.0.15, `react-markdown` 10.1.0 + `remark-gfm` 4.0.1 + `rehype-sanitize` 6.0.0, `mermaid` 11.17.2 (lazy-loaded, `securityLevel: 'strict'`), `shiki` 4.4.3 (JS engine), `react-diff-view` 3.3.3, `react-virtuoso` 4.18.16, `react-resizable-panels` 4.14.1, `tailwindcss` 4.3.3, `shadcn/ui` (CLI `shadcn` 4.21.0; components copied into `src/renderer/components/ui/` and owned by the repository; style `radix-nova` — primitive base **Radix**, chosen over the CLI's own `base-nova` default because Base UI (`@base-ui-components/react`) is still `1.0.0-rc.0` on npm while Radix's unified `radix-ui` package is GA and both support React 19; runtime packages installed alongside the copied components: `radix-ui` 1.6.7, `cn` 0.4.0, `class-variance-authority` 0.7.1, `lucide-react` 1.49.0, `sonner` 2.0.8, `next-themes` 0.4.6, `@shadcn/react` 0.3.1 for Message Scroller, plus dev-only CSS imports `shadcn` 4.21.0 and `tw-animate-css` 1.4.0), `koffi` 3.3.2 (Windows Job Object; prebuilt binary, verified loading inside Electron 44.5.1's main process, T004).

**Storage**: three JSON files in `userData` (`registry.json`, `settings.json`, `processes.json`), atomic writes. Conversations are OMP's own files, not copied.

**Testing**: none. Refract is a prototype (constitution, Development Workflow); each story is verified by running the app per [quickstart.md](quickstart.md). Typecheck and production build must pass before a change lands on `main`.

**Target Platform**: Windows 11 only.

**Project Type**: desktop-app (Electron: main, preload, renderer).

**Performance Goals**: from the spec: agent ready within 30 s of opening a Session (measured about 16 s); approvals and questions visible within 1 s; Stop effective within 3 s; low-memory warning within 10 s; a 30-tool-call turn stays smooth (virtualised transcript, IPC patches coalesced to one per 50 ms per Session).

**Constraints**: a live Session costs about 1.1 to 1.9 GB on the reference 16 GB machine (FINDINGS item 13) and the user set no limit on live agents, so memory is a warning, not a cap; renderer is sandboxed and never touches processes, files, or git; every `omp` process is in a Job Object.

**Scale/Scope**: one developer; a handful of Repositories, tens of Sessions, up to about 5 live agents; 38 requirements across 7 user stories.

## Constitution Check

*GATE: passes before Phase 0; re-checked after Phase 1 design. Constitution v1.4.0.*

| Principle | Status | How the design meets it |
|---|---|---|
| I. OMP is the engine | Pass | Only `omp --mode rpc-ui` over stdio, one process per Session, full feature set, no forbidden flags. `--approval-mode` is passed explicitly from the global Approval mode ([omp-usage](contracts/omp-usage.md), Launch). Native commands limited to the absent set. |
| II. RPC wire contract | Pass | `message` field; wait for `session_settled` after `abort`; no literal `/btw`; approvals versus questions by the `Allow tool:` title; every dialog answered; slash commands checked against `available_commands_update`; v2 negotiated with an own chunk decoder (research 5). |
| III. Session and process lifecycle | Pass | No `--session-dir`; cwd is the worktree; reattach by `switch_session` with `get_state` verification (never `--resume`, FINDINGS item 17); main process joins a kill-on-close Job Object at start plus pid-and-start-time fallback; stdin close then `taskkill /T /F` (research 3, 4). |
| IV. Evidence before design | Pass, with named gaps | Every OMP behaviour used is probed (FINDINGS) or labelled unverified in research.md and contracts. Gaps are scheduled as first tasks: edit-diff source, signed-in detection, `koffi` in Electron, sandboxed preload. |
| V. Electron security baseline | Pass | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; main owns processes, files, git; typed allowlisted preload API ([ipc](contracts/ipc.md)); markdown through `rehype-sanitize`; no remote content; external links to the system browser. |
| Platform and Stack | Pass | Windows 11 only; process control isolated in `src/main/process/`; Electron + Vite + React, strict TypeScript. |
| Development Workflow | Pass | Spec Kit order; no automated tests; typecheck and build gate. |

No violations, so the Complexity Tracking table is empty.

## Project Structure

### Documentation (this feature)

```text
specs/001-core-session-workspace/
├── spec.md
├── plan.md              # this file
├── research.md          # decisions and what is verified
├── data-model.md        # stored files, derived data, state machine
├── quickstart.md        # how to run and verify each story
├── contracts/
│   ├── omp-usage.md     # how Refract uses OMP's RPC
│   └── ipc.md           # renderer to main API
├── checklists/requirements.md
└── tasks.md             # produced by /speckit.tasks
```

### Source code (repository root)

```text
package.json
electron.vite.config.ts
tsconfig.json  tsconfig.node.json  tsconfig.web.json
src/
├── shared/
│   ├── ipc.ts                 # request and event types (contracts/ipc.md)
│   ├── model.ts               # Repository, Session, TranscriptItem, PendingRequest (data-model.md)
│   └── frames.ts              # the subset of OMP frame types Refract reads
├── main/
│   ├── index.ts               # app lifecycle, window, ipc registration, notifications
│   ├── omp/
│   │   ├── OmpProcess.ts      # spawn, JSONL reader, chunk decoder, request correlation
│   │   ├── SessionAgent.ts    # per-Session controller: status, turns, queue, dialogs, restart
│   │   ├── transcript.ts      # frames and history to TranscriptItem
│   │   └── dialogs.ts         # extension_ui_request classification and answers
│   ├── process/
│   │   ├── jobObject.ts       # koffi Job Object (Windows only lives here)
│   │   └── pidRecords.ts      # processes.json and start-up reaping
│   ├── git/
│   │   ├── git.ts             # execFile helper
│   │   └── worktrees.ts       # create, remove, list branches, status, names
│   ├── store/
│   │   ├── registry.ts        # registry.json
│   │   ├── settings.ts        # settings.json
│   │   └── atomicJson.ts
│   ├── conversations.ts       # scan sessionDir, titles, previews
│   ├── readiness.ts           # git, omp version, signed in
│   └── memory.ts              # free-memory sampling and warning
├── preload/
│   └── index.ts               # contextBridge: window.refract
└── renderer/
    ├── index.html
    ├── main.tsx
    ├── state/                 # zustand stores fed by ipc events
    ├── features/
    │   ├── readiness/         # first-run checklist
    │   ├── sessions/          # list, new-session dialog, archive, delete
    │   ├── chat/              # transcript, tool rows, input, queue chips, request cards
    │   ├── status-bar/        # Approval mode switch, memory warning
    │   └── palette/           # not in this spec (issue #5)
    └── styles/                # CSS variables: dark and light themes, fonts
docs/spike/                    # probe scripts and findings (already present)
```

**Structure Decision**: one Electron project with three source roots (`main`, `preload`, `renderer`) and one shared types folder, following electron-vite's default layout. All Windows-specific code sits in `src/main/process/`. The `palette` folder is listed only to mark where issue #5 goes; it is not created in this feature.

## Design overview

- **Main owns state.** `SessionAgent` per Session holds status, transcript, queue, and pending requests; it is the only code that talks to an `OmpProcess`. The renderer subscribes to patches and calls typed requests.
- **One job, joined at start.** `jobObject.ts` creates the kill-on-close job once and assigns Refract's own main process to it before anything is spawned; every `omp` inherits it. `OmpProcess` only records the pid.
- **Reattach is always verified.** Every `switch_session` is followed by `get_state` and the data-model checks; a mismatch is a visible stopped state, never a silent empty chat.
- **Mode changes and restarts share one path.** Approval mode change, Recover, and Stop-agent-then-reopen all go through `SessionAgent.restart()`.
- **Queue is OMP's queue.** Chips render from `queue_update`; Send now is `remove_queued_message` then `steer`.
- **Untrusted text everywhere.** Assistant text, tool output, and file contents render through the sanitiser or as plain text; links open externally.

## Phase 1 re-check (post-design)

The data model, contracts, and quickstart introduced no new process, network access, or renderer capability beyond those in the Constitution Check. `koffi` is a native module loaded only in main. The one constitution rule that needed evidence, Job Object versus survivors (Principle III), is now proven (FINDINGS items 10 and 12).

## Amendment 2026-10-06: Remove a repository

**Summary**: closes a data-loss gap in the existing `repositories.remove` IPC method (spec.md FR-059, Clarifications 2026-10-06): removal is now blocked while the Repository still owns any Session (active or archived), gets a real entry point and confirmation dialog in the session list, and the registry layer itself refuses to drop a Repository out from under a Session record instead of silently cascading that drop.

**Files to change**:
- `src/main/store/registry.ts` -- `removeRepository` refuses (throws a new `RegistryError` code) while the Repository owns any Session, instead of filtering `sessions` as a side effect.
- `src/main/ipc/repositories.ts` -- the `REPOSITORIES_REMOVE` handler checks the Repository's own Session count (not just running status) and returns the new `has-sessions` error before ever calling `removeRepository`.
- `src/shared/ipc.ts` -- `IpcErrorCode` drops `session-running` (its one caller is this handler) and adds `has-sessions`.
- `src/preload/index.ts` -- no signature change; `repositories.remove` keeps its existing `(id: string) => Promise<Result<void>>` shape.
- `src/renderer/state/repositories-store.ts` -- `remove` changes from `Promise<void>` to `Promise<boolean>` (a success flag), following the existing `add` → `Repository | null` pattern, so a dialog can tell whether to close itself; it still notifies and leaves state untouched on failure.
- `src/renderer/features/sessions/SessionList.tsx` -- `RepositoryGroup`'s header gains a third control: a "…" `DropdownMenu` (same component, same `EllipsisVerticalIcon` trigger and accessible-name pattern as `SessionRow`'s own menu) holding one destructive item, **Remove repository…**.
- `src/renderer/features/sessions/RemoveRepositoryDialog.tsx` (new) -- the confirmation dialog, built on `AlertDialog` like `DeleteDialog.tsx`, with the two states from Clarifications 2026-10-06.
- `specs/001-core-session-workspace/contracts/ipc.md`, `data-model.md`, `quickstart.md` -- documentation of the above (already amended with this plan update).

**Contract change**: `repositories.remove(id)` now errors `has-sessions` (replacing `session-running`) whenever the Repository still owns one or more Sessions, counted regardless of status; it never again errors solely because a Session merely happens to be running while every other Session of that Repository is already gone.

**Dialog/menu design**: the repository header's new "…" menu holds exactly one item, "Remove repository…" (destructive styling, matching the session row's "Delete…"), opening `RemoveRepositoryDialog`. With Sessions present, the dialog states the active and archived counts and offers only a way to close it -- no destructive action is rendered at all, rather than a disabled one, so there is nothing for a screen reader or a stray Enter press to activate by mistake. With none, it names exactly what happens (the Refract entry goes, the folder on disk does not) and offers Cancel / Remove, mirroring `DeleteDialog`'s Cancel / Delete footer. Focus: on open, trapped in the dialog per the existing `AlertDialog` behaviour; on cancel, back to the "…" trigger that opened it; on a successful removal, to another repository group's header trigger if one remains, else to the readiness screen's own first control (the whole workspace unmounts once `hasRepositories` goes false, per `App.tsx`'s existing `showReadiness = !ready || !hasRepositories`, so no new wiring is needed for the last-repository case -- it already falls out of that existing reactive condition). On failure, `notify()` as every other store method already does, with the repository left exactly as it was.

**Constitution check (re-run)**:

| Principle | Status | How this amendment meets it |
|---|---|---|
| I. OMP is the engine | Pass | No change to how OMP is launched or driven; removal never touches an `OmpProcess`. |
| II. RPC wire contract | Pass | Not touched. |
| III. Session and process lifecycle | Pass | Removal is refused whenever a Session (hence a possible live process) still exists for the Repository, so no live or reattachable agent can ever be orphaned by this flow. |
| IV. Evidence before design | Pass | No new OMP-facing behaviour; nothing to probe. |
| V. Electron security baseline | Pass | The new IPC method shape is the same typed, allowlisted `Result<T>` pattern as every other method; the renderer still never touches the registry or the file system directly. |
| Platform and Stack | Pass | No new dependency, no new process. |
| Development Workflow | Pass | Verified by running the app (quickstart.md Story 1), not an automated suite. |

No violations; the Complexity Tracking table stays empty.

## Amendment 2026-10-19: Delete leftover-files summary and worktree-held preflight

**Summary**: closes issue #891 (p1): Delete used to dead-end on a full, generated-file worktree (a `node_modules` tree with paths over 260 characters) or one still held open by a terminal or File Explorer window. The Delete dialog now runs a background leftover-files summary (from `git status`) as soon as it opens (spec.md FR-029, Clarifications 2026-10-19); before the agent is stopped, Refract preflights the worktree for a holder (Restart Manager, then a safe rename probe) and refuses rather than dead-ending; and the worktree's own removal is now `std::fs::remove_dir_all` (gate round 1: reversed from an earlier hand-rolled walker) behind Refract's own containment check, instead of `git worktree remove --force`.

**Files to change**:
- `src-tauri/src/fs/remove_tree.rs` (new) -- the containment gate (lstat refuses a link, canonicalises once, requires a strict-descendant match against the canonical worktrees root) wrapping `std::fs::remove_dir_all`, which replaces `git worktree remove --force` for this worktree's own files: handle-relative opens so a junction/symlink is never followed, no `MAX_PATH` limit, read-only cleared automatically (gate round 1 on PR #1038: reversed from an earlier hand-rolled `symlink_metadata`-per-entry walker to std's own implementation).
- `src-tauri/src/git/worktree_holders.rs` (new) -- the holder preflight: Windows Restart Manager naming a program and pid holding an open file (excluding this Session's own recorded `omp` pids from `process/pid_records.rs`), then, only if Restart Manager finds nobody, the safe rename-the-folder-and-back probe.
- `src-tauri/src/ipc/sessions_lifecycle.rs` -- registers the new `sessions.deleteLeftoverSummary(id)` channel (the background walk the dialog calls on open) and wires the holder preflight into `sessions.delete` ahead of stopping the agent, surfacing a refusal as the new `worktree-held` error code; `remove_session_worktree`'s own signature is unchanged (#476).
- `src/shared/ipc.ts` -- `IpcErrorCode` gains `worktree-held`; the `sessions` interface gains `deleteLeftoverSummary(id: string): Promise<Result<LeftoverSummary>>`.
- `src/renderer/features/sessions/DeleteDialog.tsx` -- fetches `deleteLeftoverSummary` alongside the existing `deleteCheck`, following the same cancelled-guard `useEffect` pattern, and renders the leftover-folders/other-files list with a "Checking files…" loading state; the existing `role="alert"` error paragraph is reused verbatim for a `worktree-held` refusal, and the confirm button relabels from Delete to Retry (gate round 1, ui-architect-v3).
- `specs/001-core-session-workspace/contracts/ipc.md` -- documents the new `sessions.deleteLeftoverSummary` channel and the `worktree-held` error code (already amended with this plan update).

**Contract change**: `sessions.deleteLeftoverSummary(id)` is a new, separate read-only channel (`Promise<Result<LeftoverSummary>>`, `LeftoverSummary = { generatedFolders: { name: string; fileCount: number }[]; otherFiles: string[]; moreCount: number }`) from the existing git-based `sessions.deleteCheck`; `sessions.delete`'s signature is unchanged (`Promise<Result<void>>`) and gains one new possible error code, `worktree-held`, alongside its existing codes.

**Dialog design**: `DeleteDialog.tsx` starts the leftover-files walk the instant it opens, independently of the existing uncommitted/unpushed check, and shows "Checking files…" until it resolves; Delete stays enabled throughout regardless of either check's own state, per spec.md FR-029. A `worktree-held` refusal from confirming Delete surfaces through the dialog's existing error paragraph, naming the holding program when Restart Manager found one, or the generic "close it, then Retry" wording when only the rename probe caught it; nothing is removed and the Session keeps running, so Retry is simply clicking Delete again, with no new control.

**Constitution check (re-run)**:

| Principle | Status | How this amendment meets it |
|---|---|---|
| I. OMP is the engine | Pass | No change to how OMP is launched or driven; the holder preflight never reads or ends a process, only names one via Restart Manager. |
| II. RPC wire contract | Pass | Not touched. |
| III. Session and process lifecycle | Pass | The holder preflight runs before the agent is stopped, so a refusal always leaves the Session's agent running, never orphaned mid-stop. |
| IV. Evidence before design | Pass | Grilled against the dead-ending code paths (`worktree_delete.rs:406-409`, `:554-589`) before design, per the 2026-10-19 grill. |
| V. Electron security baseline | Pass | `deleteLeftoverSummary` is the same typed, allowlisted `Result<T>` channel shape as every other method; the renderer still never walks the file system itself. |
| Platform and Stack | Pass | No new dependency; both new modules are plain Rust using existing Windows APIs already in use elsewhere in `src-tauri`. |
| Development Workflow | Pass | Verified by running the app (quickstart.md Story 6), not an automated suite. |

No violations; the Complexity Tracking table stays empty.

## Amendment 2026-10-23: Open stopped Sessions without starting the agent

**Summary**: closes issue #1205. Showing a stopped Session (a Session-row click, Ctrl+click into a Split, a notification click, or restoring saved panes at Refract start) no longer starts its agent. Its current Conversation is read from OMP's saved session file and shown through the normal transcript, with no `omp` process; a quiet "Agent stopped" bar above the composer offers **Start agent**, and sending a message starts the agent, waits for ready, then sends (spec.md FR-103 to FR-107, Clarifications 2026-10-23). The bar can be hidden with a new `showAgentStoppedBar` setting (Settings > Sessions, or **Don't show again** on the bar); the history-only behaviour cannot.

**Evidence (read-only probe, 2026-10-23)**:
- `src-tauri/src/ipc/sessions_agent.rs:45-65` (`can_auto_start`) and `:383-407` (`attach_snapshot_decision`) start the agent on a passive open; the passive path returns `conversations::build_snapshot` (`:439-460`) without loading any history. All renderer passive paths funnel through `ChatPane.tsx`'s snapshot effect (`useSessionsStore.getState().open(sessionId)`, about line 511); `MessageInput.tsx` already sends with `open(sessionId, true)` (about line 515). The renderer mirror is `ChatPane.tsx:205` (`canAutoStartSession`).
- `src-tauri/src/ipc/conversations.rs:47-93` (`build_snapshot`) returns `agent.runtime_view()`, whose transcript only a live agent fills. TS shapes: `SessionSnapshot` at `src/shared/ipc.ts:224-236`, `SessionRuntimeView.transcript` at about `:200-220`.
- `src-tauri/src/omp/transcript.rs` `TranscriptState::from_history` (about `:1642-1708`) already builds `TranscriptItem`s from OMP message objects (roles `user`/`assistant`/`toolResult`, `toolCall` content parts).
- `Session.session_dir` and `Session.current_conversation` (`src-tauri/src/store/registry.rs:35-44`) locate the `.jsonl`; `conversations.rs`'s `read_conversation_file` already reads its `type: "title"` line and `type: "message"` records with a nested `message.role`, per `omp://session.md` "File Format".
- Not confirmed: the full record format on a real file (no session file was on the probe machine), including whether a file can hold more than one branch (`id`/`parentId`), a FINDINGS open item. Per constitution Principle IV this is the first task, and the result is recorded in `docs/spike/FINDINGS.md`.

**Files to change**:
- `src-tauri/src/session/saved_history.rs` (new) -- reads the current Conversation's `.jsonl` (bounded, line by line, malformed lines skipped, as `read_conversation_file` does), collects the `message` objects, and returns `TranscriptState::from_history(&messages)` items. A new module because `sessions_agent.rs` (582 lines) and `transcript.rs` (baseline 1,813) are at or over the 600-line cap (#806).
- `src-tauri/src/ipc/sessions_agent.rs` -- `attach_snapshot_decision` starts only on `force_start` (`userAction: true` or `sessions.recover`); `can_auto_start` stays for choosing the stop banner.
- `src-tauri/src/ipc/conversations.rs` -- `build_snapshot` injects the saved-history items into `runtime.transcript` when the agent stays stopped, and reports a missing or empty file the same way the reattach path does (FR-024).
- `src-tauri/src/session/start_queue.rs` -- reused unchanged for the explicit start; the queued send waits on its ready signal (no new queue).
- `src-tauri/src/store/agent_stopped_bar.rs` (new, beside `chat_width.rs`/`holiday_touches.rs`), `src-tauri/src/store/settings.rs`, `src-tauri/src/ipc/settings.rs` -- the `showAgentStoppedBar` field (default `true`, absent reads `true`) and `settings.setShowAgentStoppedBar`.
- `src/shared/model.ts`, `src/shared/ipc.ts` -- `Settings.showAgentStoppedBar`, the new setter channel; `pnpm check:parity` covers the Rust side.
- `src/renderer/features/chat/AgentStoppedBar.tsx` (new) -- the bar ("Agent stopped", **Start agent**, **Don't show again**), built from shared `components/ui` primitives; not a live region.
- `src/renderer/features/chat/ChatPane.tsx` -- mounts the bar, drops `canAutoStartSession`'s role in deciding the "Starting agent" notice (shown only while a start runs), and announces the start once. It is a cap-exempt offender (baseline 1,445), so it must not grow: extract a block to stay at or under the baseline.
- `src/renderer/features/chat/MessageInput.tsx` -- sending to a stopped Session keeps the draft until the agent is ready, then sends (already `open(sessionId, true)`).
- `src/renderer/features/settings/SessionsSection.tsx` (new), `SettingsScreen.tsx`, `src/renderer/state/view-store.ts` -- the Settings > Sessions section and its `SettingsSectionId`.
- `specs/001-core-session-workspace/contracts/ipc.md`, `data-model.md`, `quickstart.md` -- already amended with this plan update.

**Contract change**: `sessions.open(id, userAction?)` keeps its signature and `SessionSnapshot` shape; a passive call never starts the agent and, for a stopped Session, fills `runtime.transcript` from the saved file. New `settings.setShowAgentStoppedBar(value: boolean): Promise<Result<Settings>>`; `Settings` gains `showAgentStoppedBar: boolean`.

**Constitution check (re-run)**:

| Principle | Status | How this amendment meets it |
|---|---|---|
| I. OMP is the engine | Pass | Reading the saved file is a read-only display of a stopped Session; no behaviour OMP exposes over RPC is reimplemented, because there is no process to ask. Once the agent starts, `get_messages` stays the source of truth. |
| II. RPC wire contract | Pass | Not touched; the queued send still waits for ready before `prompt`. |
| III. Session and process lifecycle | Pass | Fewer processes: no `omp` starts on a passive open. The explicit start uses the existing `switch_session` reattach and its verification unchanged. |
| IV. Evidence before design | Pass, with a gate | The session-file record format is confirmed on a real file and recorded in `docs/spike/FINDINGS.md` before the reader is built (first task of tasks.md Phase 78). |
| V. Tauri security baseline | Pass | One new typed, allowlisted `Result<T>` setter; the renderer never reads the file system. |
| Platform and Stack | Pass | No new dependency. |
| Development Workflow | Pass | Verified by running the app with the fake-omp harness (`scripts/verify-tauri.mjs`), no new tests (prototyping phase). |

No violations; the Complexity Tracking table stays empty.

## Amendment 2026-12-04: Auto-prewalk switch and styled notice rows

**Summary**: closes issue #2563 (Decided Stuart 2026-12-04, three rounds; spec.md FR-590 to FR-603, SC-130 to SC-134, acceptance scenarios 66 to 69, Clarifications 2026-12-04). Settings > Models gets an **Auto-prewalk** Off / Suggest / On control (default **On**) writing OMP's `prewalk.auto`; the forced-off overrides go; OMP's `source: "prewalk"` notices are kept in the transcript and drawn as styled rows with role chips. In Suggest mode the `suggested` row asks "I feel this should be planned out first then implemented. Would you like me to do that?" through a new shared inline Yes/No row (`BinaryAskRow`, the simple binary ask): **Yes** stops the turn, arms prewalk and resends the prompt; **No** dismisses.

**Evidence (read on `8c6a64fee`)**:
- `src-tauri/src/omp/token_guard/values.rs`: `KEYS` has no `prewalk.auto`; `write_key` writes `prewalk.auto: off` after `prewalk.enabled` is set false (about lines 419-421). `overlay.rs` `render` does the same for the legacy overlay (about lines 83-84).
- `src-tauri/src/omp/transcript.rs`: `apply_frame_items` turns every `notice` frame into a sourceless item through `push_notice(..., None)`; `NoticeSource` has only `Extension`; `src/shared/model.ts` mirrors it.
- `src-tauri/src/session/prewalk.rs` reads `source: prewalk` notices only for the pill state; it does not shape the transcript and stays unchanged.
- `token_guard/migrate.rs` already has a marker-flag catch-up for `providers.cacheRetention` (#2209); this reuses its pattern.
- `src/shared/tokenGuard.ts` rows feed Settings > Advanced; the Advisor model is outside them with its own row (`AdvisorModelRow.tsx`). Auto-prewalk follows that shape. `prewalk.enabled` ("Start Sessions with prewalk") stays an Advanced row.
- OMP 19.4.1 binary strings give the five notice shapes (contracts/ipc.md, Auto-prewalk).
- Arm path for **Yes** (read on `9cd0866eb`): `features/sessions/prewalkActions.ts` `setPrewalk(sessionId, true)` sends OMP's `/prewalk` through `chat.send`; the Prewalk pill's `applyChoice` in `GoalPrewalkMenu.model.ts` calls it only when the state is not already `armed`, and `goalPrewalkItems` holds the blocked reasons (agent stopped, a goal exists). `chat.stop` plus `restoreQueuedMessages` in `restoreQueue.ts` is what the Stop button does. `TurnErrorRow.tsx` is the precedent for resending a prompt: it finds the preceding `user` item, resends text only, refuses attachments, and reads `status === 'working'` from the sessions store.
- No shared binary-choice row exists in `src/renderer/components/` (`AskChoiceGroup` and `AskFormFooter` serve the multi-option ask card). The repo has no jsdom, so component tests render to a string and the click and focus rules live in pure helpers, as `AskChoiceGroup.test.ts` does.

**Files to change**:
- Rust group: `omp/token_guard/values.rs`, `overlay.rs`, `migrate.rs`, `omp/transcript.rs` (a small mapping helper in a new `omp/transcript/` file if the size gate demands it), and their test files.
- Renderer group: `src/shared/model.ts`, `frames.ts`, `tokenGuard.ts`, new `src/shared/prewalkNotice.ts`; the Settings > Advanced changed-rows helper; new `PrewalkAutoRow.tsx` beside `AdvisorModelRow.tsx` and one line in `ModelRolesSection.tsx`; new `PrewalkNoticeRow.tsx` in `features/chat/` and one dispatch line in `NoticeRow.tsx`. For the binary ask: new `src/renderer/components/BinaryAskRow.tsx` (and its test), a small answers store in `src/renderer/state/` keyed by Session and item id, new `features/chat/prewalkSuggestAsk.ts` (the disabled-reason order, the resendable prompt, and the stop, arm, resend sequence) with its test, `PrewalkNoticeRow.tsx` rendering `suggested` through `BinaryAskRow`, and a `docs/design/components.md` entry.
- `contracts/ipc.md`: new "Auto-prewalk" section.

**Contract change**: no new request. `tokenGuard.get/set/reset` carry the string key `prewalk.auto`; transcript notice items may carry `source: "prewalk"`. **Yes** reuses `chat.stop` and `chat.send` only (contracts/ipc.md, Auto-prewalk).

**Constitution check**:

| Principle | Status | How this amendment meets it |
|---|---|---|
| I. OMP is the engine | Pass | The judge and the arm stay OMP's; Refract only writes the config key and draws OMP's own notice. |
| II. RPC wire contract | Pass | Reads the documented `notice` frame fields `message`, `level` and `source`; unrecognised text has a raw-text fallback. |
| IV. Evidence before design | Pass | The five shapes come from the OMP 19.4.1 binary strings; the live check re-reads them. |
| V. Tauri security baseline | Pass | The renderer never writes OMP's config directly; `source` is mapped from one exact value, never forwarded as-is. |
| Platform and Stack | Pass | No new dependency. |
| Development Workflow | Pass | Verified by running the app (quickstart), with focused unit tests for the parser and the catch-up. |

No violations; the Complexity Tracking table stays empty.

## Amendment 2026-12-04: Director mode (issue #2672, epic #2671)

**Summary**: adds a `director` Working mode, `/director`, a Strict setting and the `director`, `manager` and `staff` model roles (spec.md FR-680 to FR-699, SC-170 to SC-175, Clarifications 2026-12-04). The Director's read-only limit is a launch `--tools` allow-list, so write and shell tools are absent from its tool list; the prompt instruction only steers (FR-683, FR-684). Staff are `task` subagents. Managers (#2673), the shared checklist (#2674) and persona names (#2675) are separate issues and get seams only (FR-693 to FR-695).

**Evidence (read-only probe, 2026-12-04)**:
- Plan mode is prompt plus overlay: `src-tauri/src/session/working_mode/mod.rs:16` (`PLAN_INSTRUCTION`), `:20-28` (`WorkingMode`), `src-tauri/src/omp/plan_overlay.rs` (`tools.approval` deny/prompt in a launch `--config` file), `src-tauri/src/omp/process_args.rs` (`plan_mode` in `OmpProcessOptions`, a plan launch without its overlay fails), ADR `docs/adr/0015-plan-mode-is-an-approval-policy.md`.
- No tool-list restriction exists. `refract_ask` removes native `ask` with an overlay `ask.enabled: false` (`src-tauri/src/agent_tools/overlay.rs`, ADR 0012, which names `--tools` as the fallback). `--no-tools` is used only by `src-tauri/src/session/subagents_synthesis.rs:529`. `omp --help` (19.4.1) lists `--tools <names>`, and the built-in names `read`, `edit`, `write`, `bash`, `grep`, `find`, `ast_grep`, `ast_edit`, `eval`, `task`, `wait`, `todo`, `web_search`, `debug`, `lsp`.
- Host tools are registered by `agent_tools::tools_for` (`src-tauri/src/agent_tools/mod.rs`), through the Refract tool bridge rather than omp's built-in set, so an allow-list of built-ins does not remove them (to be confirmed by T1720 on a real launch).
- Roles: `MODEL_ROLE_IDS` (`src-tauri/src/ipc/model_roles.rs:16-33`), `ModelRoleId`, `CHAT_MODEL_ROLES`, `ROLE_CATALOG_KIND` (`src/shared/model.ts:150-202`), `CHAT_ROLE_DESCRIPTORS` and groups in `src/renderer/features/settings/ModelRolesSection.tsx`. The Plan role swap lives in `src-tauri/src/session/model/plan_role.rs` and `session/pending_selection.rs` (`Target::Role`).
- Commands: `NATIVE_RESERVED_COMMANDS` and `NATIVE_BUILT_COMMANDS` in `src-tauri/src/session/agent/commands.rs:53-95`; slash dispatch in `src-tauri/src/ipc/chat.rs:279`. Mode IPC: `src-tauri/src/ipc/working_mode.rs`, `src/tauri-bridge/index.ts:402`, `src/renderer/features/chat/WorkingModeMenu.tsx`.
- Not confirmed (gates for T1720): (1) `--tools` exact name set and that the Refract host tools survive it; (2) whether `--tools` also limits `task` subagents (FR-686); (3) that `omp config` accepts `modelRoles.director|manager|staff` (FR-691); (4) whether `/director` can restart `omp` through the existing `relaunch_if_stale` seam.

**Files to change**:
- `src-tauri/src/omp/director_tools.rs` (new) -- `ToolProfile` and the pure `allow_list(profile)`; the single place Managers later extend (FR-693).
- `src-tauri/src/omp/process_args.rs` -- `OmpProcessOptions.tool_profile`; adds `--tools <list>`; a failed build fails the launch. The file is near the 600-line cap, so the new code lives in `director_tools.rs`.
- `src-tauri/src/omp/director_overlay.rs` (new; required, FINDINGS item 69: per-name `deny` for the developer's `mcp__` tools, minus `directorMcpAllow`; FR-687).
- `src-tauri/src/session/working_mode/mod.rs`, `working_mode/store.rs`, `working_mode/director.rs` (new: the instruction, `profile_for(mode, strict)`, the staleness test) -- the `Director` variant, hidden instruction, profile-based `relaunch_if_stale`, Away round trip (FR-680, FR-682, FR-683, FR-696, FR-697). `mod.rs` is 403 lines; new logic goes to the new file.
- `src-tauri/src/session/agent/launch.rs` -- passes `tool_profile` from the mode and `directorStrict` at both launch sites (as `plan_for_launch` already is).
- `src-tauri/src/session/model/plan_role.rs` -- the Plan swap helper is generalised to a role-for-mode swap so `director` reuses it (FR-690); no second copy.
- `src-tauri/src/session/agent/commands.rs`, `src-tauri/src/ipc/chat.rs` (or a new `ipc/director_command.rs`) -- `/director` (FR-681).
- `src-tauri/src/ipc/model_roles.rs`, `src/shared/model.ts` -- three new ids, all `chat` (FR-689).
- `src-tauri/src/store/settings.rs` (+ a `director_strict.rs` beside `mcp_policy.rs`), `src-tauri/src/ipc/settings.rs`, `src/shared/model.ts` -- `directorStrict`, `settings.setDirectorStrict`.
- `src/shared/workingMode.ts`, `src/tauri-bridge/index.ts` -- `'director'`.
- `src/renderer/features/chat/WorkingModeMenu.tsx` (+ a mode chip), `src/renderer/features/settings/ModelRolesSection.tsx`, `src/renderer/features/settings/SessionsSection.tsx` -- picker item, Director group, Strict switch (FR-689, FR-698). Built from shared `components/ui` primitives; no new one-off control.
- `CONTEXT.md`, a new ADR (`docs/adr/`), `specs/001-core-session-workspace/contracts/ipc.md`, `quickstart.md` -- FR-699 and this amendment.

**Contract change**: see `contracts/ipc.md` "Director mode". `WorkingMode` gains `'director'`, `ModelRoleId` gains three ids, `Settings` gains `directorStrict`, one new setter, one new native command; no new event.

**Constitution check (re-run)**:

| Principle | Status | How this amendment meets it |
|---|---|---|
| I. OMP is the engine | Pass, with a gate | The tool limit is omp's own `--tools` flag; Refract does not re-implement tool dispatch. T1720 confirms the flag's behaviour. |
| II. RPC wire contract | Pass | No RPC change; the restart reuses the existing launch path. |
| III. Session and process lifecycle | Pass | One restart per mode change, after the turn settles; a failed list build starts no process. |
| IV. Evidence before design | Pass, with a gate | T1720 (spec gate) probes `--tools`, subagent reach and role keys on a real omp before any build, recorded in `docs/spike/FINDINGS.md`. |
| V. Tauri security baseline | Pass | One typed, allowlisted setter; the role id list is checked at the IPC boundary. |
| Platform and Stack | Pass | No new dependency. |
| Development Workflow | Pass | Rust unit tests for `allow_list` and `profile_for`; verified in the running app (SC-170 to SC-175). |

## Amendment 2026-12-04: Managers as child Sessions (issue #2673, epic #2671)

**Summary**: a Director creates Manager child Sessions (FR-700 to FR-719, SC-194 to SC-199). A Manager is an ordinary child Session made by `refract_create_session` and marked `manager: true`; it launches with the `ToolProfile::Manager` variant #2672 reserved (FR-693), cannot create Sessions, cannot ask the developer, and its composer takes side questions only with **Tell the Director** as the way to instruct (FR-712 to FR-715). Checklist ownership (#2674) and persona names (#2675) are separate.

**Evidence (read-only, 2026-12-04)**:
- Child creation: `agent_tools/sessions_create.rs` (`create_with`, `check_tree`, `commit_create`, `Host::start(id, role, turn)`, `MAX_LIVE_SESSIONS = 6`), `agent_tools/tree_gate.rs` (one gate per Project), `store/session_tree.rs` (`MAX_DEPTH = 3`, `MAX_LIVE_CHILDREN = 4`, `validate_parent`), `store/registry.rs` (`Session.parent_session_id`, no role or tier marker).
- Tools: `agent_tools/mod.rs` (`ToolAccess { role, depth }` is `Root` at every depth; `tools_for` lists the same host tools for all), `sessions_send.rs` (`plan_send`, `send`, `envelope::wrap`, refuses a stopped target).
- Composer: `MessageInput.tsx:274-399` (`sendOnce`, `/btw` route into `useSideChatStore.ask`), `state/side-chat-store.ts`, `session/side_chat.rs`, `ipc/side_chat.rs`. Confirmed by T1751 (FINDINGS item 72, omp 19.4.1): omp accepts `set_host_tools` without `refract_ask` and then drops the tool, and a Manager `--tools` launch lists the same built-ins as the Director's; the rest is the T1720 result.

**Files to change**:
- `src-tauri/src/omp/director_tools.rs`: `ToolProfile::Manager` and its `allow_list` entry (FR-706).
- `src-tauri/src/store/registry.rs`, `store/settings.rs`, `ipc/settings.rs`: `Session.manager`, `useManagers`, `settings.setUseManagers` (FR-700, FR-701).
- `src-tauri/src/agent_tools/sessions_create.rs` (+ tests), `agent_tools/mod.rs`, `agent_tools/router.rs`: `manager` argument, `not_director`, `managers_off`, `manager_cannot_create`, `manager_cannot_ask`, the `manager` flag on `ToolAccess` (FR-702 to FR-705, FR-710).
- `src-tauri/src/session/agent/launch.rs`, `session/working_mode/director.rs` and a new `working_mode/manager.rs`: profile from the row, Director and Manager instructions (FR-707, FR-709). `mod.rs` of working mode is near the 600-line cap, so new code lives in the new file.
- `src-tauri/src/ipc/` (new `sessions_tell_director.rs`), `agent_tools/envelope.rs`: `sessions.tellDirector` and a user envelope (FR-715).
- `src/shared/ipc.ts`, `src/tauri-bridge/index.ts`, `src/renderer/state/settings-store.ts`, `features/settings/SessionsSection.tsx`: contract and the **Use Managers** switch.
- `src/renderer/features/chat/` (a new composer-mode module and hook beside `MessageInput.tsx`, which stays under the cap), `side-chat-store.ts`, the Session list and header: side-question mode, label, **Tell the Director**, inline block, **Manager** badge (FR-712 to FR-717).
- `CONTEXT.md`, the Director ADR, `contracts/ipc.md`, `quickstart.md`, `docs/PLAN.md` (FR-719).

**Contract change**: see `contracts/ipc.md` "Managers". `settings.setUseManagers` and `sessions.tellDirector` are new; the Session summary gains `manager`; `refract_create_session` gains `manager`; no new event.

**Constitution check (re-run)**:

| Principle | Status | How this amendment meets it |
|---|---|---|
| I. OMP is the engine | Pass | The tool limit is omp's `--tools` (FR-706); child Sessions and messages use the existing tools; no tool dispatch is re-implemented. |
| II. RPC wire contract | Pass | No RPC change; a Manager launch reuses the Director's launch path. |
| III. Session and process lifecycle | Pass | Depth and limits are enforced in Rust under the existing per-Project gate; `tellDirector` never starts a stopped Session. |
| IV. Evidence before design | Pass | T1751 confirmed the Manager launch and the missing question tool on a real omp (FINDINGS item 72). |
| V. Tauri security baseline | Pass | Two typed, allowlisted commands; the Director id comes from the registry row, never from the renderer. |
| Platform and Stack | Pass | No new dependency. |
| Development Workflow | Pass | Rust unit tests for the depth rule, the gates and the envelope; renderer tests for the mode switch; verified in the running app (SC-194 to SC-199). |

No violations; the Complexity Tracking table stays empty.

## Amendment 2026-12-03: Checklist owner avatars, a computed Next badge and a Mine filter

**Summary**: closes issue #2642 (epic #2226, p0). Every Checklist row shows who owns the step, the renderer works out the one **Next** step instead of waiting for the agent to set it, and a **Mine** view lists the steps that are the developer's (spec.md FR-620 to FR-633, Clarifications 2026-12-03 Checklist owner avatars). Stuart's three grilled decisions are fixed; the rest of the spec text is marked INFERENCE and is for him to veto.

**Evidence (read at `origin/main` 3c7a64b29, 2026-12-05, after #2559 landed as PR #2689)**:
- `src-tauri/src/checklist/model.rs:44-50,66-70` has `ItemStatus::Next` and `ItemOwner { Agent, Human, Either }`; nothing derives Next. No Rust change is needed for Next, so `model.rs` and the file schema stay as they are.
- `ChecklistRow.tsx:56` sets `aria-current` from `status === 'next'`; `checklist-status.ts:19` gives `next` the icon, colour and a visible word. Both change to follow the computed Next.
- `item-controls.ts:18` is the only place `owner` is read in the renderer (it gates **Do it**).
- `UserAvatar.tsx:26` is `aria-hidden`, so the owner name goes on a wrapper with `role="img"`. `Transcript.tsx:165-166` takes the name and image from `useRepositoryUserName` (a private function at `Transcript.tsx:62`, so T1640 moves it to `features/chat/useRepositoryUserName.ts` for both callers) and `useRepositoryAvatarUrl`; `UserMessageRow.tsx:137` shows the pattern. `components/ui/avatar.tsx:73` already has `AvatarGroup`, used for the overlapped Either pair. No agent avatar exists yet (#2683 is your own avatar, #2510 names the Personal Agent), hence the bot-icon fallback.
- `ChecklistView` is `'todo' | 'all' | 'graph'` in `src/shared/checklistView.ts:2`, `store/checklist_view.rs:9` and `ipc/settings_checklist_view.rs:18`; an unknown stored value already falls back to `todo` (`store/checklist_view.rs:29-33`). `checklist-view.ts` holds `visibleItems` and `isHiddenByView`; `ChecklistPanel.tsx:194` builds `FilterTabs` from `VIEW_TABS` (lines 23-27).

**Design**:
- **Pure Next function** `computeNextId(items): string | null` in a new `checklist-next.ts` beside `checklist-dependencies.ts`: it takes the ids in dependency order (`dependencyOrder` in `src/renderer/lib/dependency-order.ts`, merged by #2559), skips complete, `in_progress` and `blocked` steps and any step with an incomplete dependency, and returns the first `next` step if any qualify (the agent override), else the first `upcoming`. A loop in the data is not followed (the existing cycle guard). `ChecklistPanel` calls it once per snapshot and passes `nextId` to the rows and the graph.
- **Row**: a new `ChecklistRow` prop `isNext` replaces `status === 'next'` for `aria-current` and for the badge; a stored `next` step that is not the badge holder renders as Upcoming through a small `displayStatus(item, nextId)` in `checklist-status.ts`, so the status glyph map keeps its five entries.
- **Owner avatar**: new feature-local `OwnerAvatar.tsx` (`owner`, `userName`, `userAvatarUrl`, `agentName`), the single place that maps owner to avatar and name; the panel resolves the user name and image once with the same two hooks the transcript uses and passes them down. Built from `UserAvatar` and `AvatarGroup`, not a new avatar (ADR 0003).
- **Mine**: `'mine'` added to the TypeScript type, the Rust enum (`#[serde(rename_all = "kebab-case")]` already writes it as `mine`) and the `parse_str` and IPC error text; `visibleItems` and `isHiddenByView` handle it; `ChecklistPanel` adds the tab and the empty message.
- **Graph**: `DependencyGraph` gains an optional `nextId`, which marks that node with a "Next" text marker and ", next" in its accessible name. No layout change.
- **Agent text**: one sentence added to `agent_tools/checklist_schema.rs` `description()`, inside the cap its test enforces.

**Overlap with #2643, #2558 and #2559 (same Checklist files)**:

| Issue | Files shared with this lane | Order and ownership |
| --- | --- | --- |
| #2559 (dependency order, parallel bracket) | `checklist-dependencies.ts`, `ChecklistPanel.tsx`, `ChecklistRow.tsx`, `DependencyGraph.tsx` (`layoutLayers`) | Landed first (PR #2689); it owns the dependency-order helper `src/renderer/lib/dependency-order.ts`, and `checklist-order.ts` builds the list segments from it. T1630 re-read it on 2026-12-05 and this lane uses it as is: no second ordering. |
| #2558 (graph nodes, cards, hover) | `DependencyGraph.tsx`, `ChecklistPanel.tsx` | Needs #2559. Owns node layout and the status text; this lane adds only the `nextId` prop and marker (T1642), so whichever of the two lands second rebases that one hunk. |
| #2643 (time boxes, due, overdue, bell) | `ChecklistRow.tsx`, `checklist-status.ts`, `checklist-view.ts`, `ChecklistPanel.tsx`, `model.rs` | #2643 adds row chips and fields to `model.rs`; this lane does not touch `model.rs`. Both add props to `ChecklistRow` and sort rules to the list: the order is a merge task, not a design change. Overdue sorting (#2643) applies to the list order and Next is computed over dependency order, so an overdue step above a dependency still never takes the badge ahead of it. |

If any of the three lands first, T1630 re-reads the changed files and the line cites above before coding, and the later PR carries the rebase. Files near their size cap: `ChecklistRow.tsx` and `ChecklistPanel.tsx` stay under 600 lines (new code goes in the two new files).

**Constitution check (this amendment)**: I. no new dependency; II. one new pure function with tests, `OwnerAvatar` built from shared parts; III. text plus icon, never colour alone; IV. `role="img"` wrapper because `UserAvatar` is `aria-hidden`; V. no new IPC, only a wider enum on an existing typed setter. No violations.

## Amendment 2026-12-04: Message actions on the chat log (issue #2536)

Reuses the Conversation tree backend; no new IPC request and no Rust unless T1540 disproves the ordinal match (FR-580). Files:

- `src/renderer/features/chat/ConversationTreeDialog.tsx` (about 48-115 rewind, fork, summarise; 215-236 confirmation): logic moves to a new `useConversationActions.ts`, the confirmation to a new `RewindConfirmDialog.tsx`; the tree dialog uses both (T1543, T1544, T1547).
- new `messageEntry.ts`: matches a transcript row to its tree entry by position on the leaf's branch (T1540, T1542). The ids in `TranscriptItem` are `h<index>` or live message ids (`omp/transcript.rs:1593`), so they cannot be used directly.
- `MessageMenu.tsx`, `TranscriptMenu.tsx`, `UserMessageRow.tsx`, `AgentMessageRow.tsx`: extend the existing hover control with the actions, using `IconButton`, `actionMenuItem` and the shared dialog per ADR 0003 (T1548 to T1553).
- `conversationTree.ts`: `NOT_IDLE_TREE_REASON`, `FILES_NOT_CHANGED`, `composerTextAfterRewind`, `treeActionMessage` are reused unchanged.

IPC and contracts: unchanged (`conversations.rewind`, `conversations.fork`, `conversations.tree`); `contracts/ipc.md` gets a one-line note. `data-model.md` changes only if T1541 adds `entryId`. Verified live on a scratch build (T1556).

## Amendment 2026-12-04: Checklist dependency order, step numbers and "Can run in parallel" brackets

**Summary**: closes issue #2559 (epic #2226, p0). It owns the one helper that decides dependency layers, list order and parallel groups; the lists use it now, and #2642 (Next, **Mine**), #2643 (time headings) and #2558 (graph) are written against the API below (spec.md FR-660 to FR-678, Clarifications 2026-12-04 Checklist dependency order). Stuart's five grilled decisions are fixed; the rest is marked INFERENCE and is for him to veto. Renderer only: no Rust, IPC, file or data-model change.

**Evidence (read at `origin/main` 55842d46d, 2026-12-04)**:
- `components/DependencyGraph.tsx:14-29` holds `layoutLayers` (longest path from a root, with a loop guard). `:66` is its only non-test caller, `DependencyGraph.test.ts:4` the only other. The graph's nodes show `#id`; `:125-143` positions them absolutely, so a group wrapper needs a positioned box.
- `checklist-view.ts` filters (`visibleItems`, `isHiddenByView`) and does not sort; `ChecklistPanel.tsx:37-61` maps `visibleItems(...)` to `ChecklistRow` in creation order inside one `<ol key={checklist.id}>`.
- `ChecklistRow.tsx:51-119` renders no number; the text span is `text-muted-foreground` when complete (`:86`); the row memo (`:124-136`) compares `item.rev`, pending, refusal, `onTick`, ids, `agentRunning` and `waitingOn`, so a bracket must be a wrapper around rows, never a row prop.
- `checklist-dependencies.ts` has `waitingOn`, `blockedBy`, `wouldCycle` and `highlightFor` but no order. `DependencyNode` there needs `status`; the new module needs only `{ id, dependsOn? }`.
- `src/renderer/lib/` already holds the pure shared helpers; `components/` must not import `features/`, which is why the helper is not placed beside `checklist-dependencies.ts`.

**Design: exported API of `src/renderer/lib/dependency-order.ts`** (the contract #2642, #2643 and #2558 use):

```ts
export interface OrderNode { id: string; dependsOn?: readonly string[] }
export interface ParallelGroup { layer: number; ids: readonly string[] }

/** Longest path from a root for every id; an unknown dependency is ignored and a loop still ends. */
export function dependencyLayers(items: readonly OrderNode[]): Map<string, number>
/** Ids per layer, in the order given inside a layer. Moved from DependencyGraph.tsx, behaviour unchanged. */
export function layoutLayers(items: readonly OrderNode[]): string[][]
/** Every item once, dependencies first: sorted by (effective rank, layer, creation index). */
export function dependencyOrder<T extends OrderNode>(items: readonly T[], rank?: (item: T) => number): T[]
/** Runs of two or more adjacent `shown` items in one layer and one break key; none when no item in `all` has a dependency. */
export function parallelGroups<T extends OrderNode>(all: readonly T[], shown: readonly T[], breakKey?: (item: T) => string): ParallelGroup[]
/** "Can run in parallel: #i5, #i6": the only builder of the group's accessible name and text line. */
export function parallelGroupName(ids: readonly string[]): string
```

| Consumer | Calls | Notes |
| --- | --- | --- |
| #2559 lists | `dependencyOrder(items)`, then `parallelGroups(items, shown)` through `checklist-order.ts` | `listSegments(items, view)` returns rows and groups once per snapshot |
| #2559 graph | `layoutLayers`, `parallelGroups(items, items)`, `parallelGroupName` | group wrapper and one text line per group only |
| #2642 Next and **Mine** | `dependencyOrder(items)`, no `rank`, over the whole checklist | replaces the helper it was told to wait for (its T1630) |
| #2643 time headings | `dependencyOrder(items, headingIndex)` and `parallelGroups(all, shown, headingName)` | the effective-rank lift is its "earliest group among itself and dependents" rule; it writes no ordering of its own |
| #2558 columns and cards | `layoutLayers`, `parallelGroups`, `parallelGroupName` | one card per group; the highlight code stays its own |

**Algorithm**: layers come from the existing longest-path walk (memoised, `trail` guard). `dependencyOrder` computes each step's effective rank in one pass from the deepest layer upwards (the lowest rank among itself and its dependents; with no `rank` every rank is 0) and sorts by (effective rank, layer, index), which is stable. Because a dependent is in a later layer and has an effective rank no lower than its dependency's, a dependency is always first. `parallelGroups` returns early when no item in `all` has a known dependency, then cuts `shown` into runs of equal layer and break key and keeps the runs of two or more.

**Design: list, row and graph**:
- `checklist-order.ts` (feature-local, new): `listSegments(items, view)` takes `visibleItems(items, view)` for the filter, orders the whole checklist with `dependencyOrder`, keeps the shown rows in that order and returns `({ kind: 'row', item } | { kind: 'group', ids, items })[]`. `ChecklistPanel` calls it in one `useMemo` per snapshot and maps segments to `ChecklistRow` or `ParallelBracket` around rows.
- `ParallelBracket` (new shared component in `components/`): props `ids`, `children`; renders a rail, the words **Can run in parallel** with an icon, and `role="group"` with `aria-label={parallelGroupName(ids)}`. In the list it is the content of an `<li>` that holds a nested `<ol role="group">`, so `<ol>` keeps only `<li>` children; the live check (T1706) reads the accessibility tree and, if a screen reader reads the extra list level badly, drops the outer `<li>` role to `none`. Everything is built from tokens (`check:literal-colours`).
- `ChecklistRow`: shows `#iN` in a small muted token before the text, adds it to the checkbox's `aria-labelledby` (number, then text), and gives a complete row the success-tone check with the existing muted text. The row's props and memo do not change, so no bracket or order state enters it.
- `DependencyGraph`: imports `layoutLayers` from the helper; a group's nodes are positioned inside one absolutely placed `ParallelBracket`-styled box (rail, `role="group"`, name from `parallelGroupName`); `dependencyLines` gains one `parallelGroupName` line per group. #2558 restyles nodes and cards on top of it.

**Order rule and the alternative**: layer first, creation order inside a layer. It makes the list equal the graph read column by column, and a parallel run always contiguous. The lowest-ready-number rule keeps the list nearer creation order, but a root created after a dependent (`[i1, i2 waits on i1, i3]`) would split layer 0 around `i2` and the bracket would miss a pair that can run together. Stuart's wording ("keep creation order otherwise") fits both; this is the one point to veto.

**Overlap with #2642, #2643 and #2558 (same Checklist files)**:

| Issue | Files shared with this lane | Order and ownership |
| --- | --- | --- |
| #2642 (owners, Next, Mine) | `ChecklistPanel.tsx`, `ChecklistRow.tsx`, `checklist-view.ts`, `DependencyGraph.tsx` | This lane lands first and owns `dependency-order.ts`; #2642's T1630 re-reads it and uses the API above as is. Both add row props and panel code: a merge task, not a design change. |
| #2643 (time boxes, headings) | `ChecklistPanel.tsx`, `ChecklistRow.tsx`, `checklist-view.ts` | Replaces its own ordering function by `dependencyOrder(items, headingIndex)`; its brackets use `breakKey`. Its note that Next is computed on the stored order, not the display order, still holds (Next calls `dependencyOrder` with no `rank`). |
| #2558 (graph) | `DependencyGraph.tsx`, `ChecklistPanel.tsx` | Needs this lane. Owns node layout, status icons, highlight and the cards; this lane adds only the import move, the group wrapper and the text lines (T1701). Whichever lands second rebases that hunk. |

Files near their cap: `ChecklistPanel.tsx` (195 lines) and `ChecklistRow.tsx` (136) stay under 600; new code goes in `dependency-order.ts`, `checklist-order.ts` and `ParallelBracket.tsx`. Not in the spec 139 or 140 width rules: the bracket label is checked at 240, 320 and 380 px (T1706).

**Constitution check (this amendment)**: I. no new dependency; II. one pure helper with tests, a shared bracket component; III. rail, icon and words, never colour alone; IV. group role and name, DOM order equal to visual order, no new tab stop; V. no IPC, file or Rust change. No violations.
## Amendment 2026-12-04: One checklist per Session tree (issue #2674, epic #2671)

**Summary**: a Director tree shares one Checklist kept in the Director's Session file; Managers read it and change only the steps assigned to them, Staff cannot change it, and the developer ticks from any Session. Spec: FR-720 to FR-739, SC-182 to SC-187, scenarios 80 to 83; tasks: Phase 233 (T1780 to T1809). Docs only until the build starts.

**Evidence (read at `origin/feat/2672-director` 454240ab5, 2026-12-04)**:
- `checklist/store.rs` holds one lock per Session id across load, apply, write and swap; `agent_tools/checklist_tool.rs` takes the Session from `host.caller_id()`. Resolving the home id before the lock is the whole routing change; no new lock is needed.
- `checklist/agent_ops.rs` `apply_agent` is all-or-none on a clone and `check_conflicts` is per step (`item.rev > min(baseRev, issued_seen_rev)`). Role scoping is a pre-check in front of it, so no rule in `apply_agent` is copied.
- `Checklist.agent_seen_rev` and `issued_seen_rev` (`model.rs:168-169`) are single cursors, `SendRecord` and `PendingComplete` (`model.rs:200`) have no Session id, and `events::emit_checklist_update` sends one event for one Session id (callers: `agent_tools/checklist_tool.rs:454`, `ipc/checklist.rs:168`, `session/agent/checklist_pending.rs:173`): all three assume one Session per list and are the real cost of this story.
- `store/session_tree.rs` already walks the parent chain safely (dangling and looping parents are roots, `MAX_DEPTH` 3, `MAX_LIVE_CHILDREN` 4), and `descendants` gives a tree's members. `ToolProfile` and `WorkingMode::Director` come from #2672 (FR-693, FR-694). `FILE_VERSION` is 2 here (`model.rs:10`).
- `docs/design/checklist-protocol.md:127` says checklist and item ids are per Session; with a tree list they are per list, keyed by the home Session, and a `<checklist-item>` always carries the home's `checklistId`.
- OMP `task` subagents run in the parent's process (spike items 22 and 36) and a host tool call names no subagent, but a subagent's tool list omits the host tools, so Staff cannot reach `refract_checklist` (FINDINGS item 71, T1780).

**Design**:
- New `checklist/tree.rs`: pure `resolve(sessions, modes, caller_id) -> Option<TreeCaller { home_id, role }>`, `None` when the root is not in Director mode (the Session uses its own file), and `members(sessions, home_id)` over `descendants`. When #2673 stores an explicit Manager role, `resolve` reads it instead of the depth.
- New `checklist/manager_ops.rs`: `apply_scoped(list, caller, live_children, base_rev, ops)` checks the role table (FR-724, FR-726, FR-728), stamps `assignee` and `updatedBySession`, then calls `apply_agent`; `ChecklistOp::Assign` and `ErrorCode::{NotAssignee, ReadOnlyRole, InvalidAssignee}` live in `ops.rs`.
- `readers: map<sessionId, { agentSeenRev, issuedSeenRev }>` replaces the two cursors; `changes.rs` takes the reader id and adds `peer_changes`.
- `ChecklistStore` and every `checklist.*` handler (`ipc/checklist.rs`, `ipc/checklist_item.rs`) call `tree::resolve` first; one write fans out through `events::emit_checklist_update` to `tree::members`; `checklist/records.rs`, `checklist/item_message.rs` and `session/agent/checklist_pending.rs` route by the target `sessionId`.
- Renderer: `checklist-store.ts` already keys by Session, so it receives the fan-out unchanged; `OwnerAvatar` (#2642) gains an `assignee` input through a new `checklist-assignee.ts` resolver; `ChecklistRow` adds the "Yours" text marker. No new panel, tab or colour.

**Overlap with #2643, #2642, #2672, #2673, #2644 (same files or seams)**:

| Issue | Shared files or seam | Order and ownership |
|---|---|---|
| #2643 (`feat/2643-checklist-time`) | `checklist/model.rs` (`FILE_VERSION` 3, file `timers` list, item `timeBox`, `alarm`, `startedAt`, `completedAt`), `src/shared/checklist.ts`, `src/shared/checklist.test.ts` (golden), `src-tauri/src/checklist/fixtures/` (`checklist-v3.json`, `time-box.json`) | Different fields, so a mechanical merge. The lane that merges second renumbers `FILE_VERSION` (3 then 4), adds its line to the version comment in `model.rs` and keeps the older fixture. The #2643 alarm scheduler reads each home file once, so a timed Manager step alarms once; its notification should open the `assignee` Session when set (raise on that lane when T1782 starts). |
| #2642 (`feat/2642-checklist-owners`) | `OwnerAvatar.tsx`, `ChecklistRow.tsx`, `ChecklistPanel.tsx`, `agent_tools/checklist_schema.rs` `description()` | Build after #2642 merges; no Rust model change there. Three lanes now add a sentence to `description()`, so the cap test is rechecked at the join and wording is shortened there. |
| #2672 | `WorkingMode::Director`, `ToolProfile` | T1781 needs the Director mode value; this lane stacks on `feat/2672-director`. |
| #2673 | Manager Sessions, depth 2, Manager role | `tree::resolve` uses registry depth until #2673 stores a role. |
| #2644 | Time fields, scheduled steps | Builds on #2643's fields; touches the same `model.rs` versions, so it follows the same renumber rule. |

**Contract change**: see `contracts/ipc.md` "One checklist per Session tree". No new request and no new event; item gains `assignee` and `updatedBySession`, the tool gains one op, one item field, three error codes and three result fields.

**Constitution check**:

| Principle | Status | How this amendment meets it |
|---|---|---|
| I. OMP is the engine | Pass | The agent still reaches the list only through `refract_checklist`; T1780 found a Staff call cannot be told from its Manager's, and that Staff have no host tool, so none arrives. |
| II. RPC wire contract | Pass | No RPC change. |
| III. Session and process lifecycle | Pass | No process starts or restarts; the list outlives a Manager's delete. |
| IV. Evidence before design | Pass | T1780 probed Staff access on a real omp (19.4.1) and recorded it in `docs/spike/FINDINGS.md` item 71. |
| V. Tauri security baseline | Pass | Role comes from the registry, never from an argument; existing requests only. |
| Platform and Stack | Pass | No new dependency. |
| Development Workflow | Pass | Rust table tests for `resolve` and `apply_scoped`; verified in the running app (SC-182 to SC-187). |
## Amendment 2026-12-04: Agent personas (issue #2675, epic #2671, supersedes #2078)

**Summary**: adds the **Agent personas** setting and **Tone**, the `refract_staff_names` host tool, a per-Project persona registry, display of a persona in the Subagents card, panel and chat rows, a persona on Manager Sessions passed with `--agent-name`, and Refract-assigned personas for fallback-named subagents (spec.md FR-740 to FR-759, SC-188 to SC-193, Clarifications 2026-12-04). Names come from local lists; no model call. It builds on the Director seams (FR-693 to FR-695) and changes none of Director mode.

**Evidence (read-only probe, 2026-12-04, branch `feat/2672-director`)**:
- One name drives every surface: `SummaryEntry.name_or_task` and `subagent_name_or_task` (`src-tauri/src/session/subagents.rs:384`), `subagents/viewModel/fromSummaries.ts`, `chat/readout/AgentsCard.tsx` (`agent.name ?? agent.nameOrTask`), `subagents/SubagentPanelTree.tsx`, `chat/SubagentRow.tsx` (`subagentCardButtonName`), `chat/ChainStageLine.tsx`, `components/SessionRefText`. ADR 0013 makes the view-model the one shared place.
- The Session list shows no subagent name: `sessions/SessionAgentsButton.tsx` shows a count and `SessionRow.tsx` the Session's own name. A Manager's persona goes beside the name there (FR-753). Superseded by FR-947 (2026-12-11): the persona name and title now show only in the row's line-2 rail, not on line 1.
- Host tools are registered by `agent_tools::tools_for` (`src-tauri/src/agent_tools/mod.rs`), with read tools in `agent_tools/sessions.rs` (`SESSION_TOOLS`, `description`, `parameters`). A new `staff_names.rs` follows that shape; `tools_for` already keeps host tools under Director and Strict (FR-692).
- `omp --version` is 19.4.1 and `omp --help` lists no `--agent-name`; the issue names OMP 19.4.3. Hence the gate T1810 and the version check in FR-755.
- `directorStrict` (`src/shared/model.ts:145`, `store/director_strict.rs` planned in #2672) is the pattern for a whole-row setting; `settings/DirectorStrictGroup.tsx` and `SettingsSection` composition for the group; `settings/advanced/RadioSettingRow.tsx` is the existing shared radio row for **Tone**.
- No Personal Agent name injection (#2510) exists in the tree yet, so the launch instruction (FR-756) uses the seam of the Director instruction (`working_mode/director.rs`, #2672) and the tool description; T1821 reads the launch path before choosing.
- Not confirmed (gates for T1810): (1) the flag name, version and task-name charset and length in OMP 19.4.3 or newer; (2) that `--agent-name` shows in `get_state` or the `task` parent record; (3) that an agent given a `name` in `task` keeps it exactly (no suffix) so the persona claim by name works.

**Files to change**:
- `src-tauri/src/personas/` (new, each file under the 600-line cap): `mod.rs` (`Tone`, `Persona`), `names_serious.rs`, `names_normal.rs`, `names_silly.rs` (lists), `titles.rs`, `task_name.rs` (the one pure builder), `registry.rs` (`PersonaRegistry`: `reserve`, `claim`, `release`, `release_session`, `expire` with an injected clock), `fallback.rs` (`is_omp_fallback_name`, display assignment).
- `src-tauri/src/agent_tools/staff_names.rs` (new), `agent_tools/mod.rs`, `agent_tools/router.rs`, `agent_tools/sessions.rs` -- registers and routes `refract_staff_names` (FR-742, FR-756).
- `src-tauri/src/session/subagents.rs` (+ a new `session/subagents_persona.rs` for the claim, assign and release hooks, to keep it under the cap) -- `SummaryEntry.persona` and `omp_id`, claim on `on_task_start`, release on terminal statuses (FR-745, FR-746, FR-750, FR-751).
- `src-tauri/src/session/agent/` stop, pause, archive and delete paths and `app` quit -- `release_session` (FR-745).
- `src-tauri/src/store/settings.rs` (+ `store/agent_personas.rs`), `src-tauri/src/ipc/settings.rs`, `src/shared/model.ts` -- `agentPersonas`, `agentPersonaTone`, two setters (FR-740).
- `src-tauri/src/omp/process_args.rs` (a new helper in a new file if the cap needs it), `OmpProcessOptions.agent_name`, the omp version check -- FR-754, FR-755. Session record `persona` in `store/` for Managers (FR-757).
- `src/shared/ipc.ts`, `src/tauri-bridge/index.ts` -- `SubagentSummary.persona`, `ompId`, `SessionSummaryFields.persona`, the setters.
- `src/renderer/components/PersonaName.tsx` (new shared component), `subagents/viewModel/fromSummaries.ts`, `chat/readout/AgentsCard.tsx`, `subagents/SubagentPanelTree.tsx`, `chat/SubagentRow.tsx`, `chat/ChainStageLine.tsx`, `subagents/card/stageRowModel.ts`, `sessions/SessionRow.tsx` -- display (FR-751 to FR-753).
- `src/renderer/features/settings/AgentPersonasGroup.tsx` (new, composed in `SessionsSection.tsx`) -- switch plus **Tone** via `RadioSettingRow` (FR-740).
- `CONTEXT.md`, a new ADR (`docs/adr/`), `contracts/ipc.md`, `quickstart.md`, `docs/spike/FINDINGS.md` -- FR-759 and this amendment.

**Contract change**: see `contracts/ipc.md` "Agent personas". One host tool, two settings and two setters, `persona` and `ompId` on subagent summaries and Session rows; no new event (`subagents:update` and `sessions:changed` carry them). `OmpProcessOptions` gains `agent_name`.

**Constitution check (re-run)**:

| Principle | Status | How this amendment meets it |
|---|---|---|
| I. OMP is the engine | Pass, with a gate | The name reaches OMP through `task` `name` and `--agent-name`, OMP's own inputs; Refract only reserves and displays. T1810 confirms the flag. |
| II. RPC wire contract | Pass | No RPC change; the flag is a launch argument added only on a supporting omp. |
| III. Session and process lifecycle | Pass | An older omp starts as before; a name freed on every end path. |
| IV. Evidence before design | Pass, with a gate | T1810 records the flag behaviour before any Manager launch code. |
| V. Tauri security baseline | Pass | One typed host tool with a bounded `count`; two allowlisted setters; no network, no model call. |
| Platform and Stack | Pass | No new dependency; lists compiled in. |
| Development Workflow | Pass | Rust tests for registry, lists, titles and the tool; renderer tests for the view-model and display; verified in the running app (SC-190 to SC-193). |

No violations; the Complexity Tracking table stays empty.

## Complexity Tracking

None.

## Amendment 2026-12-04: Checklist time boxes, due times, windows and alarms (issue #2643, epic #2226)

**Scope.** Three optional kinds of time box on a Checklist step (duration, due time, window), a countdown chip, a bell that raises an OS notification and an in-app toast with snoozes, overdue ordering, time groups and a rail badge, plus time taken on every step. Spec: FR-640 to FR-659; tasks: Phase 229 (T1664 to T1689 and T1709 to T1712). Docs only until the build starts. Stuart grilled the issue on 2026-12-03; the design below that the issue leaves open is Decided in Away Mode and provisional.

**Time model (the base #2644 builds on).**
- On the item: `timeBox` (`duration {minutes}` | `due {at}` | `window {start, end}`), `alarm {on, warnMinutes}`, `startedAt`, `completedAt`. Instants are absolute UTC strings, so a restart needs no recomputation: state is always a pure function of the item and `now` (`checklist/time_box.rs`, mirrored in `time-box.ts` over one golden fixture).
- Not on the item: `warnedAt`, `dueFiredAt` and `snoozedUntil`, in a `timers` list on the file (file version 3), so a snooze never bumps `rev` or lands in the agent's `userChanges`.
- `time_box::trigger_instants` and the `alarms.rs` scheduler are what #2644 reuses: it adds its own fields (run automatically, scheduled start, a Missed record) under the next file version and arms its "complete this step" turn from the same instants. This phase builds none of that.

**Scheduler and notifications.** One tokio task for the app sleeps to the nearest instant (at most 60 seconds, to survive a clock change or a resume) and wakes on a store change. Launch stamps passed instants silently, so a box that expired while Refract was closed shows Overdue and nothing notifies. The OS notification lives in a new `shell/checklist_alarm.rs`; the notification plugin gives no desktop action buttons (`notifications.rs` registers none), so a click opens the step and the Snooze 5 min, Snooze 15 min and Open buttons are on the in-app toast, which waits on restore. Whether a native toast with buttons is worth building is an open question for Stuart.

**Ordering.** Display only, in `checklist-time-order.ts`: a step takes the earliest group (Overdue, Today, Later, No date) among itself and everything that waits on it, so a dependency is pulled up and a step never sits above one it waits on. #2559's dependency order is not in the tree (only `waitingOn`), so the function takes `waitingOn` as its input and the stored order as the tie-break, which keeps it correct whichever way #2559 lands.

**Overlap with #2642 (owners, Next badge, Mine).** Both edit `ChecklistRow.tsx`, `ChecklistPanel.tsx`, `checklist-view.ts`, `ItemForm.tsx` and `src/shared/checklist.ts`, and both add tests beside them. #2642 has no spec commit on `origin/main` yet (its branch `feat/2642-checklist-owners` is at `origin/main`), so there is no number clash in spec 001 now; acceptance scenarios here are 74 to 77. Mitigations: every addition here is a new file plus one mount line; the chip, bell, toast and headings use their own slots; **Mine** filters before `orderByTime`; the Next badge uses stored order, so a time heading never moves it (FR-659, T1685). Merge #2642 first if it is ready (its change is smaller), then rebase this; T1685 is the check.

**Constitution check.**

| Principle | Status | How this amendment meets it |
| --- | --- | --- |
| I. OMP is the engine | Pass | Checklist is Refract's own; the agent reaches it through the existing `refract_checklist` tool only. |
| II. RPC wire contract | Pass | Not touched. |
| III. Session and process lifecycle | Pass | Alarms read loaded checklist files only; a stopped Session raises none (FR-649). |
| IV. Evidence before design | Pass, with a gate | The missing desktop notification actions are read from `notifications.rs`; T1668 confirms it in the running app before the toast is relied on. |
| V. Tauri security baseline | Pass | One new typed `Result<T>` command (`checklist.snooze`) with a closed set of minutes; no new capability. |
| Platform and Stack | Pass | No new dependency. |
| Development Workflow | Pass | Tests first per group; one golden fixture ties Rust and TypeScript. |

No violations; the Complexity Tracking table stays empty.

## Amendment 2026-12-07: Checklist graph polish (issue #2558, epic #2226)

**Summary**: closes issue #2558 (p0, milestone v1). It builds the Graph's chain highlight, status icons, tooltip and cards on the helper #2559 landed (`108a0257b`, `src/renderer/lib/dependency-order.ts`). Spec: FR-815 to FR-832, SC-200 to SC-205, scenarios 94 to 97, Clarifications "Session 2026-12-07"; tasks: Phase 241 (T1897 to T1914). Stuart's six grilled decisions are fixed; what the issue leaves open is marked INFERENCE in the spec and is for him to veto. Renderer only: no Rust, IPC, file or data-model change.

**Evidence (read at `origin/main` f193a0f42, 2026-12-07)**:
- `components/DependencyGraph.tsx` (180 lines): `layoutGraph` already uses `layoutLayers` (columns are layers, nodes keep the checklist order inside a layer), parallel groups are boxed (`:145-149`), a node is a `Button` with `#id`, ", next" and a plain check (`:150-169`), and a text `<ul>` of `dependencyLines` and `nextLine` ends the component (`:173-177`).
- `checklist-dependencies.ts:47-60` has `highlightFor` (one link, used by the list rows via `state/checklist-highlight.ts`); the Graph has no highlight.
- `checklist-status.ts` holds `CHECKLIST_STATUS_GLYPH` (feature-local; `components/` must not import `features/`); `item-controls.ts:12-15` holds `derivePresentation`, which gives `awaiting_input`.
- `src/shared/checklist.ts:61` gives each item an optional `group?: string`, the only "group" the data has.
- `ChecklistPanel.tsx` renders `DependencyGraph` for the Graph view and passes `nextId` and `onOpenItem` (reveal through `requestReveal`).

**Design**:
- `dependencyChain(items, id)` joins the #2559 helper (the same module, the same edge key as `layoutGraph`): `{ dependsOn, dependents, edges }`, transitive both ways, loop-safe, total. The list rows keep `highlightFor`; two readings of "chain" (one link in the list, the whole path in the graph) is the one INFERENCE to veto.
- `graphNodeState(item, agentRunning)` in `checklist-graph-status.ts` is the one place that maps an item to six states; `ChecklistPanel` computes a `stateOf` map once per snapshot and passes it to the graph, so `components/` imports nothing from `features/`.
- `graphCards(items)` in `graph-cards.ts` groups by the item's `group` label (first-appearance order, "Other steps" last, no heading when no label exists), orders each card with `dependencyOrder`, and takes brackets from `parallelGroups(items, cardItems)`. Rejected: a card per Parallel group (already a box and a bracket) and per layer (already a column).
- Shared components (ADR 0003): new `NodeStatusIcon` (six states, distinct shapes, the word beside it or in the accessible name) and `StepCard`; extended `DependencyLinks` (an optional title and a complete flag per id); reused `Card`, `Tooltip` and `ParallelBracket`.
- Graph rendering: hover and focus set one `activeId` (focus wins); the chain is memoised on the id and the snapshot; highlighted edges are 2 px accent, the rest 1 px dim; highlighted nodes get a ring; forced-colours uses `Highlight` and `CanvasText`; dimmed content stays at 3:1. The tooltip and the accessible name both carry the status word.

**Overlap with other lanes**: `DependencyGraph.tsx` and `ChecklistPanel.tsx` are shared with #2642 (Next, **Mine**) and #2643 (time headings). #2559's hunks (group boxes, `dependencyLines`) are already in; the text `<ul>` this lane removes is the only hunk #2642's Next line (`nextLine`) also touches, so whichever lands second rebases it (T1897). New code goes in new files; `DependencyGraph.tsx` (180 lines) and `ChecklistPanel.tsx` stay under 600.

**Constitution check (this amendment)**: I. no new dependency; II. pure helpers with co-located tests, shared components; III. icon shape, word and thickness, never colour alone; IV. node names carry number, text and status, DOM order equal to visual order, no new tab stop; V. no IPC, file or Rust change. No violations.

## Amendment 2026-12-08: Advisor off until chosen (issue #2631)

- `token_guard/values.rs`: `default_for` returns `Value::Null` for `advisor.reviewMode` and `modelRoles.advisor`, so `defaults()` omits them; the migration (`migrate.rs`), the legacy overlay (`overlay.rs`, `legacy.rs`) and `reset_all` follow with no further change. `write_key` routes an unset `modelRoles.advisor` to the existing role write with no selector (`config reset` is not supported for a role); `set` for a non-null advisor also writes `advisor.reviewMode` `agent-end` when the snapshot has no review mode.
- Renderer: `changedRows` skips a key with no default; `AdvisorModelRow` `unsetLabel` becomes "Uses Slow when on".
- No new IPC channel, dependency or component. A stored advisor is left alone (FR-848 (c)).

**Constitution check (this amendment)**: I. no new dependency; II. unit tests co-located with the code, shared components reused; III. the advisor state is said in words ("Uses Slow when on"); IV. no new control; V. no new IPC, file format or capability. No violations.

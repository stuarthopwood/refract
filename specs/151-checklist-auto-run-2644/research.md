# Research: Checklist auto-run (#2644)

Tags: **[VERIFIED]** read in this worktree at `origin/main` `eada10b54`; **[INFERENCE]** not read; **[GAP]** unknown, owned by the named task.

## R1. One scheduler, not two

- **Decision**: extend `src-tauri/src/checklist/alarms.rs` (the #2643 scheduler). **[VERIFIED]** It has a `Clock` trait, one `pass` over loaded Sessions, one sleep to the next instant capped at 60 s (`MAX_SLEEP_MS`), a wake on `store.changed()`, and `plan_item`/`next_instant`/`fire` that stamp `TimerEntry` without touching `rev`.
- **Why**: the #2643 hand-off says to build on it; a second clock would race it on the same file and double the 60 s cap logic.
- **Alternative rejected**: a renderer `setTimeout` that calls `checklist.itemMessage`. It stops while the window is minimised or closed, and FR-017 forbids it.
- **Run instant**: `time_box::trigger_instants(item)` already returns the window start then the due instant, and a duration step yields none until `in_progress` (pinned by `time_box.test.rs`). **[VERIFIED]** The run instant adds the set time and picks one of these by trigger.

## R2. What a "complete this step" turn does today

- `checklist::item_message::prepare(.., SendAction::Complete, ..)` refuses a human-owned, non-agent-completable, complete or already-pending item, needs a developer value when `requires_value`, checks dependencies (`check_can_start`), then `accept_complete` writes the send record, sets the item `in_progress` and builds `wrap(..)`. **[VERIFIED]**
- `ipc::checklist_item::item_message_with` resolves the recipient (assignee if still a tree member, else the panel's Session), writes through `store.apply_detached_then`, then `host.deliver`; a failed deliver calls `undo_send`. **[VERIFIED]** The scheduler reuses this function through a host that has no panel; it does not copy it.
- A refusal (dependency not met, value required, item complete) at the scheduled moment is a failed run (FR-015), not a retry.

## R3. Wake, steer, pause

- `SessionAgent::send_unheld_with` already begins with `wake_after_idle_stop()`, so any send to an idle-stopped agent starts it first. **[VERIFIED]** (`chat.rs:107`). `wake_after_idle_stop` returns early unless `idle_stop.stopping`. **[VERIFIED]** (`idle_stop.rs:113-118`). **Finding (T006):** the agent object outlives an idle stop (`SessionManager::get_agent` still returns it, no process, `stop_reason` `idle-timeout`), but `wake_after_idle_stop` returned early once the stop had finished, so a send to it failed with `agent-not-running`. It now also starts an agent that is stopped for `idle-timeout` with no process. An agent that is stopped for another reason (`agent-exited`, user stop, archived) is not woken; the send fails with `agent-not-running`. FR-019 maps that to Missed.
- `deliver_verbatim(text, steer)` takes the steer flag; `send_session_message` passes `true`, `send_checklist_item` passes `false`. **[VERIFIED]** A busy target with `steer=false` gets `streamingBehavior: followUp` (queued). So **the scheduled path needs `steer=true`**: a new `send_checklist_item_steered` (or a parameter), used for scheduled and **Run now**; the **Do this step** button keeps `false` (Decided in the spec).
- `hold_if_paused` runs first, so a paused Session holds the text. **[VERIFIED]**
- `idle_stop.note_send()` runs inside every send, so the idle timer restarts and the normal timeout applies (FR-006). **[VERIFIED]**

## R4. Waits on the send path (FR-005)

- `token_guard::await_shake(agent, max_wait_ms)` loops while `shake.in_flight` up to `max_wait_ms`, polling. Bounded. **[VERIFIED]** `SHAKE_PROMPT_WAIT_MS` is **10 000 ms** (`omp/token_guard/shake.rs:13`), over the 3 s bound, so T014 gives a scheduled or Run now send its own cap, `SCHEDULED_SHAKE_WAIT_MS = 3 000` (`session/agent/chat.rs`), passed by `send_checklist_item_steered`. **Decided:** a bounded wait rather than a skip, so a send still avoids racing a shake that is about to finish; every user prompt, Session message and the button keep the 10 s wait.
- `director_mcp::wait_for_settle` holds only while a Director launch is settling (`settling_mcp && has_process`); it returns `director-starting` at the ceiling. **[VERIFIED]** A scheduled send into a settling Director fails as a failed run.
- **[GAP]** Whether omp holds a `steer` prompt while the running turn waits on subagents or background jobs. The agent protocol is outside this repo. Owner: task T041 (join live check) proves it on a real agent; if omp holds it, the fix is a new task in this lane, not a retry loop.

## R5. Which stopped agents may be woken

- `ipc::sessions_agent::can_auto_start(stop_reason, terminated_unexpectedly)` is the existing allow-list for a passive start. **[VERIFIED]** The scheduler must not wake an agent that rule refuses. For an idle-stopped agent (`idle-timeout`) the send path wakes it already (R3). For anything else the send fails and the step is Missed (FR-019).
- **[DECIDED, T015]** A Session whose agent was never started since launch has no agent object, so `ItemHost::has_agent` is false. `send_item` refuses before it stores anything (`agent-not-running`), for the scheduled trigger and for Run now alike: nothing is sent, no send record or pending complete is written, timers and `rev` are unchanged. The scheduler (T017/T018) reports that refusal as `RunOutcome::Failed`, which stamps Missed once and is never retried. **Run now** stays unavailable for such a Session: the renderer disables it with the reason "start the agent first" through the existing has-agent flag (T034), and a press that gets through returns `agent-not-running` and restores nothing. Tests: `ipc/checklist_item_run_now.test.rs`.

## R6. Persistence

- `ChecklistFile.timers: Vec<TimerEntry>` with `warned_at`, `due_fired_at`, `snoozed_until`; `timers::prune` runs inside every write and drops entries for gone or complete steps; `is_blank` drops empty entries. **[VERIFIED]**
- `FILE_VERSION` is **4** on `origin/main` (`model.rs:15`; the #2643 hand-off comment said 3, it moved with #2642 owners/assignee). The new fields make it **5**. **[VERIFIED]** Older files read unchanged and are rewritten as 5 on the next save, as the model header already states for versions 2 to 4. A newer file is refused untouched.
- Run state lives in `TimerEntry` (`run_fired_at`, `run_missed_at`), beside the alarm stamps, because it is runtime state that must not touch `rev` (FR-016, FR-018). The setting itself (`autoRun`) is a field of the item, like `timeBox` and `alarm`, because it is a developer edit the agent should be able to read.

## R7. Missed rule and launch scan

- The scheduler `pass` only walks `store.loaded_ids()`. **[VERIFIED]** (`store.rs:109`; the #2643 hand-off says the same). A Session that was never opened since launch has no slot, so nothing would run or be marked missed. FR-009 needs a launch scan: for each non-archived Session that has a checklist file, load it (`store` read, which fills the slot) before the first pass. **[GAP]** the cost of loading every Session file at launch; task T019 caps it (sequential, skip files with no armed step by a cheap pre-parse, or load lazily by a list of Sessions with `autoRun`). Decision here: load sequentially at launch in the background task, never on the main thread, and measure with 200 files in T019.
- Missed rule: at any pass, if `run_instant <= now` and not done and `now - run_instant > LATE_MS` (120 000), stamp `run_missed_at = now`, send nothing. If `now - run_instant <= LATE_MS`, send. The first pass after launch with an instant already past is always Missed because Refract was closed through it; a pass 119 s after the instant while the app was running is not. To tell the two apart the scheduler records `last_pass_ms` (process memory): an instant between the previous pass and now was **seen** (run); an instant before the first pass of this process is **missed**. The 2-minute rule covers a sleeping machine that wakes with the process alive.

## R8. Renderer facts

- The chat card for a checklist turn is rendered from `MessageSource { kind: 'checklist-item', checklistId, itemId, action }` (`ChecklistItemSourceLine.tsx`, tests in `chat/` and `chat-nav/`); the transcript matches the envelope by `checklist::item_message` records on the Rust side. **[VERIFIED]** from the grep of existing tests. Adding an optional `trigger` field is backward compatible. **[INFERENCE]** that the Rust side sets `source` from the send record; task T022 confirms where.
- **[VERIFIED, T022]** Rust sets `source` in one place: `match_checklist_item` in `src-tauri/src/session/checklist_source.rs` (lines 14-32), reached from `apply_checklist_sources` for both the live frames (`session/agent/checklist_cards.rs`) and a transcript replay. It now takes `trigger` from the matching send record (`checklist::records::find_recorded`), never from the envelope text, so a button press and an old record give none. `MessageSource::ChecklistItem` in `omp/transcript/message_source.rs` carries the optional field, omitted from the wire when absent.
- Renderer files: `src/shared/checklist.ts` (mirror, pinned by `checklist.test.ts` which reads the `model.rs` CAPS block as text), `src/renderer/features/right-pane/checklist/{ChecklistRow,TimeChip,TimeBoxFields,ItemForm,ChecklistItemControls}.tsx`, `checklist-status.ts`, `checklist-announcements.ts`, `src/renderer/state/checklist-item-send.ts`. **[VERIFIED]** present.

## R9. Skippy-Brain recall

One note relied on: "Refract checklist owner, time boxes and auto-run filings 2026-12-03" (0.635): confirms the grilled shape (scheduled turn not `/btw`, wakes an idle-stopped agent, steers when busy, normal idle timeout, missed runs need Run now).

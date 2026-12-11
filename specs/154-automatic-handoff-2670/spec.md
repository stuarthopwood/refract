# Feature Specification: Long conversations hand off automatically when it is safe (#2670)

**Feature Branch**: `feat/2670-automatic-handoff`
**Created**: 2026-12-08
**Status**: Draft (clarified; no open questions, see [Clarifications](#clarifications))
**Input**: Issue #2670 (grilled by Stuart 2026-12-04, decisions 1-5) and the `Decided (Skippy, delegated by Stuart 2026-12-08)` comment ([issuecomment-7530224219](https://github.com/stuarthopwood/refract/issues/2670#issuecomment-7530224219), edge cases 1-6). Tags: **[VERIFIED]** read in this worktree (`origin/main` at `acbfc65e5`); **[GAP]** not yet read, settled by the named task in [tasks.md](./tasks.md).

## Summary

Today a Session past 500 model calls in one Conversation shows a banner offering **Hand off**, and the developer must click it. This slice makes Refract do it when it is safe. At 500 calls Refract tells the agent once, through the existing notice injection, to finish the current step and hand off. The agent hands off with a new `refract_handoff` tool. If it has not after 100 more calls, Refract hands off at the next idle. The handoff cancels this Session's running subagents and background jobs, starts a new Conversation from a summary, and the new Conversation continues on its own. The checklist, goal, Away Mode and Working mode carry over. A setting, **Automatic handoff**, is on by default; off leaves today's behaviour exactly as it is.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The agent hands off when it is safe (Priority: P1)

A long run reaches 500 calls. The agent is told "this Conversation has 500 calls; finish the current step, then call `refract_handoff` with a summary." At a safe point it calls the tool. Refract starts a new Conversation, sends the summary plus "continue", and the agent carries on with the same checklist and goal.

**Why this priority**: it is the point of the issue; the developer does no work.

**Independent Test**: Rust unit tests over the notice trigger and the tool; a renderer test over the banner copy.

**Acceptance Scenarios**:

1. **Given** the setting is on and a Conversation reaches 500 calls, **When** the turn settles, **Then** one notice is queued for the agent's next prompt, stating the call count and the 100-call grace.
2. **Given** the notice was sent, **When** the agent calls `refract_handoff` with a summary, **Then** a new Conversation starts whose first message is the summary plus "continue", and the Session's checklist and goal are unchanged.
3. **Given** the agent calls `refract_handoff` below 500 calls, **When** Refract checks it, **Then** the call is refused with a reason and nothing changes.

---

### User Story 2 - Refract forces it after the grace (Priority: P1)

The agent ignores the notice. 100 calls after the notice, at the next idle, Refract asks for the summary itself and hands off.

**Independent Test**: Rust test over the forced path with a fake clock of calls; the summary names the handoff as forced.

**Acceptance Scenarios**:

1. **Given** the notice was queued at call N, **When** the count reaches N+100 and the Session is idle, **Then** Refract hands off and the summary says it was forced.
2. **Given** the count reaches N+100 mid-turn, **When** the turn is still running, **Then** nothing is interrupted; the handoff runs at the idle that follows.

---

### User Story 3 - Nothing is left running (Priority: P1)

**Acceptance Scenarios**:

1. **Given** subagents or background jobs of this Session are running, **When** a handoff runs, **Then** each is cancelled or stopped before the new Conversation starts, and only this Session's own are touched.
2. **Given** a handoff is in progress (manual or automatic), **When** a second trigger arrives, **Then** it is a no-op.

---

### User Story 4 - The developer keeps control (Priority: P2)

Settings has **Automatic handoff**, on by default. With it on the banner says "Automatic handoff is on" and keeps a manual **Hand off now**. With it off nothing is injected, the tool is not offered, and the banner is today's, byte for byte.

**Acceptance Scenarios**:

1. **Given** the setting is off, **When** a Conversation passes 500 calls, **Then** no notice is queued, `refract_handoff` is absent from the Session's tools, and the banner text is unchanged.
2. **Given** the setting is on, **When** the banner shows, **Then** it reads "Automatic handoff is on" with a **Hand off now** button that works as the manual Hand off does today.

---

### User Story 5 - A failure loses nothing (Priority: P2)

**Acceptance Scenarios**:

1. **Given** the summary or the new Conversation fails, **When** the handoff ends, **Then** the old Conversation keeps running and the banner shows the error with **Hand off now**.
2. **Given** an automatic attempt failed, **When** the count keeps growing, **Then** Refract does not retry on its own for that Conversation; the developer can still hand off manually.

### Edge Cases

- **Setting turned off after the notice**: the forced handoff for that Conversation is cancelled; the notice already sent stays in the transcript.
- **Setting turned on mid-Conversation, already past 500**: the notice is sent at the next settle; the grace counts from it.
- **Count drops** (manual handoff or any new Conversation): all automatic state resets with the Conversation.
- **Session paused, archived, stopped or being deleted**: the forced handoff does not run (the existing settle checks apply) and the state stays for the Conversation.
- **Agent calls the tool during the summary turn of a manual Hand off**: refused as already in progress.
- **Tool input**: empty or over-long summary, extra properties, or a non-object are refused with `invalid_input`; the summary is capped like the manual one.
- **Subagent finishes while cancelling**: "nothing to cancel" counts as done, as Pause treats it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A Settings field `autoHandoff` (Rust `auto_handoff`, default `true`) is the switch **Automatic handoff**. A missing or non-boolean value loads as `true`. It is read at call time, so a change needs no restart.
- **FR-002**: When a Conversation's model-call count reaches `LONG_CONVERSATION_BANNER_CALLS` (500, `src/shared/tokenGuard.ts:57`) and the setting is on, Refract queues one notice for the agent's next prompt through the existing notice injection. [VERIFIED `handoff_queue.rs:73-78`]
- **FR-003**: The notice is sent at most once per Conversation. It states the current call count and the grace (100 calls), and tells the agent to finish the current step and call `refract_handoff`.
- **FR-004**: `refract_handoff` is a host tool registered only while the setting is on. Its input is `{ summary: string }`: the handoff summary the agent writes. It is refused with a reason, and changes nothing, when the count is below 500, a handoff is already in progress, the Conversation was already handed off, or the setting is off.
- **FR-005**: An accepted `refract_handoff` runs the handoff once the current turn settles, never interrupting it, through the existing deferral slot. [VERIFIED `handoff_queue.rs:156-209`]
- **FR-006**: If the agent has not handed off after 100 further calls from the notice, Refract hands off at the next idle. It asks the agent for the summary (the manual flow, `handoff.rs:23-70`) and records in the summary that the handoff was forced. It never interrupts a running turn.
- **FR-007**: Before the new Conversation starts, an automatic or forced handoff writes the summary, cancels every running subagent of this Session (the Pause path, `pause_subagents.rs:69-70`), then stops this Session's own omp process tree (`proc.stop()`, never by image name, never another Session's PID) so its background jobs die with it, and launches the new Conversation through the Stopped-launch path. If the summary fails, nothing is stopped. The manual **Hand off now** path is unchanged. It never touches another Session's subagents or jobs.
- **FR-008**: The new Conversation's first message is the summary plus "continue". Nothing in the flow waits for the developer: no approval card, no pause.
- **FR-009**: The checklist, the goal, Away Mode and the Working mode of the Session are the same in the new Conversation. omp clears its goal on a new Conversation, so Refract keeps the last goal omp reported and, once the new Conversation exists and before its first turn, re-creates it with the same objective and token budget (and pauses it again if it was paused). A completed or absent goal is not carried. A refused re-create is logged and never fails the handoff. T-R05 proves each by test.
- **FR-010**: One handoff per Conversation. A second trigger, from the tool, the forced path, or the manual button, while one is in progress or done, is a no-op that reports "already in progress" or "already handed off".
- **FR-011**: A failure (no summary, summary turn fails, new Conversation fails) leaves the old Conversation running, tells the agent through the existing failure notice, and sets an error that the renderer shows in the existing "Hand off failed" banner with **Hand off now**. Automatic attempts stand down for that Conversation.
- **FR-012**: Rust emits the event `token-guard:auto-handoff` with `{ sessionId, conversationId, phase, forced, reason? }`, `phase` one of `notified`, `started`, `done`, `failed`. The renderer uses it for the banner and the polite status, and for the failure banner.
- **FR-013**: With the setting on, the long-conversation banner says "Automatic handoff is on" and keeps a **Hand off now** button. With it off, the banner and Status line chip text are unchanged byte for byte.
- **FR-014**: Settings shows the switch **Automatic handoff** with one line of help, built from the shared `SettingSwitchRow` component. [GAP: section and component name; T-U02]
- **FR-015**: `refract_handoff` is registered at Conversation start whenever the setting is on, and refused before the threshold. Turning the setting on mid-Conversation applies from the next Conversation; turning it off stops the notice and the forced handoff at once, and the tool refuses with "Automatic handoff is off". No mid-session `set_host_tools` re-send. The approval overlay follows the registered set.
- **FR-016**: The tool refuses input that is not exactly `{ summary }` with a non-empty string of at most 12,000 characters. It takes no Session argument and acts only on the calling Session's agent, so it cannot reach another Session.
- **FR-017**: Every changed or new behaviour has a co-located unit test; tests that pin the tool list or overlay are updated, not re-pinned.
- **FR-018**: No new dependency, capability, CSP change. The IPC additions are `settings.setAutoHandoff` and the event in FR-012.
- **FR-019**: The threshold has a test-only override, `REFRACT_TEST_AUTO_HANDOFF_CALLS`, read only under `cfg(debug_assertions)`; release builds ignore it, and any renderer equivalent is compiled out of production builds.

### Key Entities

- **Automatic handoff state**: per Conversation, in a new `session::auto_handoff::State` held in the Session's agent state and reset with the call counter: `notified_at_calls: Option<u32>`, `in_progress: bool`, `done: bool`, `failed: bool`.
- **Automatic handoff setting**: a boolean in app settings.

## Clarifications

Each answer comes from the grill (decisions 1-5) or the Director's edge cases (1-6); none is a new product decision.

1. **Who writes the summary?** Agent-initiated: the agent, as the tool's `summary` argument (no extra turn). Forced: Refract asks for it with the manual summary prompt. Both are capped at 12,000 characters.
2. **When does the grace start?** At the notice (edge case 1): the call count recorded when the notice is queued.
3. **Is the forced handoff ever sent mid-turn?** No (edge case 3). It runs at the idle after the count passes N+100.
4. **Is the tool refused or offered when the setting is off?** Not offered; a stale call is refused (edge case 2).
5. **Second trigger?** A no-op (edge case 4).
6. **What is in the new Conversation's first turn?** The summary plus "continue", sent as a normal prompt; no wait for the developer (edge case 5).
7. **What happens on failure?** Old Conversation stays; banner with the error and **Hand off now**; no automatic retry (edge case 6).
8. **Do subagents cancelled by a failed handoff come back?** No. Cancel happens after the summary exists and just before the new Conversation starts; if the start then fails, the agent is told which were cancelled (the Pause resume notice pattern).
9. **Does the banner dismissal matter?** The banner keeps its dismiss-and-return-after-100 rule; the setting only changes its copy.
10. **Does the Status line chip change?** No; it keeps its text and its **Hand off** button. Only the banner copy changes, and only with the setting on.
11. **Background jobs (Director ruling (d), 2026-12-08)?** omp RPC cannot list or cancel background jobs, and `new_session` job cancelling is unverified over RPC. Automatic and forced handoffs restart this Session's omp process after the summary and subagent cancel, so jobs die with it. Carry-over survives the restart. Manual **Hand off now** keeps today's path and the job gap is noted in the follow-up issue. The live check starts a `sleep 600` job, hands off, and shows its PID is gone; a control `sleep` outside omp survives.
12. **Mid-session tool registration (ruling 2)?** `refract_handoff` is registered at Conversation start whenever the setting is on, with no mid-session `set_host_tools` re-send; before the threshold it is refused. Turning the setting on mid-Conversation takes effect on the next Conversation. Turning it off stops the notice and the forced handoff at once, and the tool then refuses with "Automatic handoff is off". Both cases are tested.
13. **Live-check seam (ruling 3)?** A threshold override env var named `REFRACT_TEST_AUTO_HANDOFF_CALLS`, read only under `cfg(debug_assertions)`; a renderer equivalent, if needed, is compiled out of production builds. A test proves release ignores it. `security-auditor` reviews it specifically.
14. **An idle Session past the threshold?** Decided (Skippy, delegated by Stuart 2026-12-08): an idle Session past the threshold receives no notice until its next turn; the threshold check runs on that turn, and the notice rides that turn's prompt.

## Assumptions

- Resolved by the Director's rulings (Clarifications 11-13): background-job handling (A5), tool registration timing (A6) and the live-check seam (A7) are no longer open.

## Success Criteria *(mandatory)*

- **SC-001**: With the setting on, a Session past 500 calls hands off with no user input, and the new Conversation has the same checklist and goal (Rust tests plus the live check).
- **SC-002**: No subagent or background job of the Session runs against the old Conversation after the handoff; another Session's are untouched (Rust tests).
- **SC-003**: With the setting off, no notice is queued, the tool is not registered, and the banner text equals today's (Rust and renderer tests).
- **SC-004**: The agent sees the threshold notice, once, with the call count (Rust test).
- **SC-005**: The tool refuses below the threshold, twice, on bad input, and with the setting off (Rust tests).
- **SC-006**: The forced path runs after the grace at idle, never mid-turn, and says it was forced (Rust tests).
- **SC-007**: A failed handoff leaves the old Conversation running and the banner shows the error with **Hand off now** (Rust and renderer tests).
- **SC-008**: The live check proves notice, tool handoff, forced handoff and the banner in the running app (`scripts/verify-tauri-2670.mjs`).

## Round 2 amendments (Decided addendum 3, D1-D9)

- FR-007 (stop and restart): a stop that does not reach Stopped in time fails the run before any launch. If the launch of the new Conversation fails after the stop, Refract resumes the old Conversation by its id, posts the failure notice to the agent and emits `failed`. If that resume also fails, the failure reason says to restart the Session and the renderer hides **Hand off now** while the Session is stopped.
- FR-010 (one handoff at a time): a manual hand off claims the same guard as an automatic one. `refract_handoff` during a manual handoff is refused "already in progress"; an automatic trigger during a manual handoff starts nothing. An idle Session at or past the threshold with no notice sent yet is told on its next prompt as well as at a settle.
- FR-011 (failure): any failure (summary, stop, launch) posts the failure notice to the agent when the old Conversation is running. After a failed automatic attempt, including a relaunch of the old Conversation, automatic handoff stands down for that Conversation; only a manual **Hand off now** or a new Conversation can try again. The banner says so.
- Copy uses "idle", not "safe"; "Conversation" is capitalised; "handoff" is the noun, "hand off" the verb.
- A debug-only seam, `REFRACT_TEST_AUTO_HANDOFF_FAIL_LAUNCH`, makes the launch of the new Conversation fail once; release builds ignore it.

## Round 3 amendments

- Decided (Skippy, delegated by Stuart 2026-12-09): a failed manual Hand off releases the one-per-Conversation claim without setting `failed`, so automatic handoff stays on; only an automatic failure stands automatic handoff down for the Conversation. A manual click refused because the Session is not idle never claims at all.
- Decided (Skippy, delegated by Stuart 2026-12-09): when the launch of the new Conversation fails and the new process is already live, the handoff landed in a new Conversation. The old Conversation's guard is released as failed, then the new Conversation gets a fresh handoff state; the failure notice still goes to it.
- Decided (Skippy, delegated by Stuart 2026-12-09): when the old Conversation's file is unknown after a failed launch, it cannot be resumed and the reason says to restart the Session; a stop that never lands says the same.

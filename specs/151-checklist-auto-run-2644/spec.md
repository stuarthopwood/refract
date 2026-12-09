# Feature Specification: Checklist: time-boxed agent steps run themselves

**Feature Branch**: `feat/2644-checklist-auto-run`

**Created**: 2026-12-06

**Status**: Draft (clarified; see [Clarifications](#clarifications))

**Input**: Issue #2644 (grilled 2026-12-03, Stuart, `grill-with-docs`, all resolved, none deferred; epic #2226, p0, milestone `v1`). Builds on #2643 (time boxes, alarms, `FILE_VERSION` 3, PR #2714) and #2642 (owners, PR #2712). Tags: **[VERIFIED]** read in this worktree (`origin/main` at `eada10b54`), **[INFERENCE]** not read, **[GAP]** unknown and owned by a named task.

## Summary

A step the agent can do (`agentCompletable`, owner not `human`) and that has a time box can be set to **Run automatically**. At the chosen moment Refract sends the existing "complete this step" turn to the Session's agent, so the developer does not have to press **Do this step** at the right minute. The moment is the step's due time, the start of its window, or a **scheduled start** the developer picks. It is the same turn as today's button (`checklist_envelope::complete_body`, `checklist::item_message::prepare`), not `/btw`, which asks a side question and cannot run tools.

Four things make it safe to leave running: an **asleep** agent (idle-stopped) is woken first; a **busy** agent gets the turn on time as a steer into its running turn, never queued behind it; after the run the **normal idle timeout** applies; and a step whose time passed while Refract was **closed** shows **Missed** with **Run now** and never runs by itself after launch.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A timed step runs at its time (Priority: P1)

The developer turns on **Run automatically** for a step with a time box and picks when: **At due time**, **At window start**, or **At a set time**. Refract sends the "complete this step" turn at that moment. The chat shows it as the "complete this step" card, labelled as scheduled. The step's chip shows that a run is armed and when.

**Why this priority**: It is the feature. Stuart is testing checklists now (p0).

**Independent Test**: In a scratch build, create an agent-capable step due in two minutes, turn on **Run automatically** at due time, leave the agent idle, and watch the turn arrive within a few seconds of the due instant.

**Acceptance Scenarios**:

1. **Given** an agent-capable step due at 14:00 with **Run automatically** at due time and an idle agent, **When** the clock reaches 14:00, **Then** one "complete this step" turn reaches the agent within 5 s and the chat card reads as scheduled.
2. **Given** a step with a window 14:00 to 15:00 and **At window start**, **When** 14:00 arrives, **Then** the turn goes out at 14:00, not at 15:00.
3. **Given** a step with a duration of 30 minutes and **At a set time** 16:15, **When** 16:15 arrives, **Then** the turn goes out and the step is stamped as started by that turn like any "complete this step" send.
4. **Given** a step that already ran on schedule, **When** the scheduler passes again or Refract restarts, **Then** no second turn is sent for that arming.
5. **Given** a step with **Run automatically** on, **When** the developer sets or edits it, **Then** the control refuses a moment that has already passed and says to use **Run with agent**.

---

### User Story 2 - The agent is asleep or busy and the turn still lands on time (Priority: P1)

**Why this priority**: The grill made this the point of the story: a schedule that only works when the agent happens to be idle is no schedule.

**Independent Test**: Run the same armed step four times: agent idle, agent idle-stopped, agent mid-turn, agent mid-turn waiting on a subagent. Each delivers within a few seconds.

**Acceptance Scenarios**:

1. **Given** an idle-stopped agent (stopped with reason `idle-timeout`), **When** the scheduled moment arrives, **Then** Refract starts the agent, sends the turn, and the Session leaves Stopped.
2. **Given** an agent in the middle of a turn, **When** the moment arrives, **Then** the turn is delivered as a steer into the running turn and is not shown as queued.
3. **Given** an agent whose turn is waiting on a subagent or a background job, **When** the moment arrives, **Then** the turn is delivered within a few seconds and is not held until the wait ends.
4. **Given** the run has finished and nothing else happens, **When** the normal idle timeout elapses, **Then** the agent is stopped by the normal reaper, and Refract did not stop it earlier.
5. **Given** the Session is paused (`hold_if_paused`), **When** the moment arrives, **Then** the turn is held like any Session message and goes out on resume, and the step shows that it ran.
6. **Given** the agent cannot be started or the send is refused, **When** the moment arrives, **Then** the item is restored as for any refused send, the step shows **Missed** with **Run now**, and Refract does not retry on its own.

---

### User Story 3 - A missed run never fires by itself (Priority: P1)

**Why this priority**: An agent doing work an hour late, unannounced, after the developer reopens the app is worse than not doing it.

**Independent Test**: Arm a step, close Refract across its time, reopen: the step shows **Missed** and **Run now**, and the agent receives nothing until **Run now** is pressed.

**Acceptance Scenarios**:

1. **Given** an armed step whose moment passed while Refract was closed, **When** Refract launches and the Session's checklist is loaded, **Then** the step shows **Missed** with **Run now** and the agent receives nothing.
2. **Given** the computer slept through the moment and wakes more than 2 minutes late, **When** the scheduler next passes, **Then** the step shows **Missed**, not fired.
3. **Given** a Missed step, **When** the developer presses **Run now**, **Then** the "complete this step" turn is sent at once under the same wake and steer rules, the card is labelled **Run now**, and the step stops showing Missed.
4. **Given** a Missed step, **When** the developer turns **Run automatically** off or completes the step by hand, **Then** Missed and **Run now** go away.
5. **Given** a Session that was never opened since launch, **When** Refract starts, **Then** its checklist file is still examined, so an armed step in the future runs, and one in the past is Missed.

---

### User Story 4 - Turning it off or finishing by hand cancels the schedule (Priority: P2)

**Why this priority**: Control. The developer must be able to take a step back at any time.

**Independent Test**: Arm a step, turn the control off (or complete the step) before its time, pass the time, and see no turn.

**Acceptance Scenarios**:

1. **Given** an armed step, **When** **Run automatically** is turned off before the moment, **Then** nothing is sent and the armed chip is gone.
2. **Given** an armed step, **When** the developer or the agent completes it first, **Then** nothing is sent.
3. **Given** an armed step, **When** the owner becomes `human`, the step stops being agent-capable, or the time box is removed, **Then** **Run automatically** is cleared, with the reason shown.
4. **Given** an armed step, **When** its time box or its set time is edited, **Then** the schedule is armed again for the new moment and the old moment never fires.
5. **Given** an armed step, **When** the step's checklist is archived or the Session is archived or deleted, **Then** nothing is sent.

---

### User Story 5 - The scheduled turn is recognisable to the developer and the agent (Priority: P2)

**Why this priority**: A turn the developer did not press must not look like one they did.

**Independent Test**: Open the chat after a scheduled run and read the card; check that a screen reader announces it.

**Acceptance Scenarios**:

1. **Given** a scheduled run, **When** the developer reads the chat, **Then** the user-turn card reads "Scheduled: asked the agent to complete this step" with the step name, the same card as today's "complete this step" plus a Scheduled label.
2. **Given** a **Run now**, **When** the developer reads the chat, **Then** the card reads "Run now" in place of Scheduled.
3. **Given** the agent receives the turn, **When** it reads the envelope, **Then** the header says the turn is scheduled, so it knows the developer may not be watching.
4. **Given** a step armed, missed or just run, **When** a screen reader reads its row, **Then** the state is in the row's accessible name and is not carried by colour alone.

### Edge Cases

- Several steps due in the same second in one Session: each gets its own turn, in checklist order, one send at a time; a later one that finds the agent busy steers.
- Two armed steps for one agent where the first run is still busy: the second is a steer, never queued.
- A Director tree: the turn goes to the step's assignee when it is still a member of the tree, otherwise to the Session whose checklist it is, exactly as `ipc::checklist_item::recipient_of` already decides.
- A step due while the Session is being deleted or archived: skipped (`AlarmSink::live` returns `None`).
- The clock moves back: a fired step does not fire again (the stamp stays); a not-yet-fired step waits for the new time. The existing 60 s cap on the scheduler's sleep and the clock-back guard in `alarms.rs` still apply.
- The file is a newer `FILE_VERSION` than this build: refused untouched, as today; nothing is scheduled from it.
- The developer edits a step's text while armed: the schedule is unchanged.
- An agent-set value or status change on a step arriving at the same instant as the schedule: the store lock orders them; the run re-reads the step under the lock and skips it if it is complete.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A step MUST be able to carry a **Run automatically** setting, offered only when it is agent-capable (`agentCompletable`), its owner is not `human`, and it has a time box. The setting names when the run happens: at the step's due time, at the start of its window, or at a set time chosen by the developer.
- **FR-002**: Only the developer MUST be able to turn the setting on, change it or turn it off. The agent's `refract_checklist` tool MUST be able to read it but not write it, so the agent cannot schedule itself.
- **FR-003**: At the chosen moment Refract MUST send exactly one "complete this step" turn through the same preparation and recording as the **Do this step** button, so the item state change, the send record and the envelope are identical except for the scheduled label (FR-012, FR-013).
- **FR-004**: Delivery MUST follow the agent's state: **idle**, send; **idle-stopped**, start it and then send; **busy** (`Working` or `NeedsYou`), steer into the running turn; **paused**, hold like any Session message.
- **FR-005**: A busy delivery MUST NOT queue behind the running turn and MUST NOT wait for subagents or background jobs; every wait on the send path (`token_guard::await_shake`, `director_mcp::wait_for_settle`) MUST be bounded or bypassed so that all four cases in User Story 2 deliver within 5 s of the moment.
- **FR-006**: After a run Refract MUST NOT stop the agent early; the normal idle timeout applies (`idle_stop.note_send()` runs as for any send).
- **FR-007**: A run MUST fire at most once per arming. Arming, re-arming (any edit of the setting, the time box or the set time) and turning the setting off MUST reset what was recorded, through the same `rearm` rule the alarms use.
- **FR-008**: A moment that passed while Refract was closed, or that the scheduler finds more than 2 minutes late, MUST be recorded as missed and MUST NOT send anything. A step is shown as **Missed** with **Run now** until the developer presses **Run now**, turns the setting off, edits the moment or completes the step.
- **FR-009**: On launch the scheduler MUST examine the checklist file of every non-archived Session that has one, not only those already loaded, so an armed step in an unopened Session runs on time and one in the past is Missed.
- **FR-010**: **Run now** MUST send the same turn at once, under the FR-004 and FR-005 rules, labelled **Run now**, and MUST clear Missed.
- **FR-011**: A scheduled moment MUST be in the future when it is set; a past moment is refused with a message that points at **Run with agent**. A step that is complete is never armed, and completing an armed step cancels the schedule. Decided (Skippy, delegated by Stuart 2026-12-09): setup of a past time points at Run with agent, which is always present when the run fields are; a missed run (FR-008) points at **Run now**.
- **FR-012**: The send record and the envelope MUST carry a trigger (`scheduled` or `runNow`); a button press carries none. An old record or envelope without one reads as a button press.
- **FR-013**: The chat MUST show the turn as the "complete this step" card with a **Scheduled** or **Run now** label, and the label MUST be in the card's accessible name.
- **FR-014**: The state of a step (armed with its moment, missed, ran) MUST be shown on its row as text, by a chip and in its accessible name, and MUST NOT rely on colour alone.
- **FR-015**: A failed run (the agent could not be started, the send was refused, the Session is gone) MUST undo the item state as a refused send does, record the step as missed, and MUST NOT retry by itself.
- **FR-016**: Persistence MUST use the file's `timers` list (no second clock, no second store), written through the store like an alarm stamp and without bumping `rev`, so a run record is never a developer edit. The file's `FILE_VERSION` rises to 5 and a version 4 file reads unchanged.
- **FR-017**: The scheduler MUST be the one in `checklist/alarms.rs` (clock trait, one sleep to the next instant capped at 60 s, woken by store changes); `time_box::trigger_instants` or a sibling MUST yield the run instant. There MUST be no renderer timer that sends a turn.
- **FR-018**: Run records MUST NOT appear in the agent's `userChanges`; the agent sees the scheduled label only in the envelope header (FR-012).
- **FR-019**: A scheduled run on a Session whose agent is not allowed to start (archived, `agent-exited`, a stop reason that `can_resume_session` refuses) MUST be recorded as missed with **Run now** available only where the same refusal does not apply.
- **FR-020**: No log, notification or event MUST carry the step's text beyond what the existing checklist events already carry.

### Key Entities

- **Run automatically**: the per-step setting: when (due, window start, set time) and, for a set time, the instant. Developer-owned.
- **Run record**: per step, in `timers`: when the scheduled turn went out, or when the run was found missed, or neither.
- **Trigger**: how a "complete this step" turn started: button, scheduled, run now. Carried by the send record and the envelope.
- **Scheduled run**: the one turn the scheduler sends for an armed step.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In the running app on a scratch build, an armed step delivers its turn within 5 s of its moment in each of four states: agent idle, idle-stopped, busy, busy waiting on a subagent, 100% of the time over 5 runs each.
- **SC-002**: The chat shows the turn as the "complete this step" card with **Scheduled**; a screen reader announces the label.
- **SC-003**: Turning the setting off, or completing the step by hand, before the moment sends nothing over 5 runs.
- **SC-004**: Closing Refract across an armed moment and reopening shows **Missed** and **Run now** and sends nothing until **Run now**, over 5 runs, including a Session that was never opened after launch.
- **SC-005**: After a scheduled run the agent stops at the normal idle timeout, not before; the step's total time on the clock matches the setting's timeout.
- **SC-006**: Cargo tests cover scheduling (fake clock), wake, steer-when-busy, the paused hold, the failed-run path and the missed path; vitest covers the controls, chips, **Run now** and the card label; a file written by version 4 reads unchanged, and a version 5 file is refused untouched by an older reader check.

## Assumptions

- The Session's agent is addressed by `SessionManager::get_agent`; an idle-stopped agent object still exists with no process and stop reason `idle-timeout` **[INFERENCE]**, to be confirmed by task T006.
- `can_auto_start` (`ipc/sessions_agent.rs:32`) is the existing allow-list of stop reasons that may be started silently; the scheduler uses it so it never wakes an agent a passive open would not wake **[VERIFIED]**.
- Checklist store slots stay loaded for the life of the process once read **[VERIFIED]** (`store.rs`: only `discard` unloads), but a Session never read since launch has no slot, hence FR-009.
- The Spec Kit route is `specify` (no spec to amend); this folder is new.
- Out of scope: recurring steps (#2645), OS-level scheduling while Refract is closed, running a step of a human-owned item, an agent-set schedule.

## Clarifications

### Session 2026-12-03 (Stuart, grill-with-docs, all resolved)

- Q: Which turn? -> A: The existing "complete this step" turn, not `/btw`, which cannot run tools (FR-003).
- Q: Agent asleep? -> A: Wake first (`idle_stop::wake_after_idle_stop`'s kind of start), then send (FR-004).
- Q: Agent busy? -> A: Steer on time; never a follow-up queued behind; a wait on subagents or background jobs must not hold it back (FR-004, FR-005).
- Q: After the run? -> A: The normal idle timeout; no early stop (FR-006).
- Q: Refract closed at the time? -> A: Missed with Run now, never silent after a restart (FR-008).

### Session 2026-12-06 (Skippy, delegated by Stuart, unattended)

- Decided (Skippy, delegated by Stuart 2026-12-06): **When to run** is one of three triggers: due time, window start, set time. A duration step has no due instant until it starts, and starting is what the run does, so a duration step offers **At a set time** only; a **Due** box offers due time and set time; a **Window** box offers all three. Every trigger needs a time box (FR-001).
- Decided (Skippy, delegated by Stuart 2026-12-06): **Only the developer sets it.** The agent can read the setting but not write it, so it cannot schedule itself (FR-002).
- Decided (Skippy, delegated by Stuart 2026-12-06): **No past moments.** A moment in the past is refused when set, with a pointer to **Run with agent** (FR-011).
- Decided (Skippy, delegated by Stuart 2026-12-06): **Lateness limit is 2 minutes.** A moment found later than that (sleep, stall) is Missed, as is anything past at launch (FR-008).
- Decided (Skippy, delegated by Stuart 2026-12-06): **Edit re-arms; once only.** Any edit of the setting, box or set time resets the record; one arming fires at most once (FR-007).
- Decided (Skippy, delegated by Stuart 2026-12-06): **A failed run is Missed, not retried.** It is restored as a refused send and shows Missed with Run now, so there is no retry loop on an agent that cannot start (FR-015).
- Decided (Skippy, delegated by Stuart 2026-12-06): **A paused Session holds the turn** like every Session message and the step counts as run; the held message drains on resume (FR-004).
- Decided (Skippy, delegated by Stuart 2026-12-06): **Run now steers too.** It uses the same delivery as the scheduler, because the developer pressed it to get the work going now; today's **Do this step** button keeps its follow-up behaviour (FR-010).
- Decided (Skippy, delegated by Stuart 2026-12-06): **No new notification.** The existing bell alarm on the step may still sound; Missed on launch is a chip, not an OS toast (FR-014).
- Decided (Skippy, delegated by Stuart 2026-12-06): **Launch scan.** The scheduler loads every non-archived Session's checklist file at launch, because it watches only loaded files today (FR-009).
- Decided (Skippy, delegated by Stuart 2026-12-06): **Label travels as a trigger** on the send record and in the envelope header, and the card reads **Scheduled** or **Run now** (FR-012, FR-013).
- Decided (Skippy, delegated by Stuart 2026-12-06): **File version 5.** Run records and the setting are new fields; version 4 reads unchanged (FR-016).

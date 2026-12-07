# Feature Specification: Name the Personal Agent, show the name everywhere, and let other Sessions message it (#2510)

**Feature Branch**: `feat/2510-personal-agent-name`
**Created**: 2026-12-07
**Status**: Draft (clarified; one open question, see [Clarifications](#clarifications))
**Input**: Issue #2510 (grilled 2026-12-01, decisions 1-6) and the `Decided 2026-12-07` comment (decisions 7-9). Decisions 7-9 override the issue body where they differ: the Personal Agent may reply to the Session that messaged it, refusal copy names the agent plus its role, and tests are required (the issue's no-new-tests note is void since #1920). [ADR 0021](../../docs/adr/0021-personal-agent-accepts-peer-messages.md) records the channel and gets an addendum for the reply path. Tags: **[VERIFIED]** read in this worktree (`origin/main` at `979f473b0`); **[INFERENCE]** not read; **[GAP]** unknown, settled by the named task. Skippy-Brain recall ("Refract Personal Agent name peer messages spec") returned the 2026-12-01 decision note for #2510/#2515 (name everywhere, rules line, messageable behind a switch; the Rive character epic stays separate); it matches the issue and nothing else was relied on.

## Summary

The Personal Agent already has a name: its Session name, default "My Agent", renameable through `sessions.rename`. This slice makes that name the agent's identity. Settings > Personal Agent gains a **Name** field and a "Let other Sessions message `<name>`" switch. The name replaces generic wording wherever the agent itself is meant (pinned row, its accessible name, composer placeholder, empty states, refusal copy, OS notifications). The agent is told its name in its launch rules, every Project Session is told who the Personal Agent is, and with the switch on a Project Session can list and message the Personal Agent by name. The Personal Agent can reply to a Session that messaged it. Status and lifecycle tools keep refusing it, always. "Personal Agent" stays the role term for the Settings section and the docs.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Name the agent and see the name everywhere (Priority: P1)

A developer opens Settings > Personal Agent, types "Skippy" into Name and presses Enter. The pinned row, its screen-reader label, the composer placeholder, the empty state and every refusal now say "Skippy". Renaming the Session from the sidebar changes the same value, so the Settings field follows.

**Why this priority**: it is the point of the issue and every other story reads the name.

**Independent Test**: rename in Settings, assert each surface in FR-004 shows the new name without a reload; rename from the sidebar, assert the field follows.

**Acceptance Scenarios**:

1. **Given** the default name, **When** the developer saves "Skippy", **Then** the row reads "Skippy", its accessible name is "Skippy, Personal Agent", and the composer placeholder reads "Message Skippy".
2. **Given** the Personal Agent has no Project, **When** its chat shows the repo-only empty state, **Then** it reads "Skippy isn't linked to a Project".
3. **Given** the name is renamed from the sidebar, **When** Settings is open, **Then** the Name field shows the new value on the next render, with no second source of truth.
4. **Given** the field holds `"   "` or 41 characters or a control character, **When** the developer commits, **Then** nothing is saved, the stored name is unchanged, and a visible error tied to the field by `aria-describedby` says why.

---

### User Story 2 - Other Sessions can message the Personal Agent (Priority: P1)

With the switch on (the default), a Project Session lists Sessions, sees "Skippy" flagged as the Personal Agent, and sends it a message. The message reaches the Personal Agent in the existing peer envelope, labelled with the sender, under the Personal Agent's own approval mode.

**Why this priority**: the channel is the new behaviour; the name makes it addressable.

**Independent Test**: Rust unit tests over `list_value` and `check_target` with the switch on and off.

**Acceptance Scenarios**:

1. **Given** the switch is on, **When** a Project Session calls `refract_list_sessions`, **Then** the result contains the Personal Agent row with its name and `personal: true`.
2. **Given** the switch is on and the Personal Agent is running, **When** a Project Session calls `refract_send_session_message` with its id, **Then** the message is delivered in the peer envelope naming the sender.
3. **Given** the switch is off, **When** either tool runs, **Then** the Personal Agent is absent from the list and a send returns `not_found`, exactly as on `main` today. The switch is read at call time, so no restart is needed.
4. **Given** the switch is on, **When** any Session calls status, stop, pause, resume, archive, unarchive, delete or update on the Personal Agent, **Then** it is refused as today.
5. **Given** the Personal Agent is stopped, **When** a Session messages it, **Then** the send is refused with `session_not_running` and the Personal Agent is never started by a message.

---

### User Story 3 - The Personal Agent replies (Priority: P2)

A Project Session asks Skippy something. Skippy answers with `refract_send_session_message` to the sender id it read in the envelope.

**Independent Test**: `check_target` accepts a Project target from a Personal caller (see the open question for scope).

**Acceptance Scenarios**:

1. **Given** the switch is on and a Session messaged the Personal Agent, **When** the Personal Agent sends to the envelope's `session` id, **Then** the message is delivered.
2. **Given** any switch state, **When** the Personal Agent targets itself, **Then** the send is refused with `not_found`.

---

### User Story 4 - Both sides know the name (Priority: P2)

At launch the Personal Agent's rules say "Your name is Skippy. Other Sessions may message you." Every Project Session's rules say "Skippy is the developer's Personal Agent." A rename applies at each Session's next start.

**Acceptance Scenarios**:

1. **Given** the switch is on, **When** the Personal Agent launches, **Then** its rules carry the name line with the "may message you" sentence.
2. **Given** the switch is off at launch, **When** the Personal Agent launches, **Then** the line is "Your name is Skippy." with no messaging sentence, and Project Sessions carry no Personal Agent line.
3. **Given** a rename, **When** a running Session has not restarted, **Then** its rules still hold the old name and the tool refusals (which read the live name) stay authoritative.

---

### User Story 5 - Refusals name the agent and keep the role (Priority: P3)

Archiving or deleting the Personal Agent from the UI, or stopping/pausing/archiving/deleting it through an agent tool, is refused with "Skippy (your Personal Agent) can't be archived or deleted." (decision 8).

### Edge Cases

- **Name injection**: the name is interpolated into rules text and the envelope `from` attribute. Control characters (including newlines) are rejected so a name cannot start a new rules line; envelope attribute escaping is verified by task R04 with a name containing `"`, `<` and `&`.
- **Same name as a Project Session**: no uniqueness rule; the `personal: true` flag and the id tell them apart.
- **Switch toggled mid-conversation**: later sends obey the new value; a message already delivered stays.
- **Missing or unknown `kind`**: stays hidden and unreachable (fail closed); only `kind == "personal"` is ever listed or targeted.
- **Rename while the Settings field is being edited**: the sidebar value wins on the next render; an uncommitted edit is discarded by Escape or blur-with-invalid value.
- **Old settings file without the new key**: loads with the switch on (the documented default); no migration is needed.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Personal Agent's name is its Session name. No second field stores it. Renaming the Session (sidebar) and editing the Settings Name field write the same value through `sessions.rename`. [VERIFIED `ipc/personal_agent.rs:10` default, `sessions_lifecycle.rs:27,220`]
- **FR-002**: The name is trimmed, 1 to 40 Unicode characters, and contains no control characters. Rust enforces it in `sessions.rename` for the Personal Agent Session only (Project Session rename is unchanged); the Settings field enforces the same rule before sending. Both read one documented limit.
- **FR-003**: Settings > Personal Agent shows a Name field (visible label, error tied by `aria-describedby`) and a switch "Let other Sessions message `<name>`", on by default. The field reuses the validated-field pattern of `NumberUnitField` through a shared component in `src/renderer/components/`, not a copy. [GAP T-U02 reads `NumberUnitField.tsx:82-83`]
- **FR-004**: The name replaces generic wording where the agent itself is meant, and updates live on rename: the pinned row and its accessible name ("`<name>`, Personal Agent"); the composer placeholder ("Message `<name>`"); empty states ("`<name>` isn't linked to a Project"); the cleanup-model reason; refusal copy (FR-012). The chat header already shows the Session name. OS notifications resolve the Session name from the registry per the issue [INFERENCE, `events.rs` not read; task R10 reads it]; a test pins that they show the new name. "Personal Agent" stays the role term in the Settings section title and in `CONTEXT.md`.
- **FR-005**: A Settings field `personalAgentMessageable` (Rust `personal_agent_messageable`, default `true`) is the switch. It follows the pattern of the orb switches (`store/personal_agent_orb.rs`, `settings.rs:109`). A missing or non-boolean value loads as `true`.
- **FR-006**: Rust reads the switch at call time in `refract_list_sessions` and `refract_send_session_message`. Turning it off needs no restart.
- **FR-007**: With the switch on, `refract_list_sessions` lists the Personal Agent to Project callers, flagged `personal: true`, with its name. With it off, behaviour matches today.
- **FR-008**: With the switch on, `check_target` accepts the Personal Agent as a send target from a Project caller. A Personal caller targeting itself is `not_found`. The existing rule that a stopped target is refused with `session_not_running` is unchanged.
- **FR-009**: `refract_get_session_status` and every lifecycle tool (stop, pause, resume, archive, unarchive, delete, update) keep refusing the Personal Agent, whatever the switch says. They keep using the fail-closed `is_personal`; only list and send use the new reachability test. [VERIFIED `sessions.rs:218,240,346`, ADR 0021]
- **FR-010**: Launch rules carry the name: the Personal Agent gets "Your name is `<name>`. Other Sessions may message you." (second sentence only while the switch is on); every Project Session gets "`<name>` is the developer's Personal Agent." (only while the switch is on). Per-kind text never goes through the one shared rules file, so concurrent Sessions of different kinds cannot overwrite each other. A rename applies at the next start.
- **FR-011**: The Personal Agent can reply to a Session that messaged it, through `refract_send_session_message` to the `session` id in the peer envelope. Under variant A of OQ-1 the Personal Agent's own reach is not gated by the switch (the switch gates inbound messages and its listing only), so a reply works in both switch states; under variant B a reply works only to Sessions that messaged it while the switch was on. Lifecycle tools still refuse it both ways. [VERIFIED `envelope.rs:16-19` carries `from` and `session`]
- **FR-012**: Every refusal that names the Personal Agent uses "`<name>` (your Personal Agent) can't be `<verb>`." Surfaces: `sessionActions.ts` `PERSONAL_AGENT_PROTECTED_REASON` (:56), `session-cleanup-model.ts:36`, Rust `PERSONAL_AGENT_PROTECTED_MESSAGE` (`store/session_kind.rs:60`) and `handoff_target.rs:60`, and the agent-tool refusals for stop, pause, archive and delete. [VERIFIED anchors; GAP T-R06 lists every refusal site]
- **FR-013**: The Name field and switch meet WCAG 2.1 AA: visible label, error via `aria-describedby`, error announced politely, switch has an accessible name that includes the agent's name, focus order follows the section.
- **FR-014**: Every changed or new behaviour has a co-located unit test; the pinned contracts in `sessions.test.rs` and `sessions_send.test.rs` are updated, not re-pinned.
- **FR-015**: No new dependency, capability, CSP change or IPC command beyond `settings.setPersonalAgentMessageable`. The envelope format is unchanged.

### Key Entities

- **Personal Agent name**: the Personal Agent Session's `name`. Validated on write, read live by every surface and refusal.
- **Messageable switch**: boolean in app settings; gates list and send only.
- **Peer rules line**: one sentence per Session kind, built at launch from the name and the switch.

## Clarifications

Resolved from decisions 1-9 and the verified code; each "Spec default" is a derivation, not a new product decision.

1. **Where is the name stored?** Decision 1: the Session name, no new field.
2. **Validation limits.** Issue: 1 to 40, trimmed, not empty. Spec default: count Unicode characters; reject control characters because the name enters rules and envelope text.
3. **When does the field commit?** Spec default: Enter or blur commits a valid value; Escape reverts; an invalid value never commits and keeps its error visible.
4. **Rules line when the switch is off at launch.** Decision 3 wording says "may message you", which would be false. Spec default: drop the sentence (Personal Agent) or the whole line (Project Sessions). Tool refusals stay authoritative if the switch changes later.
5. **Per-kind rules vs one shared file.** `rules.rs` writes one `refract-rules.md` for all Sessions [VERIFIED `rules.rs:23-100`]; per-kind text needs its own file(s) (FR-010).
6. **Character names.** Spec 152 character/pack names stay independent of this name (`CONTEXT.md`).
7. **Switch off, reply path.** Off means "matches today": nobody can message it, and the list omits it.

### Open question (not guessed)

**OQ-1. How wide is the Personal Agent's own reach?** Decision 7 says it "cannot list or message other Project Sessions". On `main` the Personal Agent as a *caller* can list every Project and message any running Project Session, and tests pin that (`sessions.test.rs` `a_personal_caller_lists_every_project...`, `sessions_send.test.rs` `the_personal_agent_reaches_a_running_session_in_any_project`) [VERIFIED]; ADR 0021 says it "holds tools across every Project". Either decision 7 only says the new switch adds no reach beyond replying (current reach unchanged) or it narrows the Personal Agent to reply-only. **Spec default (variant A)**: current reach is unchanged and nothing in this slice narrows it; the reply path is then covered by it. **Variant B** (narrow to senders only) needs a per-Personal-Agent record of Session ids that messaged it and changes two pinned tests; the plan prices it in [plan.md](./plan.md#variant-b-if-stuart-narrows-the-personal-agent). Stuart decides before task R03 starts; R03 is written for A.

## Success Criteria *(mandatory)*

- **SC-001**: Renaming to a valid name changes every FR-004 surface in one render, with no reload (renderer tests, live check).
- **SC-002**: An invalid name (empty, whitespace, 41 chars, control character) never reaches the registry from either entry point (renderer and Rust tests).
- **SC-003**: With the switch on a Project Session lists and messages the Personal Agent; with it off the Personal Agent is absent and a send is `not_found` (Rust tests on both settings).
- **SC-004**: Status and every lifecycle tool refuse the Personal Agent in both switch states (Rust tests).
- **SC-005**: The Personal Agent's launch args carry its name line; Project launch args carry the Personal Agent line only while the switch is on; the shared rules file is never rewritten with per-kind text (Rust tests).
- **SC-006**: The Name field passes an accessibility check: label, `aria-describedby` error, announced error (renderer test plus live check).
- **SC-007**: The live check proves rename-to-surfaces, the switch, and a real Project-to-Personal message in the running app (`scripts/verify-tauri-2510.mjs`).

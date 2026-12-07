# Implementation Plan: Name the Personal Agent and let Sessions message it (#2510)

**Branch**: `docs/2510-spec` (docs); implementation lanes branch from `origin/main` | **Date**: 2026-12-07 | **Spec**: [spec.md](./spec.md)
**Input**: spec 153 (clarified, one open question), [ADR 0021](../../docs/adr/0021-personal-agent-accepts-peer-messages.md) plus its reply-path addendum, [contracts/name-and-messaging.md](./contracts/name-and-messaging.md). Citations are as read in this worktree (`origin/main` at `979f473b0`). **VERIFIED** = read; **INFERENCE** = not read; **GAP** = unknown a named task settles.

## Summary

No new entity and no new IPC command beyond one settings setter. The name is the existing Session name; the switch is one more settings boolean shaped like the orb switches; the channel is a change to two pure filters (`list_value`, `check_target`) that now take the switch as an input; the rules lines need a Session-kind input threaded to the launch args; the renderer swaps generic strings for the live name and gains a Name field built from a shared validated-field component.

## Technical Context

**Language/Version**: Rust (Tauri backend), TypeScript/React (renderer). **Storage**: existing registry (Session name) and settings store (new boolean). **Testing**: `cargo test` scoped to the touched modules; Vitest co-located; one scripted live check. **Constraints**: files stay under 600 lines (`check:file-size`); comments are "why" only; every UI element comes from `src/renderer/components/`; no dependency, capability or CSP change.

## Constitution Check

Gate: [constitution](../../.specify/memory/constitution.md) (3.1.0).

| Principle | Result |
|---|---|
| OMP is the engine, Refract is the host | Pass: rules reach omp through the existing single `--append-system-prompt` path; no omp RPC change; approval mode untouched, the Personal Agent keeps its own. |
| Every launch passes `--approval-mode` explicitly | Unchanged. |
| Tests and typecheck gate `main` | Pass: FR-014, join J02. |

No violation, so no Complexity Tracking row.

## Verified anchors

| Claim | Evidence |
|---|---|
| Name = Session name, default "My Agent", renamed via `sessions.rename` | `ipc/personal_agent.rs:10`, `ipc/sessions_lifecycle.rs:27,220` |
| `is_personal` fails closed (`kind != "project"`), used by list (`sessions.rs:218`), status lookup (`:346`) | `agent_tools/sessions.rs:218,240,346` |
| `check_target(rows, from, target)` is a pure function, `NOT_FOUND` for personal targets; tested | `agent_tools/sessions_send.rs:51`, `sessions_send.test.rs:266-292` |
| Personal caller already lists and messages every Project Session | `sessions.test.rs:241-257`, `sessions_send.test.rs:274-284` |
| Peer envelope carries `from` and `session` | `agent_tools/envelope.rs:16-19` |
| Rules are one shared file `refract-rules.md` plus stacked/staff blocks, one `--append-system-prompt` | `omp/token_guard/rules.rs:6-30`, `args.rs:14-24` |
| `launch_args(data_dir, stacked, staff_names)` is called from `process_args.rs:181` with `opts: &OmpProcessOptions` | `omp/process_args.rs:181`, `omp/process.rs:61-95` |
| `launch_hook.rs:46` already branches on `is_personal` | `mcp_policy/launch_hook.rs:46` |
| Protected-refusal text single source on the Rust side | `store/session_kind.rs:60` (`PERSONAL_AGENT_PROTECTED_MESSAGE`), `handoff_target.rs:58-61` |
| Renderer strings: `PersonalAgentRow.tsx:14,34,40,53`; `session-cleanup-model.ts:36`; `sessionActions.ts:56`; `RequiresRepository.tsx:19`; `PersonalAgentSection.tsx:24-45` | read |
| Validated-field pattern: `aria-describedby` (hint + error ids) and `aria-invalid`, Enter/blur commit | `NumberUnitField.tsx:82-83,90-92` |
| Switch pattern to copy: orb switches (`personal_agent_orb.rs`, `settings.rs:109,305,422`, `tauri-bridge/index.ts:321` `setPersonalAgentOrb`, `SettingSwitchRow`) | read |

Not read, so **GAP**: where the `SessionAgent` reaches settings at call time (R03); how `sessions.rename` validates names today (R02); every Rust refusal site for stop/pause/archive/delete (R06); where `OmpProcessOptions` is built per Session (R08); how `ChatHeader`, the composer placeholder and the notification title read the name (U05, R10).

## Design

### Name and validation (FR-001, FR-002)

One Rust function `validate_personal_agent_name(&str) -> Result<String, NameError>` (trim, 1-40 `chars()`, no `char::is_control`) next to `PERSONAL_AGENT_NAME` in `ipc/personal_agent.rs`. `sessions.rename` calls it only when the target Session is the Personal Agent. A matching pure TS function in `src/shared/` returns the same error codes; both carry the same fixtures (contract file), so drift fails a test.

### Switch (FR-005, FR-006)

`Settings.personal_agent_messageable: bool`, default `true`, parsed like `personal_agent_orb::parse` (missing or non-bool is `true`). New IPC `settings.setPersonalAgentMessageable(enabled)` modelled on `settings.setPersonalAgentOrb`, constant in `src/shared`, handler registered in Rust (parity gate). Tools read it at call time through the manager's settings handle [GAP R03].

### Channel (FR-007 to FR-011)

- New helper `is_personal_agent(summary)`: `kind == "personal"` exactly (stays fail closed; the old `is_personal` is unchanged and still guards status and lifecycle).
- `list_value(..., personal_reachable: bool)`: a Project caller sees the `personal` row only when `personal_reachable`; the row gains `"personal": true`. A Personal caller never sees its own row (unchanged).
- `check_target(..., personal_reachable: bool)`: allows a `personal` target from a Project caller when `personal_reachable`; self-target stays `not_found`; running check unchanged.
- Description text of `refract_list_sessions` and `refract_send_session_message` mentions the Personal Agent row and the reply; the two tests that assert description text are updated.
- Variant A (spec default for OQ-1): a Personal caller keeps today's reach, so replying needs no new code.

### Variant B (if Stuart narrows the Personal Agent)

Add a per-Session `HashSet<String>` of sender ids on the Personal Agent's `SessionAgent`, filled when a peer envelope is delivered to it; the Personal caller's `check_target` and list accept only those ids. This changes `sessions.test.rs` `a_personal_caller_lists_every_project...`/`..._keeps_the_project_filter...` and `sessions_send.test.rs` `the_personal_agent_reaches_a_running_session_in_any_project`, and costs one extra task (R03b). Not built unless decided.

### Rules lines (FR-010)

`rules::content` stays the shared block. New `PeerNotice` enum (`PersonalAgent { name, messageable }`, `Project { personal_name: Option<String> }`) is a new input to `token_guard::args::launch_args`, carried on `OmpProcessOptions` and read at `process_args.rs:181`. Each variant that adds a line writes its own file (`refract-rules-personal.md`, `refract-rules-project.md`) with `write_atomic_if_changed`; the shared file is unchanged, so a Personal and a Project Session launching together never overwrite each other. The blocks stay in the single `--append-system-prompt`. [GAP R04 checks omp reads the file at launch only]. The name is escaped or validated before interpolation (validation rejects control characters already).

### Refusal copy (FR-012)

Rust: `PERSONAL_AGENT_PROTECTED_MESSAGE` becomes `personal_agent_protected_message(name, verb)` returning "`<name>` (your Personal Agent) can't be `<verb>`."; callers pass the live name from the registry. Renderer: `PERSONAL_AGENT_PROTECTED_REASON` becomes a function of the name; `session-cleanup-model.ts` reason likewise. One shared TS builder, one Rust builder, the same fixture strings tested on both sides.

### Renderer (FR-003, FR-004, FR-013)

- Shared `ValidatedTextField` in `src/renderer/components/` (label, hint, error id, `aria-describedby`, `aria-invalid`, Enter/blur commit, Escape revert, `role="status"` error), extracted from the id/`aria-describedby` logic of `NumberUnitField`; `NumberUnitField` is migrated onto the shared pieces it shares, with its tests unchanged.
- `PersonalAgentSection`: new "Name" group (the field) and "Messages from other Sessions" group (`SettingSwitchRow`, label "Let other Sessions message `<name>`"); intro text updated.
- `usePersonalAgentName()` selector over the sessions store (the one `kind === 'personal'` session's `name`, fallback "My Agent"); every wording surface calls it: `PersonalAgentRow` (placeholder text, announcement "Starting `<name>`", `aria-label` "`<name>`, Personal Agent"), `RequiresRepository`, `session-cleanup-model`, `sessionActions`, composer placeholder.
- Renderer-only writes go through `sessions.rename`; no new bridge method for the name.

### Live check

`scripts/verify-tauri-2510.mjs`, modelled on the existing `verify-tauri-*.mjs` scripts and run per `skill://refract-tauri-live-check-isolation` (own copy of the exe, scratch data dir and WebView2 profile). It renames in Settings and asserts each surface, toggles the switch, and sends a real Project-to-Personal message through the tool router.

## Project Structure

```
specs/153-personal-agent-name-2510/{spec,plan,tasks,analysis}.md, contracts/name-and-messaging.md
src-tauri/src/ipc/personal_agent.rs            (+ validate fn)   src-tauri/src/ipc/sessions_lifecycle.rs
src-tauri/src/store/{settings.rs,personal_agent_messageable.rs}  src-tauri/src/store/session_kind.rs
src-tauri/src/agent_tools/{sessions.rs,sessions_send.rs,handoff_target.rs,sessions_end*.rs}
src-tauri/src/omp/{process.rs,process_args.rs,token_guard/{args.rs,rules.rs}}
src/shared/{ipc constants, personal-agent-name.ts}
src/renderer/components/ValidatedTextField.tsx
src/renderer/features/{settings,sessions,session-cleanup,personal-agent,chat}/...
scripts/verify-tauri-2510.mjs
```

## Risks

1. **Prompt injection through the name** (rules text, envelope `from`): validation rejects control characters; R04 tests `"`, `<`, `&` against the envelope.
2. **Stale rules after rename or toggle**: accepted by decision 3; refusals read the live name and the switch.
3. **Shared rules file clobbering**: avoided by per-kind files (FR-010).
4. **Parity gate**: the new IPC constant and its Rust handler land in one lane (R), see tasks.
5. **Open question OQ-1** changes two pinned tests; R03 is written for variant A and is blocked on Stuart's answer only if he picks B.

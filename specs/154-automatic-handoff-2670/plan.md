# Plan: Automatic handoff when it is safe (#2670)

**Input**: [spec.md](./spec.md). Tags: **[VERIFIED]** read at `origin/main` `acbfc65e5`; **[GAP]** settled by the named task.

## Approach

One Rust-side state machine decides; the renderer shows. The call count already lives in Rust, so the trigger, the notice, the tool and the forced path are Rust. The renderer adds a setting switch, banner copy and the failure banner.

1. **Trigger**: after each completed assistant message the counter bumps (`session/token_guard.rs:61-64`, `omp/token_guard/counter.rs:28-33`). A new `auto_handoff` state (per Conversation, reset in `on_conversation_reset`, `token_guard.rs:69-79`) decides: at `calls >= 500` with the setting on and no notice yet, queue the notice and record `notified_at_calls`. The 500 constant is `LONG_CONVERSATION_BANNER_CALLS` in `src/shared/tokenGuard.ts:57`; Rust has only `LONG_CONVERSATION_CALLS = 300` (`counter.rs:7`), so T-R01 adds the Rust constant `AUTO_HANDOFF_CALLS = 500` and `AUTO_HANDOFF_GRACE = 100`, and a parity test reads `tokenGuard.ts` as text so the two cannot drift. `tokenGuard.ts` is 569 lines (cap 600): the TS side gains no code.
2. **Notice**: `handoff_queue.rs:73-78` (`take_pending_notice`, `with_notice`) prefixes pending notice lines to the agent's next prompt; the existing `notice_with` helper (`handoff_queue.rs:141-150`) formats failure notices. The threshold notice uses the same queue (`AgentState.pending_agent_notice`), so it is injected exactly like today's notices, once.
3. **Tool** `refract_handoff` `{ summary }`: a native host tool like `refract_staff_names`. Declared by `agent_tools/handoff_tool_schema.rs` (name, description, parameters) and run by `agent_tools/handoff_tool.rs`, dispatched in `router_native.rs:21-41` (a new match arm beside `staff_names_schema::STAFF_NAMES`, line 38). It validates, then stores the summary in the auto-handoff state and defers the handoff to the next settle through the deferral slot (`handoff_queue.rs:156-209`, `run_settled_handoff`).
4. **Forced path**: `on_turn_settled` (`token_guard.rs:143-155`, one call per genuine settle) also checks `calls >= notified_at_calls + 100` with no handoff done, in the same claim that the shake uses, and runs `SessionAgent::hand_off` (`handoff.rs:23-70`, idle-only) with a "forced" marker in the summary. It runs only at a settle, so it never interrupts a turn.
5. **Cancel and restart**: a new step in the handoff (`handoff.rs`, automatic and forced handoffs only) runs in this order: write the summary; cancel this Session's running subagents through the Pause path (`pause_subagents.rs:69-70`, `cancel_subagent`) and the `background: true` ones (`session/subagents.rs:84`); `proc.stop()` (tree-kill, `omp/process.rs:463-530`, this Session's own omp PID only); then launch the new Conversation via the Stopped-launch path (`start_with_message.rs:40-48`). If the summary fails, nothing is stopped. Manual **Hand off now** keeps today's path.
6. **Carry-over**: the new Conversation starts inside the same `SessionAgent` (`start_conversation_then_send`, `start_with_message.rs:32`), so state held in `AgentState` is untouched: `goal` (`agent/mod.rs:107`, `session::goal::State`), `working_mode` (`mod.rs:121`, `session::working_mode::State`, persisted by `working_mode/store.rs:72`), and Away mode (`WorkingMode::Away`, `src/shared/workingMode.ts:4`; Away is a Working mode value, so one test covers both). The checklist is in `ChecklistStore` keyed by Session (`agent_tools/mod.rs:36`). **[GAP]** T-R05 proves each survives with a test; if the handoff resets one, that task fixes it.
7. **One per Conversation / failure**: `in_progress`, `done`, `failed` flags in the auto-handoff state (FR-010, FR-011). The manual path (`ipc/token_guard.rs:48`, `tokenGuard.handoff`) sets the same flag, so a second trigger is a no-op. Failure notice reuses `failure_reason`/`notice_with` (`handoff_queue.rs:130-150`).
8. **Setting**: Rust `Settings.auto_handoff` (`store/settings.rs:62`, pattern `store/idle_stop.rs:7`, `KEY`), renderer `Settings.autoHandoff?: boolean` (`src/shared/model.ts:138`, pattern `personalAgentMessageable?`), switch built from the shared `SettingSwitchRow` component in the Settings Agent section (the personal-agent section is the nearest pattern, `features/settings/PersonalAgentSection.tsx`). **[GAP]** T-U01 picks the section and confirms the shared switch component's name.
9. **Tool visibility**: `ToolAccess` (`agent_tools/mod.rs:55-60`) gains `auto_handoff: bool`; `tools_for` (`mod.rs:83-97`) pushes `refract_handoff` only when it is true at Conversation start, and `overlay::render` (`overlay.rs:15-23`) iterates `tools_for`, so the approval overlay follows. There is no mid-session `set_host_tools` re-send (see Director rulings); the tool reads the setting at call time and refuses when it is off.
10. **Renderer**: `LongConversation.tsx` (the Status chip and the banner) and `ComposerBannerSlot.tsx` / `composerBanners.ts` own the copy. With the setting on the banner reads "Automatic handoff is on" and keeps **Hand off now**; off is unchanged. The handoff failure text already exists (`handoffError` in the token-guard store); the new event only drives `done`/`failed` phases.

## Contracts

| Name | Value |
|---|---|
| Setting key | `autoHandoff` (JSON, `Settings.autoHandoff`), Rust `auto_handoff`, default true |
| Setting IPC | `settings.setAutoHandoff` (boolean), pattern of `settings.setIdleStopMinutes` |
| Event | `token-guard:auto-handoff` (`events.rs:43`, `ipc.ts:576`): `{ sessionId, conversationId, phase: 'notified'\|'started'\|'done'\|'failed', forced: boolean, reason?: string }` |
| Tool | `refract_handoff`, input `{ summary: string }` (1..12000 chars), result `{ ok: true }` or `{ ok: false, reason }` |
| Constants | `AUTO_HANDOFF_CALLS = 500`, `AUTO_HANDOFF_GRACE = 100` (Rust, parity-tested with `tokenGuard.ts:57-59`) |
| Notice text | one line, starts `Long conversation:`, contains the call count and `100` |

## Security

- **Tool input**: `serde_json` strict shape: an object with exactly `summary`, a non-empty string, at most 12,000 characters, control characters other than newline and tab stripped; anything else is `invalid_input`. The summary is data, never executed; it only becomes the first prompt of the new Conversation, the same as the manual summary.
- **Refusal path**: below the threshold, with the setting off, when a handoff is in progress or done, and on a Session with no live agent, the tool returns `{ ok: false, reason }` and changes nothing. A tool call never targets another Session: the router passes the calling Session's agent (`run_native(agent, …)`), and the tool takes no session id argument.
- **Cancel scope**: the cancel walks only this `SessionAgent`'s own subagent summaries (`with_subagents_state`), never the registry, so another Session's subagents and jobs are not reachable by construction. Cancelling is not approval-gated because it ends work the Session itself started.
- **Trust**: the threshold notice is Refract's own text; it carries no user-controlled content. The tool never reads files or runs commands.
- No capability, CSP or dependency change (Principle V).

## Verification

Rust unit tests co-located with each module; renderer vitest on the banner; the contract parity test; one live check on a private exe copy (`scripts/verify-tauri-2670.mjs`, a recorded-frame fake `omp` with a forced low threshold through the `REFRACT_TEST_AUTO_HANDOFF_CALLS` seam below). `pnpm ci:local` as the merge gate.

## Director rulings (2026-12-08)

- **R03 result (ruling (d))**: omp RPC has no command to list or cancel background jobs (`cancel_subagent` covers subagents only), and `hand_off` reuses the live omp process with `new_session`, so jobs would survive. Automatic and forced handoffs therefore restart this Session's omp process after the summary is written, which kills its job children. Carry-over (checklist, goal, Away mode, working mode) is tested through the Stopped-launch path. Manual handoff keeps today's path; its job gap goes in the follow-up issue.
- **Registration at start**: `refract_handoff` is registered with the other host tools at Conversation start whenever the setting is on; before the threshold it is refused. No mid-session re-send. A mid-Conversation ON applies next Conversation; OFF stops the notice and the forced handoff at once and the tool refuses with "Automatic handoff is off".
- **Seam design**: `REFRACT_TEST_AUTO_HANDOFF_CALLS` overrides `AUTO_HANDOFF_CALLS`. A pure function `threshold(is_debug, env_value)` returns the default when `is_debug` is false, and the env read sits under `cfg(debug_assertions)`. Any renderer override is gated out of production builds.
- **Seam security note**: the variable can only lower the handoff threshold, never reaches a capability, and is inert in release. `security-auditor` reviews it specifically.

## Files approaching the cap

`src/shared/tokenGuard.ts` (569 lines): no additions. `src-tauri/src/session/agent/mod.rs` (about 570 lines, `with_lane_state!` at line 567): add the new state field via one line and keep the logic in `session/auto_handoff.rs`. `handoff_queue.rs` (439 lines) and `handoff.rs` (112): small additions only.

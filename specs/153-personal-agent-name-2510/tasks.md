# Tasks: Name the Personal Agent and let Sessions message it (#2510)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [contracts/name-and-messaging.md](./contracts/name-and-messaging.md)
Each task is for a fresh, narrow worker. Constraints for all: tests are required on `main` (AGENTS.md "Testing") and run green before a task closes; comments say why only; files stay under 600 lines (`check:file-size`); every UI element comes from `src/renderer/components/`; no dependency, CSP or capability change; one cargo job at a time on the shared cache (lane R never runs cargo beside another cargo job); live checks follow `skill://refract-tauri-live-check-isolation` and the scratch rules (`%TEMP%\scratch\<task>\`, tidied). Cite spec FR/SC ids in commit bodies.

## Lanes

| Lane | Tasks | Needs cargo | Starts when |
|---|---|---|---|
| **R** Rust | R01-R10 | yes, one job at a time | now |
| **U** Renderer | U01-U09 | no (vitest, typecheck) | now against the contract and a fake bridge; its wire task U03 needs R01 on the branch |
| **J** Join | J01-J05 | yes | R and U are done |

If lanes become stack layers, R is the lower layer and U sits on R. R01 (contract constant, `Settings` type, Rust handler) lands first and small so that U typechecks and the IPC parity gate passes on each layer alone: R owns both halves of every IPC wire; U never adds a constant without its Rust handler.

## Lane R: Rust

- [x] **R01** Wire the switch. `src-tauri/src/store/personal_agent_messageable.rs` (new, parse like `personal_agent_orb.rs`), `src-tauri/src/store/settings.rs` (field `personal_agent_messageable`, default true), the settings IPC handler `settings.setPersonalAgentMessageable`, `src/shared/` constant and `Settings` type field (parity). Tests co-located: missing, non-bool and false values load; setter persists and returns the settings; reopen keeps it. FR-005, FR-015.
- [x] **R02** Name validation. `src-tauri/src/ipc/personal_agent.rs` (`validate_personal_agent_name`), `src-tauri/src/ipc/sessions_lifecycle.rs` (call it in `sessions_rename` only for the Personal Agent; first read how `sessions_rename` validates today and keep Project behaviour). Tests: the contract fixtures; a Project rename of 41 characters behaves as before; a Personal rename of `"   "` is refused and the stored name is unchanged. FR-001, FR-002, SC-002.
- [x] **R03** Channel filters. `agent_tools/sessions.rs` (`is_personal_agent`, `list_value(.., personal_reachable)`, the `personal: true` row, descriptions), `agent_tools/sessions_send.rs` (`check_target(.., personal_reachable)`), and the call sites that read the switch at call time through the manager's settings handle (first read how `SessionAgent` reaches settings). Update the pinned tests, do not re-pin: `sessions.test.rs` `a_project_caller_lists_as_before_and_never_sees_the_personal_row` becomes switch-conditional; `sessions_send.test.rs` `a_project_caller_reaches_the_same_targets_and_never_the_personal_agent` splits into switch on and off; the two description tests are updated. New tests: switch on lists and sends; off matches today; Personal self-target `not_found`; missing/unknown `kind` still hidden; a stopped Personal Agent is `session_not_running` and not started. FR-006 to FR-008, SC-003.
- [x] **R04** Envelope hardening. `agent_tools/envelope.rs` and its test: a Personal Agent name with `"`, `<`, `&` and a tag-like string round-trips in `from`; if the attribute is not escaped, fix it. FR-011, spec Edge Cases.
- [x] **R05** Status and lifecycle stay closed. `agent_tools/sessions.rs` `find_listed`, `sessions_end*.rs`, `sessions_update.rs`: tests that with the switch on every one of status, stop, pause, resume, archive, unarchive, delete and update refuses a Personal target (and a Personal caller's own id). FR-009, SC-004. Adds tests only unless a gap appears.
- [x] **R06** Refusal copy, Rust. `store/session_kind.rs` (`personal_agent_protected_message(name, verb)`), `agent_tools/handoff_target.rs`, `agent_tools/sessions_end*.rs`, and every other site found by grepping `Personal Agent cannot`. Callers pass the live name from the registry. Tests: the contract strings for each verb, with the default and a custom name. FR-012.
- [x] **R07** Rules: peer notice. `omp/token_guard/rules.rs` (new `PeerNotice`, per-kind file writers), `omp/token_guard/args.rs` (`launch_args(.., peer)`), tests for the contract table: Personal with switch on/off, Project with switch on/off, the shared `refract-rules.md` text unchanged, two kinds launching in turn never change the other's file, rename rewrites only the per-kind file. FR-010, SC-005.
- [x] **R08** Thread the kind. `omp/process.rs` (`OmpProcessOptions` gains the peer notice), `omp/process_args.rs:181` (pass it), and the place that builds the options per Session (first find it) reading name, kind and the switch from the registry and settings. Test: a Personal and a Project Session build different args from the same data dir; a Session of unknown `kind` gets no peer line (fail closed). FR-010.
- [x] **R09** `launch_hook.rs` and other `is_personal` users keep their meaning. Read each remaining `is_personal` caller (`mcp_policy/launch_hook.rs:46` and the rest of the grep) and assert by test that none of them started to treat a messageable Personal Agent differently. Adds tests only.
- [x] **R10** OS notification name. Read `events.rs` (the notification title resolver) and add a test that a renamed Personal Agent's notification title uses the new name. Fix only if the test fails.
- [x] **R11** Lane R gate. `cargo fmt --check`, `cargo clippy -p <crate> --all-targets -- -D warnings`, `cargo test` scoped to the touched modules (one cargo job; confirm no other lane is building first), `check:file-size`, IPC parity gate. List files over 600 lines. Report any item left over. Depends on R01-R10.

## Lane U: Renderer

- [x] **U01** Shared name rule. `src/shared/personal-agent-name.ts` plus co-located test with the contract fixtures (identical table to R02). FR-002.
- [x] **U02** Shared field. `src/renderer/components/ValidatedTextField.tsx` plus test: visible label, `aria-describedby` joining hint and error ids, `aria-invalid`, Enter/blur commit, Escape revert, polite `role="status"` error, invalid never commits. First read `NumberUnitField.tsx:60-118`; migrate `NumberUnitField` onto the pieces it shares and keep its existing tests green. FR-003, FR-013.
- [x] **U03** Bridge and store. `tauri-bridge/index.ts` and the settings store: `setPersonalAgentMessageable` modelled on `setPersonalAgentOrb`; fake bridge updated. Needs R01's constant on the branch. Tests: store setter writes the field and rolls back on failure like the orb setter.
- [x] **U04** Name selector. `src/renderer/features/personal-agent/usePersonalAgentName.ts` plus test: returns the Personal Session's `name`, falls back to "My Agent" before it exists, updates on rename. FR-004.
- [x] **U05** Wording surfaces. `sessions/PersonalAgentRow.tsx` (placeholder text, "Starting `<name>`" announcement, `aria-label` "`<name>`, Personal Agent"), `components/RequiresRepository.tsx`, `session-cleanup/session-cleanup-model.ts` and the composer placeholder in `chat/MessageInput.tsx` (read where the textarea placeholder is set; `MessageInput.tsx` is baselined and must not grow, so put new logic in a small helper file). Tests for each string with the default and a custom name; a rename test per surface. Confirm `ChatHeader.tsx` already shows the Session name and add a test if none pins it. FR-004, SC-001.
- [x] **U06** Refusal copy, renderer. `sessions/sessionActions.ts` (`PERSONAL_AGENT_PROTECTED_REASON` becomes `personalAgentProtectedReason(name)`), `session-cleanup-model.ts`, and each caller and test that imported the constant (clean cutover, no alias). Contract strings. FR-012.
- [x] **U07** Settings section. `settings/PersonalAgentSection.tsx`: Name group (`ValidatedTextField`, commits through `sessions.rename`, follows sidebar renames) and the "Let other Sessions message `<name>`" `SettingSwitchRow`; intro text updated; section stays under 600 lines (split a `PersonalAgentNameGroup.tsx` if needed). Tests: valid save, each invalid input keeps the stored name and shows the error, error id wired to `aria-describedby`, switch writes the setting, label shows the current name, a sidebar rename updates the field. FR-003, FR-013, SC-002, SC-006.
- [x] **U08** Live-rename coverage. One renderer test that mounts row, empty state, composer placeholder and Settings field together, renames once, and asserts every string changed. SC-001.
- [x] **U09** Lane U gate. `pnpm typecheck`, scoped `vitest` over `src/renderer/features/{settings,sessions,session-cleanup,personal-agent,chat}`, `src/renderer/components`, `src/shared`, `check:file-size`, IPC parity gate, and the renderer lint for the touched files. List files over 600 lines. Depends on U01-U08.

## Join

- [x] **J01** Merge R and U (stack or rebase), run the IPC parity gate and `pnpm typecheck` on the joined tree.
- [x] **J02** `ci:local` once on the joined tree. (Every step passed; cargo steps ran with `CARGO_BUILD_JOBS=1` after a paging-file OOM at 2.)
- [x] **J03** Live check. Write `scripts/verify-tauri-2510.mjs` modelled on the existing `verify-tauri-*.mjs` scripts (read two first), run on its own copy of the exe with a scratch data dir and WebView2 profile: rename in Settings and assert row, accessible name, empty state, composer placeholder, refusal text; toggle the switch and assert the list tool's result with it on and off; send a real Project-to-Personal message and a reply. Screenshots to the scratch folder. SC-001, SC-003, SC-007. Result: 28 checks pass; the one failure, the real registry's modification time changing with its size unchanged, came from the developer's own Refract app running during the check (follow-up #2763).
- [x] **J04** Docs reconcile. Check `CONTEXT.md` and ADR 0021's addendum still match what shipped (FR wording, refusal strings, reach decision); set the `docs/PLAN.md` row to done with the PR numbers.
- [x] **J05** Five-reviewer gate, converge, merge. Report open items.

## Dependencies

R01 before U03; R01-R10 before R11; U01-U08 before U09; R11 and U09 before J01; J01 to J05 in order. R02 and U01 share fixtures and are checked against the same contract table.

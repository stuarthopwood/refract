# Tasks: Agents archive, stop, pause, resume and delete Sessions (#1860)

Test work is part of each task (AGENTS.md Testing rule: new logic gets co-located unit tests using the shared test utilities; every guard's test must fail when the guard is removed, proven by mutating then restoring). Run tasks in order within a phase; phases run in order. Files stay under the 600-line cap: `ipc/sessions_lifecycle.rs` (582), `agent_tools/router.rs` (556), `ipc/sessions_agent.rs` (516) and `store/registry.rs` (557) are near it, so Phase 1 extracts first and none of them grows. None is in `scripts/file-size-baseline.json`, so none may be added to it. Do not run `ci:local` before T031. Commit and push after each phase (`feat(sessions): ... (#1860)`).

## Phase 1: Make room and expose the existing actions (no behaviour change)

- [X] T001 (done; no test: prototyping rule) archive_core/restore_core in `ipc/sessions_lifecycle/archive_core.rs`.
- [X] T002 (done) delete_precheck/delete_core in `ipc/sessions_lifecycle/delete_core.rs`.
- [X] T003 (done) stop_core in `ipc/sessions_agent/stop_core.rs`.
- [X] T004 (done) run_native moved to `agent_tools/router_native.rs`.

## Phase 2: Shared guards and the approval table

- [X] T005 EndTool, parse_args, error codes in `agent_tools/sessions_end.rs`; tests in `sessions_end.test.rs`.
- [X] T006 ancestors_of, refuse_target; tests in `sessions_end.test.rs`.
- [X] T007 needs_card (all 24 rows), card_for; tests in `sessions_end.test.rs`.
- [X] T008 EndHost and AppEndHost; fake host (`FakeHost`) in `sessions_end.test.rs`.

## Phase 3: The six tools

- [X] T009 archive single target: `sessions_end_tools.rs` + `sessions_end_tools.test.rs`.
- [X] T010 archive cascade, one card, deepest first, recheck under gate.
- [X] T011 unarchive through the child limit gate.
- [X] T012 stop.
- [X] T013 pause and resume.
- [X] T014 delete: precheck, card even in yolo, then delete_core.
- [X] T015 tool fns live in `sessions_end_tools.rs`; guards and table stay in `sessions_end.rs`.

## Phase 4: Delete re-rooting (ADR 0009)

- [x] T016 Verify, do not re-implement: re-rooting already happens in `Registry::remove_session` (`store/registry.rs:471-511`, live children get `parent_session_id = None` in the same persist, archived keep their link, rolled back on write failure), called by the background delete at `delete_in_flight.rs:147-153`. Covered by `registry_tests.rs::removing_a_session_re_roots_its_live_children_in_the_same_write`. (FR-009, SC-005)

## Phase 5: Registration everywhere names are listed

- [x] T017 `src-tauri/src/agent_tools/sessions.rs`: six name constants, extend `SESSION_TOOLS`, descriptions and parameters in `sessions_end_schema.rs`, with a test that each has a non-empty description and a closed object schema.
- [x] T018 `src-tauri/src/agent_tools/router_native.rs`: dispatch the six names to `sessions_end_tools::run`; router tests per tool and for an unlisted name.
- [x] T019 Tool-name lists: `agent_tools/mod.test.rs`, `agent_tools/overlay.rs`, `omp/token_guard/rules.rs`, `src-tauri/resources/refract-rules.md` carry the six names and the approval wording. (FR-010)
- [x] T020 `EndHost::is_yolo` reads `agent.tool_is_yolo()`, the same read as the router gate; no change needed.

## Phase 6: Live check, docs, gate

- [x] T021 `scripts/verify-tauri-1860.mjs`: live check per `quickstart.md` cases 1-13 with the fake omp over CDP (pattern of `verify-tauri-1858.mjs`); never `pnpm dev`; scratch `REFRACT_DATA_DIR`; record head sha and `dirty: false`. Screenshots of the one-card cascade and the yolo delete card. (SC-001 to SC-005)
- [x] T022 Run the live check from a clean committed tree (`pnpm exec tauri build --debug --no-bundle`, `CARGO_TARGET_DIR=C:/Users/shopwood/.cargo-target/refract`); fix regressions only; keep evidence under the scratch folder. Passed at `d94b335d`, `dirty: false`, exe sha256 `b040a739d43737f7033e999d92a78e0a3550c06bf923a23280ffbb9747dc578f`: `evidence/live-check.md`.
- [x] T023 `docs/PLAN.md` row 1c.4: mark #1860 done with PR and spec 134; `docs/adr/0009-session-tree-rules.md` one line that the end tools use the same gates; `CONTEXT.md` add **End tool** if the term is used. (FR-010) PLAN row (done-pending-PR, PR number added at merge) and ADR line are in; the term is not used outside the ADR, so no glossary entry.
- [x] T024 `pnpm ci:local`; fix regressions only; `pnpm check:file-size` and `pnpm check:comment-density` clean. (SC-006)

## Dependencies

T001 -> T002 -> T003 -> T004 (all touch capped files, in order) -> T005 -> T006 -> T007 -> T008 -> T009 -> T010 -> (T011, T012, T013, T014) -> T015; T016 after T002 and T014; T017 after T005; T018 after T004 and T008; T019 after T017; T020 any time after T008; T021 after T014, T018 and T019; T022 after T021; T023 after T022; T024 last. Phase 1 may be done by one worker, phases 2-3 by one worker (same files), phases 4-6 after.

## Coverage

FR-001 T005, T017; FR-002/003 T006; FR-004 T007, T009 to T014; FR-005 T007, T010; FR-006 T001, T009; FR-007 T001, T011; FR-008 T003, T012, T013; FR-009 T002, T014, T016; FR-010 T004, T017 to T019, T023; FR-011 T009, T010, T014; FR-012 T009, T010; FR-013 T008; FR-014 every guard task. SC-001 to SC-005 T021; SC-006 T015, T024.

## Phase 7: Convergence (2026-12-09, #2822: delete skips the card for a clean descendant)

Written by hand from `.omp/commands/speckit.converge.md` after the spec amendment (FR-015 to FR-019, US4/AC1-AC7, SC-002, SC-007 to SC-009); no command runner exists in OMP. Append-only: T014 and T007 above are not edited. T014's "card even in yolo" and T007's "all 24 rows" describe the rule before this phase and are superseded by T025 and T029. Assessed against `sessions_end.rs`, `sessions_end_tools.rs` and `sessions_end_schema.rs`: `needs_card` returns `true` for Delete whatever the tree or counts (`sessions_end.rs:171-173`), `run_with` passes `plan.target_inside()` and `is_yolo()` only and a failed `delete_counts` returns before the card (`sessions_end_tools.rs:168-170`), `recheck_plan` re-asks `needs_card` without counts (`:266`), the tool description says "always asked" (`sessions_end_schema.rs`), and `refract-rules.md:39` plus `omp/token_guard/rules.rs:125-129` say "Delete always asks". New tests go in a new `agent_tools/sessions_end_delete.test.rs` (declared like `sessions_end_cascade.test.rs`) because `sessions_end_tools.test.rs` is at the 600-line cap. Every guard test is proven RED by mutation (fail, restore, `git diff --quiet`). No cargo until the build slot is yours.

- [X] T025 [US4] RED first: in `agent_tools/sessions_end.test.rs`, replace the Delete rows of `needs_card_follows_the_approval_table` with a table over `(inside own tree, clean, yolo)`: card only unless inside and clean, in every mode, `yolo` included; non-Delete rows pass `clean` and must not change with it. Fails against today's `needs_card` per FR-015, US4/AC1-AC3, SC-002 (partial)
- [X] T026 [US4] RED first: in the new `agent_tools/sessions_end_delete.test.rs`, add fake-host tests through the real tool path: clean descendant in ask mode, `yolo` and Away raises no card and returns `deleting` (`calls` are `precheck` then `delete`); dirty descendant raises the card in every mode and names the loss; clean target outside the own tree raises the card in `yolo`; unreadable counts raise the card with no loss line and an approved call returns `delete_refused` with no `delete` call, per FR-015, FR-016, US4/AC1-AC4, SC-007, SC-008 (missing)
- [X] T027 [US4] RED first: in the same file, the re-check refusals: a card-less target that leaves the own tree between the read and the commit returns `cancelled`; one that turns dirty (the fake host's counts change before `recheck`) returns `cancelled`; one whose counts become unreadable returns `cancelled`; none calls `delete`. Plus the `settle_counts` guard: a card-less delete whose worktree is dirty at the `delete` call is refused with `confirm-required` by `delete_core`/`settle_counts` (extend the existing test in `ipc/sessions_lifecycle/` if one covers it, else add one beside `delete_core.rs`), per FR-017, FR-018, US4/AC7, SC-009 (missing)
- [X] T028 [US4] RED first: in the same file, every guard on the card-less path still fires with no card: caller, ancestor and Personal Agent targets (`invalid_target`), a target in another Project (`not_found`), a precheck refusal (`delete_refused`) and a delete already in flight (`invalid_state`), per FR-017, US4/AC6, FR-014 (missing)
- [X] T029 [US4] `agent_tools/sessions_end.rs`: change `needs_card` to `needs_card(tool, inside_own_tree, clean, yolo)` with Delete = `!(inside_own_tree && clean)` and the other rows unchanged; update every caller; keep the doc comment ("why" only) per FR-015, SC-002 (partial)
- [X] T030 [US4] `agent_tools/sessions_end_tools.rs` `run_with`: for Delete, read the counts after the precheck without returning early on a read error; an `Err` makes `clean = false` and `counts = None` and the card is raised (card text for an unreadable worktree in `card_for`, `sessions_end.rs`); a clean read with zero uncommitted and zero unpushed is `clean = true`; carry the read counts in `Approval` so the card-less path passes `Some(0, 0)` to `delete`, per FR-015, FR-016, FR-017, US4/AC1-AC4 (missing)
- [X] T031 [US4] `agent_tools/sessions_end_tools.rs` `recheck_plan`: for a Delete with `asked == false`, re-read the counts through the host and refuse with `cancelled` (`changed`) if the target left the own tree, the counts are non-zero or the read fails; keep the existing own-tree check for the other tools, per FR-018, US4/AC7, SC-009 (missing)
- [X] T032 [US4] Wording: update `sessions_end_schema.rs` `description(EndTool::Delete)` to state that the developer is asked unless the target is a clean Session of yours (no uncommitted files, no unpushed commits), and always otherwise, even in yolo; update the "always asked" assertion in `sessions_end_schema.test.rs:27` to the new text; update `resources/refract-rules.md:39` and `omp/token_guard/rules.rs` with its test at `:125-129` (the rules text may not say "Delete always asks"), per FR-019 (partial)
- [X] T033 [US4] `scripts/verify-tauri-1860.mjs`: add live-check cases for quickstart case 11 (clean child of A deleted with no card in ask mode and in `yolo`; dirty child and outside-tree target each raise the card), per SC-007, SC-008. The check runs only in the final hold under the build slot (passed: no failures, ask mode and yolo)
- [X] T034 Docs and verify: `pnpm check:file-size`, `pnpm check:comment-density`, `pnpm check:ui-text` clean; grep for `delete always asks|always asked|Delete always asks|even in yolo` finds only the amendment notes in ADR 0009, spec 134 and the PLAN history; `docs/PLAN.md` rows 1c and 1c.4 already carry the new rule; then `pnpm ci:local` in the final hold (SC-006) (passed: ci:local all 29 steps)

Coverage (Phase 7): FR-015 T025, T026, T029, T030; FR-016 T026, T030; FR-017 T027, T028, T030; FR-018 T027, T031; FR-019 T032, T034; FR-014 T028; US4/AC1-AC7 T025 to T031; SC-002 T025, T029; SC-007 T026, T033; SC-008 T026, T033; SC-009 T027, T031.

Dependencies (Phase 7): T025 -> T026 -> T027 -> T028 (tests first, one file each, all RED) -> T029 -> T030 -> T031 -> T032 -> T033 -> T034.

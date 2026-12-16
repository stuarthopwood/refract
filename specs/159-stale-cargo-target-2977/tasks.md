# Tasks: Stop lanes building against another worktree's cargo artefacts (#2977)

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [quickstart.md](quickstart.md)
**Tests**: required (repo testing rule). Every `[TEST]` task is written first and seen failing before its `[IMPL]` partner.
**Format**: `- [ ] T### [P?] [US#] [TEST|IMPL|DOC|VERIFY] Description with file path`. `[P]` = a different file from every other open task and no dependency on an unfinished task.

Rules for every task: no `cargo`, `tauri` or real `git` process in unit tests; no touching the real shared target; comments "why" only; files under 600 lines; commit and push after each phase.

**Worker split**: tests worker takes T000 and the `[TEST]` tasks (T001-T004, T009-T012, T017); implementation worker takes the `[IMPL]` tasks (T005-T008, T013-T016, T018-T022), the `[DOC]` task (T023), and the verification (T024-T026). Each `[IMPL]` task names the `[TEST]` task it turns green. T009-T012 share one file with T001-T004, so the tests worker writes them in sequence.

## Phase 1: Setup

- [ ] T000 Create the empty module `scripts/cargo-target-guard.mjs` (exports declared, bodies `throw new Error('not implemented')`) and the empty test file `scripts/cargo-target-guard.test.mjs`, so the tests can import and fail for the right reason.

## Phase 2: Foundational pure functions (blocks every user story)

Tests first, in `scripts/cargo-target-guard.test.mjs`:

- [ ] T001 [TEST] `parseMarker`: valid marker returns `{ worktree, tree }`; extra fields ignored; each of invalid JSON, empty string, a JSON array, `null`, a missing `worktree`, a missing `tree`, a numeric field, and an empty-string field returns `null` (FR-002; spec Edge cases: corrupt marker).
- [ ] T002 [TEST] `currentIdentity` with a fake `git`: it returns the trimmed tree id; the worktree path has backslashes turned into forward slashes, is resolved, and is lower-cased only when the platform is win32 (inject the platform); `C:\Repo\Wt` and `c:/repo/wt` give the same identity; a throwing `git`, and empty output from either call, each throw an error naming the failing command (FR-003, FR-012).
- [ ] T003 [TEST] `workspaceMembers`: with a `cargo metadata` fixture that lists two members and one non-member dependency in `packages`, it returns exactly the two member names in `workspace_members` order; a fixture with no members returns `[]`; text that is not JSON throws (FR-007).
- [ ] T004 [TEST] `planClean`: a matching marker returns `{ clean: false, crates: [], reason: 'marker matches' }`; a different worktree with the same tree, the same worktree with a different tree, and both different return `clean: true`, the given `members`, and the reasons `worktree changed`, `tree changed`, `worktree and tree changed`; a `null` marker returns `clean: true`, the given `members` and `marker missing or unreadable` (FR-004, FR-005, FR-006, FR-008).

Then the implementations:

- [x] T005 [IMPL] Implement `parseMarker` in `scripts/cargo-target-guard.mjs` (turns T001 green).
- [x] T006 [IMPL] Implement `currentIdentity` (turns T002 green).
- [x] T007 [IMPL] Implement `workspaceMembers` (turns T003 green).
- [x] T008 [IMPL] Implement `planClean` (turns T004 green).

**Checkpoint**: all four pure-function suites pass; commit and push.

## Phase 3: User Story 1 - a second worktree never builds on another worktree's crates (P1)

**Independent test**: marker names another worktree or tree; the helper cleans exactly the workspace crates, then writes the marker for this worktree.

- [ ] T009 [US1] [TEST] `ensureFreshRefractCrates` mismatch path with an in-memory `fs`, a fake `run` that records calls, and a fake `log`: different worktree, different tree, and a missing marker each run `cargo metadata` once, then `cargo clean -p <crate> --manifest-path src-tauri/Cargo.toml` once per member in order, each with `CARGO_TARGET_DIR` equal to `targetDir` and `cwd` equal to `repoRoot`; the marker is written once, after the last clean, with the current identity, via a temp file then rename; exactly one log line matches FR-011 for the mismatch case, and the `build marker missing` and `build marker unreadable` wordings for a missing file and a corrupt file; the lock file is gone afterwards (FR-005, FR-006, FR-008, FR-009, FR-011).
- [x] T013 [US1] [IMPL] Implement `ensureFreshRefractCrates` without the lock wait first (acquire, read marker, match early return, metadata, clean loop, atomic write, release in `finally`), in `scripts/cargo-target-guard.mjs` (turns T009 green).

## Phase 4: User Story 2 - repeat runs stay fast (P1)

**Independent test**: matching marker means no cargo process, no write, no log.

- [ ] T010 [US2] [TEST] Matching marker: `run` receives no `cargo` call (only the two git calls), `fs` sees no marker write, `log` is not called, the return value is `{ cleaned: false, crates: [] }`, and a second consecutive call after a cleaning first call is also silent (FR-004; SC-007).
- [x] T014 [US2] [IMPL] Confirm the early return of T013 satisfies T010; fix only if red.

## Phase 5: User Story 3 - concurrent starts (P1)

**Independent test**: held lock waits, stale lock is replaced and logged, long wait fails.

- [ ] T011 [P] [US3] [TEST] Lock behaviour with a fake clock and fake `sleep` that advances it: (a) lock held for 3 seconds then released by the fake `sleep` hook, the call proceeds and cleans once; (b) a lock 16 minutes old is replaced, one extra log line says so, and the lock is released afterwards; (c) a fresh lock that is never released makes the call throw after 10 minutes of fake time with an error containing the lock path and the age, and no `cargo` call is made; (d) the lock exists while `cargo clean` runs and is gone after a successful run and after a throwing run (FR-010; SC-004, SC-005).
- [x] T015 [US3] [IMPL] Implement the lock acquire and wait loop, stale replacement and default `sleep` (`Atomics.wait` on a `SharedArrayBuffer`) in `scripts/cargo-target-guard.mjs` (turns T011 green).

## Phase 6: User Story 4 - failures are loud and recoverable (P2)

**Independent test**: git failure, clean failure, empty member list.

- [ ] T012 [P] [US4] [TEST] Failure paths: (a) a failing `git` throws before the lock file is created and `run` records no `cargo` call; (b) the second `cargo clean` fails: the call throws with the crate name and exit status, the marker file's bytes are unchanged (assert with a pre-existing marker and with none), and the lock is released; (c) a metadata result with no members throws and writes no marker; (d) a successful run after (b) cleans again (FR-009, FR-012; SC-002, SC-004).
- [x] T016 [US4] [IMPL] Implement the failure paths and error messages in `scripts/cargo-target-guard.mjs` (turns T012 green).

**Checkpoint**: whole `scripts/cargo-target-guard.test.mjs` suite green; commit and push.

## Phase 7: User Story 5 - only compiling scripts are guarded (P2)

**Independent test**: the guard wraps rust-tier steps only; read-only verify scripts are untouched.

- [ ] T017 [US5] [TEST] In `scripts/ci-local-run.test.mjs`: a new pure `guardRustSteps(run, guard)` returns a `run` that calls `guard()` before `run(step, env)` for a step with `tier === 'rust'`, does not call it for any other step, returns `{ ok: false, durationMs, detail }` with the guard's error message and does not call the inner `run` when `guard` throws, and passes the inner result through unchanged otherwise (FR-013).
- [x] T018 [US5] [IMPL] Add and export `guardRustSteps` in `scripts/ci-local-run.mjs` (turns T017 green), and use it in `scripts/ci-local.mjs` at the `runSteps` call (line ~116): `run: guardRustSteps(runStep, () => ensureFreshRefractCrates({ repoRoot, targetDir: path.resolve(process.env.CARGO_TARGET_DIR) }))`. Do not edit `requireSharedCargoTarget` in `scripts/verify-tauri-scratch-helpers.mjs`.
- [x] T019 [P] [US5] [IMPL] In `scripts/verify-tauri.mjs`, call `ensureFreshRefractCrates({ repoRoot: REPO_ROOT, targetDir: path.resolve(process.env.CARGO_TARGET_DIR) })` as the first statement of `buildTauriDebugNoBundle` (line 98), before the retry loop.
- [x] T020 [P] [US5] [IMPL] In `scripts/fetch-voice-binaries.mjs`, call the same helper in `buildSidecar` before the `cargo build` (line ~104), only when `process.env.CARGO_TARGET_DIR` is set.
- [x] T021 [P] [US5] [IMPL] Add `scripts/cargo-target-guard.mjs` to `RUST_FILES` in `scripts/ci-local-tier.mjs` (beside `scripts/cargo-cache-helpers.mjs`) and the row `'scripts/cargo-target-guard.mjs'` to the Rust-input table in `scripts/ci-local-tier.test.mjs` (write the test row first and see it fail) (FR-014).

## Phase 8: Polish and verification

- [x] T022 [IMPL] Check the new and edited files: under 600 lines, comments "why" only, one-line doc comment on every export (FR-016); run `pnpm check:file-size` and `pnpm check:comment-density`.
- [x] T023 [DOC] Add a section "Stale artefacts in the shared cargo target" to `docs/rust-build.md` after "Speech sidecar before any cargo command": what the marker is, when it cleans, the one-line log, the residual race, and that read-only `verify:tauri` scripts never clean. Google developer docs style (FR-015).
- [x] T024 [VERIFY] Run `pnpm exec vitest run scripts/cargo-target-guard.test.mjs scripts/ci-local-run.test.mjs scripts/ci-local-tier.test.mjs scripts/ci-local.test.mjs` (SC-001 to SC-005).
- [ ] T025 [VERIFY] Two-worktree proof: follow [quickstart.md](quickstart.md) Parts A and B on a scratch target; record expected-versus-actual in the PR description (SC-006, SC-007).
- [ ] T026 [VERIFY] Run `pnpm ci:local --full` with the shared `CARGO_TARGET_DIR` after taking a build slot (SC-008).

## Dependencies and order

- T000 first. T001-T004 are all `[TEST]` in one file: write them together (one worker), they are not `[P]` against each other. T005-T008 follow their tests.
- Phases 3-6 depend on Phase 2. Within the orchestrator, T013 comes first; T014-T016 extend the same function in the same file, so they are sequential.
- T017/T018 (ci-local-run) and T019, T020, T021 touch four different files and depend only on the `ensureFreshRefractCrates` export existing (T013); they can run in parallel after T013.
- T022-T026 last. T026 needs a build slot and a warm shared target; T025 needs T013-T016 done.

## Parallel example

After T013: one worker takes T017 then T018 (`ci-local-run`), a second takes T019, T020 and T021 together.

## Implementation strategy

MVP is Phase 2 plus Phase 3 plus T019 (the `verify-tauri` call site), which already stops the observed #2932 failure on that path; Phases 4-6 add silence, locking and failure safety, and T017/T018/T020/T021 cover the other two scripts. Land it as one PR, because a partial guard (some scripts guarded, others not) still lets an unguarded script build over a guarded one.

# Feature Specification: Stop lanes building against another worktree's cargo artefacts (#2977)

**Feature Branch**: `fix/2977-stale-cargo-target` | **Created**: 2026-12-16 | **Status**: Clarified, ready for implementation
**Input**: Issue [#2977](https://github.com/stuarthopwood/refract/issues/2977) (Stuart's decision of 2026-12-16 and the clarify comment, decisions 1-10), evidence in `%TEMP%\scratch\stale-cargo-cache\evidence\mechanism.log`. Related: [docs/rust-build.md](../../docs/rust-build.md), [docs/PLAN.md](../../docs/PLAN.md) (Phase R).
Tags: **[VERIFIED]** read or run in this worktree; **[INFERENCE]** reasoned, not run; **[DECIDED]** a recorded decision.

## Summary

Every worktree builds into one shared `CARGO_TARGET_DIR`. Cargo gives a path package the same `-C metadata` hash in every worktree, so a library that worktree A built counts as fresh for worktree B whenever B's source files are older than A's output. B then compiles and tests against A's code with no warning [VERIFIED: `mechanism.log`, `Fresh refract-voice` on hash `7169b98beca9e8e6`].

This spec adds one shared helper that records which worktree and which Rust source tree last built into the shared target. Before any script runs a compiling cargo or tauri command, the helper compares the record with the current worktree. On a mismatch it runs `cargo clean -p <crate>` for each Refract workspace crate and rewrites the record. Third-party crates stay cached. When the record matches, the helper does nothing and prints nothing.

## User scenarios

### US1 - A second worktree never builds on another worktree's crates (P1)
As a lane developer, when I run `pnpm ci:local`, `pnpm verify:tauri` or `pnpm voice:build` in a worktree whose `src-tauri` tree differs from the last build in the shared target, Refract's own crates are rebuilt from my sources, so a green or red result describes my code.

**Independent test**: with a marker naming another worktree or another tree hash, the helper cleans exactly the workspace crates and then writes the marker for this worktree.

### US2 - Repeat runs in one worktree stay fast (P1)
As a lane developer, when I run several scripts one after another in the same worktree on the same commit, none of them cleans anything, and none of them prints a line.

**Independent test**: with a marker equal to the current identity, the helper starts no `cargo` process, writes nothing and logs nothing.

### US3 - Two scripts starting at once do not corrupt the cache or the marker (P1)
As a lane developer, when another lane's script starts while mine is checking the marker, only one of us checks and cleans at a time, and a crashed script cannot block everyone for long.

**Independent test**: a second caller waits while the lock is held, proceeds when it is released, replaces a lock older than 15 minutes (and says so), and fails with a clear message after 10 minutes of waiting.

### US4 - Failures are loud and recoverable (P2)
As a lane developer, when git cannot name my worktree or tree, or a clean fails, I get a clear error and no build runs; the next run re-checks from scratch instead of trusting a half-cleaned target.

**Independent test**: git failure throws before the lock is taken; a failing `cargo clean` leaves the marker file unchanged and throws; a missing or corrupt marker cleans.

### US5 - Only scripts that compile are guarded (P2)
As a lane developer, I can run any of the roughly 200 read-only `verify-*` scripts without it deleting the exe it is about to inspect.

**Independent test**: the helper is called from `ci-local`, `verify-tauri` and `fetch-voice-binaries` only, and not from `requireSharedCargoTarget`.

## Requirements

Each FR names its test task in [tasks.md](tasks.md). Tests are co-located in `scripts/cargo-target-guard.test.mjs`, written first and seen failing; none starts a real `cargo` or `git` process or touches the real shared target (an in-memory `fs`, a fake `run`, a fake clock and a fake `sleep` are injected).

- **FR-001 (one helper).** All cargo-target checking lives in `scripts/cargo-target-guard.mjs`. The three call sites import it; no script copies its logic. [DECIDED]
- **FR-002 (marker).** The marker is the JSON file `<targetDir>/.refract-build-owner.json` with the fields `worktree` (string) and `tree` (string). `parseMarker(text)` returns `{ worktree, tree }` for valid JSON where both fields are non-empty strings, and `null` for anything else (invalid JSON, a non-object, a missing or non-string field, empty text).
- **FR-003 (identity).** `currentIdentity({ repoRoot, git })` returns `{ worktree, tree }`. `worktree` is `git rev-parse --show-toplevel` normalized by resolving the path, converting backslashes to forward slashes, and lower-casing on win32. `tree` is the trimmed output of `git rev-parse HEAD:src-tauri`. If either git call fails or prints nothing, it throws an error that names the failing command and its stderr. Decision 6, decision 5.
- **FR-004 (match).** When the marker equals the current identity on both fields, the helper does not run `cargo metadata` or `cargo clean`, does not write the marker, and does not log. Decisions 9 and 10.
- **FR-005 (mismatch).** When `worktree` or `tree` differs, the helper cleans. A different worktree on the same tree, and the same worktree on a different tree, both clean.
- **FR-006 (missing or corrupt marker).** A missing file, or text that `parseMarker` rejects, cleans. The log line says the marker was missing or unreadable. Decisions 3 and 4.
- **FR-007 (members).** `workspaceMembers(metadataJson)` returns the `name` of every entry in `packages` whose `id` is in `workspace_members`, in the order cargo lists them. The helper runs `cargo metadata --no-deps --format-version 1 --manifest-path src-tauri/Cargo.toml`, and only when a clean is needed. No crate name is hard-coded. If the result has no members, the helper throws and does not write the marker. Decision 7.
- **FR-008 (clean).** `planClean({ marker, current, members })` returns `{ clean, crates, reason }`: `clean` is false with `crates: []` when the marker matches, and true with `crates: members` otherwise; `reason` is a short, stable phrase (`marker missing or unreadable` when `marker` is `null`, `worktree changed`, `tree changed`, `worktree and tree changed`, `marker matches`). The orchestrator, which knows whether the file existed, chooses `missing` or `unreadable` for the log line (FR-011). For each crate, in member order, the helper runs `cargo clean -p <crate> --manifest-path src-tauri/Cargo.toml` (dev profile) and then `cargo clean -p <crate> --release --manifest-path src-tauri/Cargo.toml` (release profile), each with `CARGO_TARGET_DIR` set to the target directory. Third-party crates are untouched. Decision 7, amended 2026-12-16.
- **FR-009 (marker write).** The marker is written only after every clean succeeded, atomically: written to a temp file in the target directory, then renamed over the marker. If a clean fails, the marker file is left byte-for-byte as it was, and the helper throws an error naming the crate and the cargo exit status. Decision 8.
- **FR-010 (lock).** A lock file `<targetDir>/.refract-build-owner.lock` is created with exclusive-create before the marker is read, and removed in a `finally` after the marker is written or the helper throws. A caller that finds the lock held polls until it is free, for up to 10 minutes, then throws an error that names the lock path and the lock's age. A lock whose age is over 15 minutes counts as abandoned: the helper replaces it and logs one line saying so. Decision 2.
- **FR-011 (log).** When it cleans, the helper logs exactly one line: `cargo-target: cleaning <crates> (last build <path> @ <tree>; this build <path> @ <tree>)`, with `<crates>` joined by `, `. When the marker is missing or unreadable, the parenthesis reads `(build marker missing; this build <path> @ <tree>)` or `(build marker unreadable; this build <path> @ <tree>)`. A replaced stale lock adds its own line (FR-010). Nothing is logged when the marker matches. Decision 10.
- **FR-012 (git first).** The identity is read before the lock is taken, so a git failure throws without creating or holding a lock, and no cargo command runs. Decision 5.
- **FR-013 (call sites).** The helper runs, with the shared `CARGO_TARGET_DIR`, (a) in `scripts/ci-local.mjs` before every `tier: rust` step that is not skipped, (b) in `scripts/verify-tauri.mjs` before `buildTauriDebugNoBundle`, and (c) in `scripts/fetch-voice-binaries.mjs` before its `cargo build`, only when `CARGO_TARGET_DIR` is set. It does not run in `requireSharedCargoTarget` (`scripts/verify-tauri-scratch-helpers.mjs`), `release-local` (own target), `cache-sweep` or `worktrees-reap` (no compile). A helper error stops the script with a non-zero exit and a message; in `ci-local` it fails that step like any other. Decision 1.
- **FR-014 (Rust tier).** `scripts/cargo-target-guard.mjs` is listed as a Rust input in `scripts/ci-local-tier.mjs`, so editing it runs the Rust tier; the list in `scripts/ci-local-tier.test.mjs` is updated with it.
- **FR-015 (docs).** `docs/rust-build.md` gains one short section that says what the marker is, when it cleans, what the log line means, and the residual race (Edge cases). It follows the Google developer documentation style.
- **FR-016 (hygiene).** Both new files stay under 600 lines; comments are "why" only, one or two lines; every exported function has a one-line doc comment; no spec or task IDs in code comments.

## Success criteria

- **SC-001** Unit tests prove a mismatch produces the clean list and a matching marker produces none (FR-004, FR-005, FR-008).
- **SC-002** Unit tests prove a missing marker, corrupt marker and git failure behave as FR-003, FR-006 and FR-012 say.
- **SC-003** Unit tests prove `workspaceMembers` returns exactly the members of a `cargo metadata` fixture that also lists a non-member dependency (FR-007).
- **SC-004** Unit tests prove a failed clean leaves the marker unchanged, a successful run writes it once, and the lock is released on every path (FR-009, FR-010).
- **SC-005** Unit tests with a fake clock prove a held lock is waited for, a 15-minute-old lock is replaced with a log line, and a 10-minute wait throws (FR-010).
- **SC-006** Two-worktree proof (quickstart.md): with the marker naming worktree A, running the guard in worktree B on a different tree, with B's files older than A's outputs, makes B's next cargo build print `Compiling refract-voice`, not `Fresh refract-voice`. The same check without the guard reproduces `Fresh` (FR-005).
- **SC-007** A second guard call in the same worktree logs nothing and starts no cargo process (FR-004).
- **SC-008** `pnpm ci:local --full` passes on the shared target with the guard wired in, and `check:file-size` and `check:comment-density` pass (FR-013, FR-016).

## Edge cases

- **Missing marker (first run after rollout, or someone deleted it).** Clean; the provenance of the cached crates is unknown (FR-006).
- **Corrupt marker (bad JSON, missing or non-string field, empty file).** Clean; log says unreadable (FR-006).
- **Git unavailable, or `HEAD:src-tauri` does not resolve.** Throw before the lock; no build (FR-003, FR-012).
- **Concurrent start.** The second caller waits on the lock for up to 10 minutes (FR-010). Residual race [DECIDED]: a build from worktree A that is already running when worktree B cleans can finish after the clean and leave A's artefacts under B's marker. The helper runs again before each `ci-local` rust step, which narrows the window, and the one-heavy-build slot rule covers the rest. The lock is not held for a whole build, because that would serialize every lane for 20 minutes or more.
- **Stale lock (older than 15 minutes).** Replaced and logged (FR-010). Two callers that both judge the same lock stale can race inside one `unlink` plus exclusive-create step; the loser keeps polling [INFERENCE: sub-second window].
- **Clean failure.** Marker unchanged, helper throws, exit non-zero; the next run cleans again (FR-009).
- **Same worktree twice.** No clean on the second call (FR-004). Within `ci-local` this is the common case: the first rust step cleans if needed, and every later step is a cheap match.
- **Different worktree, same tree hash.** Clean: the worktree path differs, and the mtime mechanism is exactly this case (FR-005).
- **Different tree, same worktree** (new commit, rebase, branch switch). Clean (FR-005). A branch switch rewrites files, so cargo would already rebuild them; the clean costs a rebuild of the two Refract crates and nothing else.
- **Uncommitted edits.** The tree hash is `HEAD:src-tauri`, so edits do not change it. Inside one worktree, cargo's own mtime check sees an edit as the newest file and rebuilds it, so no clean is needed. Decision 9.
- **The same folder spelled two ways** (`C:\Repo\Wt`, `c:/repo/wt`). One identity; no clean (FR-003). Decision 6.
- **`CARGO_TARGET_DIR` unset.** `ci-local` and `verify-tauri` already refuse to run; `fetch-voice-binaries` builds into a worktree-local `src-tauri/target`, so it skips the guard (FR-013).
- **Release profile.** Both profiles are cleaned (FR-008), because `pnpm voice:build` without `--debug` builds the release profile of `refract-voice` into the shared target, and leaving it unguarded is the same bug. See research.md, "Known limit".

## Clarifications

### Session 2026-12-16

Source: the issue's clarify comment, decisions 1-10. Each entry is recorded here as the issue states it and is applied in the FR named at the end.

- Q: Where does the check run? → A: **Decided (Skippy, delegated by Stuart 2026-12-16).** Immediately before each compiling cargo or tauri command: every non-skipped `tier: rust` cargo step in `ci-local`, the debug build in `verify-tauri` (`buildTauriDebugNoBundle`), and `cargo build -p refract-voice` in `fetch-voice-binaries`. Not inside `requireSharedCargoTarget`, because about 200 read-only `verify-*` scripts call it and only read the built exe, and a clean there would delete the exe they are about to check. `release-local` uses its own target; `cache-sweep` and `worktrees-reap` do not compile. Reason: clean only where a build follows. (FR-013)
- Q: What if two scripts start at once? → A: **Decided (Skippy, delegated by Stuart 2026-12-16).** An exclusive-create lock file in the shared target covers read marker, clean and write marker. A second caller polls for up to 10 minutes; a lock older than 15 minutes is abandoned, replaced and logged. Residual race, documented: a build from worktree A already running when worktree B cleans can finish after it and leave A's artefacts under B's marker. Rechecking before each `ci-local` cargo step narrows the window, and the one-heavy-build slot rule covers the rest. Reason: holding a lock for a whole 20-minute run would serialize every lane. (FR-010, Edge cases)
- Q: What if the marker is missing? → A: **Decided (Skippy, delegated by Stuart 2026-12-16).** Clean. Reason: the provenance of the cached crates is unknown (first run after rollout, or someone deleted it). (FR-006)
- Q: What if the marker is corrupt (bad JSON or missing fields)? → A: **Decided (Skippy, delegated by Stuart 2026-12-16).** Clean, and the log line says the marker was unreadable. Reason: never trust what you cannot parse. (FR-002, FR-006)
- Q: What if git is unavailable or `HEAD:src-tauri` does not resolve? → A: **Decided (Skippy, delegated by Stuart 2026-12-16).** Fail with a clear message, without building. Reason: every caller runs in a Refract worktree; an unattributed build is the bug this fixes. (FR-003, FR-012)
- Q: How is worktree identity defined? → A: **Decided (Skippy, delegated by Stuart 2026-12-16).** `git rev-parse --show-toplevel`, normalized (resolved, forward slashes, case-insensitive on Windows). Reason: the same folder reached by a different spelling must not trigger a clean. (FR-003)
- Q: What gets cleaned? → A: **Decided (Skippy, delegated by Stuart 2026-12-16).** `cargo clean -p <member>` for each name from `cargo metadata --no-deps --format-version 1 --manifest-path src-tauri/Cargo.toml` (`packages` whose id is in `workspace_members`), with the shared `CARGO_TARGET_DIR`, in the dev profile and then with `--release` (amended below). Reason: third-party crates stay cached. (FR-007, FR-008)
- Q: When is the marker written? → A: **Decided (Skippy, delegated by Stuart 2026-12-16).** Only after every clean succeeds, atomically (temp file, then rename). If a clean fails, the marker is unchanged and the script exits non-zero. Reason: a half-cleaned target must be cleaned again next time. (FR-009)
- Q: What about uncommitted edits? → A: **Decided (Skippy, delegated by Stuart 2026-12-16).** The tree hash comes from `HEAD`, so uncommitted edits do not change it. Within one worktree, cargo's own mtime check handles them correctly, because the edit is the newest file. Reason: matches the grill decision; no extra cost. (FR-003, Edge cases)
- Q: What does it log? → A: **Decided (Skippy, delegated by Stuart 2026-12-16).** One line, only when it cleans: `cargo-target: cleaning <crates> (last build <path> @ <tree>; this build <path> @ <tree>)`, or the reason the marker is missing or unreadable. Nothing is logged when the marker matches. Reason: a lane can see why its build is slower without noise on the common path. (FR-011)
- Q: Which profiles does the clean cover? → A: **Decided (Skippy, delegated by Stuart 2026-12-16): clean dev and release, because voice:build's release build shares the target.** This supersedes "dev profile only" in the "What gets cleaned?" entry. (FR-008)

## Assumptions

- Every caller runs inside a Refract git worktree with `src-tauri/` committed at `HEAD`.
- Both Refract workspace crates (`refract-tauri` and `refract-voice`) live inside `src-tauri`, so the one tree hash covers both [VERIFIED: issue body; `src-tauri/refract-voice`].
- Windows is the only platform that compiles the Rust build in the shared target; the helper still runs and tests on any platform.

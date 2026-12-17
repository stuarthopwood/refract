# Implementation Plan: Stop lanes building against another worktree's cargo artefacts (#2977)

**Branch**: `fix/2977-stale-cargo-target` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/159-stale-cargo-target-2977/spec.md`

## Summary

Add `scripts/cargo-target-guard.mjs`: pure functions (`parseMarker`, `currentIdentity`, `workspaceMembers`, `planClean`) and one orchestrator (`ensureFreshRefractCrates`) with injectable side effects. It records which worktree and which `HEAD:src-tauri` tree last built into the shared cargo target, and cleans Refract's own workspace crates when either differs. Three scripts call it right before they compile: `ci-local`, `verify-tauri` and `fetch-voice-binaries`. Cause and evidence: [research.md](research.md).

## Technical Context

**Language/Version**: Node.js ESM (`.mjs`), the version the repo already runs its scripts with; cargo 1.96 for the commands it shells out to.

**Primary Dependencies**: Node built-ins only (`node:fs`, `node:path`, `node:child_process`, `node:timers/promises`). No new package.

**Storage**: Two small files in the shared cargo target directory ([data-model.md](data-model.md)).

**Testing**: Vitest, `scripts/cargo-target-guard.test.mjs` beside the module, the same layout as `scripts/ci-local-tier.test.mjs`. In-memory `fs`, fake `run`/`git`, fake clock and `sleep`; no process, no real target.

**Target Platform**: Windows workstations (path normalization lower-cases on win32); the module and its tests run on any platform, because `pr-fast` runs `pnpm test` on `ubuntu-latest`.

**Project Type**: Repo build tooling (scripts), not app code. No renderer, no `src-tauri/` change, no IPC change.

**Performance Goals**: Matching marker: two cheap `git rev-parse` calls and one small file read, with no cargo process. A clean: one `cargo metadata` (about a second, no dependency resolution beyond the lockfile with `--no-deps`) plus two `cargo clean -p`.

**Constraints**: Files under 600 lines; comments "why" only; no `cargo`, `tauri`, `ci:local` or `verify:tauri` run in unit tests; never touch the real shared target in tests.

**Scale/Scope**: One new module, one test file, three small call-site edits, one list entry plus its test row, one doc section.

## Constitution Check

- **I-III** (OMP engine, wire contract, session lifecycle): not touched.
- **IV Evidence before design**: the design rests on the cargo source and the run in `mechanism.log` ([research.md](research.md)); the two unverified items are listed there with the step that checks them.
- **V Tauri security baseline**: no capability, CSP, command or window change. The helper runs fixed argument arrays (no shell, no environment-derived command text) and writes only two named files inside the target directory.
- **Repo rules**: one shared helper (rule: no copies); tests co-located with the system under test; comments "why" only; under 600 lines; Google developer docs style for `docs/rust-build.md`; a PR title in Conventional Commits form, opened through `gh stack`.

Design checklist (UI): not applicable, no UI.

## Design

### Module API (`scripts/cargo-target-guard.mjs`)

```text
parseMarker(text)                                   -> { worktree, tree } | null
currentIdentity({ repoRoot, git })                  -> { worktree, tree }          (throws on git failure)
workspaceMembers(metadataJson)                      -> string[]
planClean({ marker, current, members })             -> { clean, crates, reason }
ensureFreshRefractCrates({ repoRoot, targetDir, run, log, now, fs, sleep })
                                                    -> { cleaned: boolean, crates: string[] }   (synchronous)
```

Every call site is synchronous (`runStep` in `ci-local.mjs`, `buildTauriDebugNoBundle` in `verify-tauri.mjs`, `buildSidecar` in `fetch-voice-binaries.mjs`), and `runSteps` calls `run` synchronously, so the orchestrator is synchronous too. The lock wait uses an injected `sleep(ms)`; its default blocks with `Atomics.wait` on a `SharedArrayBuffer`, so no call site changes shape. Other defaults: `run(command, args, { cwd, env })` spawns with `spawnSync` and an argument array (no shell) and returns `{ status, stdout, stderr }`, `log` is `console.log`, `now` is `Date.now`, `fs` is `node:fs`. `git` inside `currentIdentity` is a function `(args) -> string` built from `run`.

`planClean` takes the marker and the current identity and returns the decision and a stable `reason` (`marker missing or unreadable` for a `null` marker); the orchestrator formats the log line (FR-011) from the plan and from whether the marker file existed, so the formatting is the only place the line text lives.

### Orchestrator order (FR-010, FR-012)

1. `current = currentIdentity(...)` (throws before any lock exists).
2. Acquire the lock: exclusive create; on `EEXIST` read its age; over 15 minutes, replace and log; otherwise `sleep(1000)` and retry until 10 minutes have passed, then throw.
3. In `try`: read the marker (a missing file and an unparseable file both give `null`; the orchestrator remembers which, for the log wording).
4. If the marker matches the identity, return `{ cleaned: false, crates: [] }`: no cargo process, no write, no log. Otherwise run `cargo metadata`, then `workspaceMembers`, then `planClean` with the real members.
5. Log the one line. For each crate run `cargo clean -p <crate> --manifest-path src-tauri/Cargo.toml` with `CARGO_TARGET_DIR=targetDir`; a non-zero exit throws without writing.
6. Write the marker to a temp file, then rename.
7. `finally`: remove the lock.

`planClean` decides from the marker and identity alone (`clean` does not depend on `members`) and returns `crates: members` as given, so the orchestrator calls it once, and fetches members only when the marker does not match.

### Call sites

| File | Where | Guard condition |
| --- | --- | --- |
| `scripts/ci-local.mjs` | pass `run: guardRustSteps(runStep, guard)` to `runSteps` (line ~116); `guardRustSteps` (new, in `ci-local-run.mjs`) calls the guard first for `step.tier === 'rust'`; a guard error returns `{ ok: false, durationMs, detail: message }` | `process.env.CARGO_TARGET_DIR` (already required by `ci-local`) |
| `scripts/verify-tauri.mjs` | first statement of `buildTauriDebugNoBundle` (line 98), before the retry loop | `process.env.CARGO_TARGET_DIR` (already required) |
| `scripts/fetch-voice-binaries.mjs` | in `buildSidecar`, before `run('cargo', ['build', ...])` (line ~104) | only when `process.env.CARGO_TARGET_DIR` is set |

The guard error handling differs per site: in `ci-local.mjs` the wrapper catches it and returns `{ ok: false, durationMs, detail: message }` so the step fails like any other; in `verify-tauri.mjs` and `fetch-voice-binaries.mjs` it propagates to the existing top-level error handler, which already prints and exits non-zero.

### Rust-tier list and docs

`scripts/ci-local-tier.mjs` `RUST_FILES` gains `scripts/cargo-target-guard.mjs`; `scripts/ci-local-tier.test.mjs` gains the same row in its Rust-input table. `docs/rust-build.md` gains a section after the "Speech sidecar before any cargo command" section.

## Project Structure

### Documentation (this feature)

```text
specs/159-stale-cargo-target-2977/
├── plan.md
├── spec.md
├── research.md
├── data-model.md
├── quickstart.md
├── tasks.md
└── analysis.md
```

No `contracts/` directory: the module's API above is the only interface, and it is not a wire contract.

### Source code (repository root)

```text
scripts/
├── cargo-target-guard.mjs          # new: helper
├── cargo-target-guard.test.mjs     # new: tests
├── ci-local.mjs                    # edit: pass the guarded run to runSteps
├── ci-local-run.mjs                # edit: add guardRustSteps
├── ci-local-run.test.mjs           # edit: guardRustSteps tests
├── ci-local-tier.mjs               # edit: RUST_FILES entry
├── ci-local-tier.test.mjs          # edit: Rust-input row
├── verify-tauri.mjs                # edit: guard before the build
└── fetch-voice-binaries.mjs        # edit: guard before cargo build
docs/
└── rust-build.md                   # edit: one section
```

**Structure Decision**: one flat helper module in `scripts/`, the layout the other `scripts/*-helpers.mjs` and `ci-local-*.mjs` files use, so no new folder and no `types.ts`-style file.

## Complexity Tracking

No constitution violations.

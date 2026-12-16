# Research: Stale cargo target across worktrees (#2977)

Tags: **[VERIFIED]** read or run; **[INFERENCE]** reasoned, not run.

## Mechanism: why a second worktree reuses the first worktree's crate

1. Cargo's `-C metadata` value, which names the output files (`librefract_voice-<hash>.rlib`), includes the package's `SourceId` hash. For a path source, `SourceId::stable_hash` strips the workspace root before hashing "so the same source will give the same hash in different locations, helping reproducible builds" [VERIFIED: cargo `rust-1.96.0`, `src/cargo/core/source_id.rs`, lines 562-572, `fn stable_hash(self, workspace: &Path, ...)` calling `strip_prefix(workspace)`].
2. Every Refract worktree has `src-tauri` as its workspace root and the same crate names and versions (`refract-tauri` 0.82.0, `refract-voice` 0.1.0), so the hash is the same in every worktree. With one shared `CARGO_TARGET_DIR`, every worktree writes to, and reads from, the same file names.
3. Cargo decides freshness by comparing each source file's mtime with the mtime of the dep-info output. It does not compare file content or the absolute path [VERIFIED: `mechanism.log`, step 3, where only a newer mtime on `lib.rs` made the unit `Dirty`].
4. So worktree B, whose files are older than the output that worktree A produced, sees `Fresh` and links against A's library.

## Evidence

`%TEMP%\scratch\stale-cargo-cache\evidence\mechanism.log` [VERIFIED, run 2026-12-16 with cargo 1.96.0]:

| Step | What | Result |
| --- | --- | --- |
| 1 | `cargo check` in copy `a` | `Checking refract-voice`; `-C metadata=7169b98beca9e8e6` |
| 2 | Copy `b` with an extra `pub` item, whole tree back-dated to 2020, same target dir | `Fresh refract-voice` (same hash) |
| 3 | Control: `b`'s `lib.rs` mtime set to now | `Dirty ... the file src\lib.rs has changed`, then `Checking`, same hash `7169b98beca9e8e6` |

Step 2 is the bug: different content, different absolute path, same hash, `Fresh`. Step 3 shows the only protection is the mtime.

The lane #2932 incident (issue #2977) matches: `cargo test` reused `librefract_voice-9e023ce4d22953a0.rlib`, built from main's older protocol, and failed with 12 compile errors; touching `refract-voice/src/protocol.rs` fixed it [VERIFIED: issue body; not re-run].

## Decisions and alternatives

### D1. Marker plus `cargo clean -p`, not a per-worktree target

- **Chosen** (issue, clarify decisions 1-10): record the owner, clean only Refract's own crates on a mismatch. Third-party crates stay cached, so the cost is a rebuild of two crates.
- **Rejected: a target directory per worktree.** Each would hold a full dependency build (about 15 GB; the shared cache already trips the 10 GB warning), and the disk is under pressure.
- **Rejected: `-C metadata` salt** (for example `[profile.dev] ... ` or `RUSTFLAGS=-C metadata=<salt>`). `RUSTFLAGS` changes the fingerprint of every crate, including third-party crates, so every worktree rebuilds everything; a manifest edit in each worktree would conflict across lanes.
- **Rejected: `touch` source files.** It hides the symptom for one run and rewrites files lanes are editing.

### D2. Key on worktree path and `HEAD:src-tauri` tree hash

- The tree hash changes only when committed Rust inputs change, so a rebase that does not touch `src-tauri` does not change it, yet the worktree path still triggers a clean, which is correct: the mtimes of the new checkout are what are unsafe [INFERENCE from the mechanism above].
- `git rev-parse HEAD:src-tauri` is one cheap git call. Uncommitted edits are out of scope by decision 9: inside one worktree an edit is the newest file.

### D3. Where to call the helper

Immediately before a compile, in the three scripts that compile into the shared target. `requireSharedCargoTarget` (`scripts/verify-tauri-scratch-helpers.mjs`, line ~290) is called by roughly 200 read-only verify scripts that read the built exe; cleaning there would delete the exe under test [VERIFIED: grep of callers, per the delegating brief].

- `scripts/ci-local.mjs`: `runSteps(steps, { ..., run: runStep })` at line ~116 is the single place that starts each step; `scripts/ci-local-run.mjs` calls `run(step, env)` only for steps that are not tier-skipped [VERIFIED: `ci-local-run.mjs` lines 10-16]. Wrapping `run` for `step.tier === 'rust'` guards exactly the non-skipped rust steps, with no change to `runSteps`.
- `scripts/verify-tauri.mjs`: `buildTauriDebugNoBundle` (line 98) once, before its retry loop; retries do not re-check, because a retry is for a locked exe, not a stale cache.
- `scripts/fetch-voice-binaries.mjs`: `buildSidecar` (line ~104) runs `cargo build -p refract-voice`; guard only when `CARGO_TARGET_DIR` is set, because otherwise it builds into a worktree-local `src-tauri/target`.

### D4. Lock design

- Exclusive create (`fs.openSync(path, 'wx')` or the injected equivalent) is atomic on NTFS and POSIX local filesystems [INFERENCE: standard behaviour, not run here].
- The lock holds only the check, clean and marker write. It is not held during the build (decision 2); see the residual race in spec.md.
- Stale threshold 15 minutes, wait cap 10 minutes: a clean of two crates takes seconds, so 15 minutes only elapses after a crash. The lock file's `mtime` (or its recorded timestamp) gives the age; the injected `now()` makes it testable.
- Poll interval 1 second [decision for implementation; not in the issue].

### D5. Pure functions plus one injectable orchestrator

Matches the repo pattern in `scripts/ci-local-run.mjs` and `scripts/ci-local-tier.mjs`, whose logic is pure and tested without spawning. The orchestrator takes `run`, `log`, `now`, `fs` (and `sleep`, so the wait loop is testable without real time), so no test starts git or cargo, and no test touches the real shared target.

### D6. Cargo commands

- `cargo metadata --no-deps --format-version 1 --manifest-path src-tauri/Cargo.toml` prints JSON with `packages[].{name,id}` and `workspace_members[]`. With `--no-deps`, `packages` holds only workspace members, but filtering by `workspace_members` keeps the contract explicit and survives a future `cargo` change [INFERENCE].
- `cargo clean -p <name> --manifest-path src-tauri/Cargo.toml` removes that package's artefacts for the dev profile (no `--release`).
- The helper runs these with `CARGO_TARGET_DIR` set explicitly to its `targetDir` argument and `cwd` the repo root, not inherited.

## Known limit

`pnpm voice:build` without `--debug` builds the release profile into the shared target. The guard cleans only the dev profile, so a release artefact built by another worktree can still be reused. `release-local` uses its own target and is out of scope; no script puts a release build in the shared target apart from `voice:build` without `--debug`, and `ci:local` uses `--debug`. Recorded as a limit rather than guarded, because adding `--release` to every clean would delete caches no script will rebuild [INFERENCE].

## Not verified

- A real two-worktree run with the guard (quickstart.md step 6 does this; the implementing lane records the output).
- That `cargo clean -p` of `refract-tauri` also removes the `refract_tauri_lib` staticlib/cdylib outputs. quickstart.md checks this by listing `deps/` before and after.

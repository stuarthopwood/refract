# Quickstart: prove the stale-target fix with two worktrees (#2977)

This is the manual proof for SC-006 and SC-007. It uses a scratch target directory, never the shared `C:/Users/shopwood/.cargo-target/refract`, and two scratch copies of `src-tauri/refract-voice`-style crates only where a real cargo build is needed. Scratch lives only in `%TEMP%\scratch\2977\` and is always tidied (literal absolute paths only; cwd outside the repo).

Run this after the helper exists. Only one heavy cargo job may run at a time (the build slot rule), so take a slot first.

## Part A: show the bug (no guard)

1. Create two scratch crates that differ only in content and path:
   - `%TEMP%\scratch\2977\mech\a`: a copy of `src-tauri/refract-voice`.
   - `%TEMP%\scratch\2977\mech\b`: the same, plus one extra `pub fn` in `src/lib.rs`.
2. Run `cargo check --manifest-path <a>\Cargo.toml -v` with `CARGO_TARGET_DIR=%TEMP%\scratch\2977\mech\target`. Expected: `Checking refract-voice`, `-C metadata=<hash>`.
3. Set every file under `b` to an mtime older than the output from step 2.
4. Run `cargo check --manifest-path <b>\Cargo.toml -v` with the same target. Expected without the guard: `Fresh refract-voice` and the same hash. This reproduces the issue.

## Part B: show the fix (with guard)

5. In a real worktree (or this branch), with `CARGO_TARGET_DIR` set to a scratch target, run the helper with a marker that names a different worktree:

   ```powershell
   node -e "import('./scripts/cargo-target-guard.mjs').then((m) => m.ensureFreshRefractCrates({ repoRoot: process.cwd(), targetDir: process.env.CARGO_TARGET_DIR }))"
   ```

   Before it, write `<targetDir>\.refract-build-owner.json` as `{"worktree":"c:/some/other/worktree","tree":"0000000000000000000000000000000000000000"}`.
6. Expected output: one line, `cargo-target: cleaning refract-tauri, refract-voice (last build c:/some/other/worktree @ 0000...; this build <this worktree> @ <tree>)`. Then `<targetDir>\debug\deps` has no `librefract_voice-*.rlib` and no `refract_tauri_lib*` outputs, and `.refract-build-owner.json` names this worktree and the current tree.
7. Run the same command again. Expected: no output, exit 0, no `cargo` process started (SC-007).
8. Run `cargo check -p refract-voice --manifest-path src-tauri/Cargo.toml -v` in this worktree. Expected: `Compiling` or `Checking refract-voice`, never `Fresh`, on the first run after the clean.
9. Corrupt the marker (`echo not json > <targetDir>\.refract-build-owner.json`) and run step 5's command. Expected: the line ends `(build marker unreadable; this build ...)`.
10. Create `<targetDir>\.refract-build-owner.lock` and set its time 20 minutes back. Run step 5's command. Expected: a line saying a stale lock was replaced, then the normal flow.

## Part C: the gate

11. Run `pnpm ci:local --full` with the shared `CARGO_TARGET_DIR`. Expected: the first rust step may print the cleaning line, later rust steps print nothing, the run passes.
12. Run `pnpm check:file-size` and `pnpm check:comment-density`. Expected: both pass.

Record each expected-versus-actual output in the PR description. Tidy `%TEMP%\scratch\2977\` when you finish.

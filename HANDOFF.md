# Handoff: #2995 reaper allow-list (clever-dove)

Written 2026-12-17 at about 11:44Z, before the Refract v0.83.0 restart.

## State

- PR #3021, "fix(scripts): reap merged worktrees holding generated src-tauri/binaries", Closes #2995. Still a draft, and `DIRTY` against main: only `docs/PLAN.md` conflicts. pr-fast passed on `c1f2dfc35`; CodeQL was in progress.
- The review gate passed: code-reviewer, security-auditor, and a test-reviewer re-review after fix `4b14969c6`.
- Issues filed: #3018 (p2, the `ci:local` sidecar skip split from #2995) and #3022 (p3, the reaper reports a removed worktree when its folder is left behind).
- Build slot 2 was taken at 11:34:09Z, with a 30-minute cap ending 12:04:09Z. `%TEMP%\scratch\build-slot-2\owner.txt` is still in place.
- `pnpm ci:local` was started on `c1f2dfc35` at 11:34:11Z as an OMP background bash job, not a detached WMI job. It writes no log file and no exit file; its output exists only in the session job. PIDs: pnpm `33712`, `scripts/ci-local.mjs` `31428`. At 11:43Z it was at the vite build step (PID `21812`). Expect the restart to kill it.

## Next steps

1. Check whether PIDs `33712` and `31428` are still alive.
   - If they are alive, the run's result cannot be recovered, because nothing records it. Let it finish, or ask the Director.
   - If they are gone, the run was lost.
2. Remove `%TEMP%\scratch\build-slot-2\owner.txt` by its literal path, then tell the Director the release time and that `ci:local` gave no result. Do not rerun without asking: the Director has to grant a new slot.
3. When the Director grants a rerun, run it detached, with a log file and an exit file.
4. After a green `ci:local`, merge origin/main and resolve `docs/PLAN.md` only. In the conflict, keep both sides' header lines and rows. Then mark the PR ready (`gh pr ready 3021`), wait for pr-fast and CodeQL on the new head, merge with `gh stack`, and send the Director the merge commit. Do not run the worktree reap yourself: the Director runs it.
5. In that report, confirm that pr-fast on Ubuntu skips the Windows-only test file `scripts/worktrees-reap.test.mjs` through `describe.skipIf`, rather than failing it.

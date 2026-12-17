# Handoff: #2995 reaper allow-list (clever-dove)

Written 2026-12-17 at about 11:44Z, before the Refract v0.83.0 restart.

## State

- PR #3021, "fix(scripts): reap merged worktrees holding generated src-tauri/binaries", Closes #2995. Still a draft, and `DIRTY` against main: only `docs/PLAN.md` conflicts. pr-fast passed on `c1f2dfc35`; CodeQL was in progress.
- The review gate passed: code-reviewer, security-auditor, and a test-reviewer re-review after fix `4b14969c6`.
- Issues filed: #3018 (p2, the `ci:local` sidecar skip split from #2995) and #3022 (p3, the reaper reports a removed worktree when its folder is left behind).
- Build slot 2 was taken at 11:34:09Z and released at 11:45:16Z, and `owner.txt` is removed.
- `pnpm ci:local` on `c1f2dfc35` passed: 25 steps passed and 6 were skipped (the Rust tier), in 10m56s. It finished before the restart. Do not rerun it.

## Next steps

1. Delete this `HANDOFF.md` in a commit, so it doesn't land on main.
2. Merge origin/main and resolve `docs/PLAN.md` only. In the conflict, keep both sides' header lines and rows. The Director approved this: if the merge touches only docs, no `ci:local` rerun is needed. If it touches anything else, ask first. Then mark the PR ready (`gh pr ready 3021`), wait for pr-fast and CodeQL on the new head, merge with `gh stack`, and send the Director the merge commit. Do not run the worktree reap yourself: the Director runs it.
3. In that report, confirm that pr-fast on Ubuntu skips the Windows-only test file `scripts/worktrees-reap.test.mjs` through `describe.skipIf`, rather than failing it.

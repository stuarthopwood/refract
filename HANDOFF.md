# Handoff - 2026-12-07

## Goal

Finish Refract issue #2558 (checklist Graph polish: chain highlight, status icons and tooltips on nodes, checklist order within layers, one card per `group` label). The work is on branch `feat/2558-graph` in worktree `C:/Repos/personal/pinion-worktrees/pinion/lane-2558b`, and PR #2765 targets `main`. The issue is done when PR #2765 passes a rebuild, a live check and `ci:local` at its current head, and is merged with the plan row updated.

This worktree (`daring-plover`) holds only this handoff. It is the director's base, not a lane.

## Current state

- #2510 (name the Personal Agent) is merged in PR #2762 (`b716fef67`), and the issue is closed. Its leftover Mediums and Lows are in follow-up #2763, which has no row of its own in `docs/PLAN.md` yet.
- #2558's spec amendment is merged in PR #2764 (`4f1f54445`).
- #2558's code is pushed to `feat/2558-graph` at `6180245a7`. It is renderer-only (no `src-tauri` or `src/shared` change), and PR #2765 lists 27 files.
- Reviews: code, test, security, accessibility, UI visual and performance all PASS. Three delta re-reviews also PASS, the last at `6180245a7`.
- Fixes in the last round: step card spacing moved onto the 8px grid (`src/renderer/components/StepCard.tsx`); the faded node border is `border-divider` instead of an opacity modifier; and a Manager-assigned step's status follows that Manager's Session (`ChecklistPanel.tsx`).
- Theme change: in `src/renderer/styles/themes/rose-pine-dawn.css`, `--button-outline-fg` changed from `var(--foreground)` to `var(--muted-foreground)`. This lifts the failing pair from 4.48:1 to 5.28:1, and `pnpm check:theme-contrast` passes all 12,030 pairs.
- Not verified at `6180245a7`:
  - The rebuild (`pnpm exec tauri build --debug --no-bundle`) failed because rustc ran out of memory: 0.5 GB free RAM, 4.4 GB free virtual memory and 6.3 GB free on C:. The log is `%TEMP%\scratch\2558-live\build4.log`.
  - The last live pass (run 4) ran on the old exe from `5dd7af15a`, so it doesn't count.
  - The last full `ci:local` stopped at `check:alpha-modifiers`, which has since been fixed. The steps after it have not run.
- PR #2765's draft flag: `pr://2765` reports it as not a draft and `CLEAN`, but it was opened as a draft. Confirm with `gh pr view 2765 --json isDraft`.
- Run `git status --short` in `lane-2558b` to confirm it has no uncommitted work.
- Checklist p11 (rev 241) is at its 40-item cap. Item i42 is `blocked` on Stuart freeing RAM and disk. Edit i42 rather than adding items.

## Next step

Ask Stuart whether he has freed RAM and disk. Once he has, run these in order, one cargo job at a time:

1. In `lane-2558b`, run `git pull --ff-only origin feat/2558-graph` and confirm the head is `6180245a7` or later.
2. Rebuild with `CARGO_TARGET_DIR=C:/Users/shopwood/.cargo-target/refract CARGO_BUILD_JOBS=1 CARGO_INCREMENTAL=0 pnpm exec tauri build --debug --no-bundle`, logging to `%TEMP%\scratch\2558-live\build5.log`.
3. Copy `C:/Users/shopwood/.cargo-target/refract/debug/refract-tauri.exe` to `%TEMP%\scratch\2558-live\refract-tauri.exe`. Check that its sha256 differs from `f27da324...` (the old exe).
4. Run the live check: `REFRACT_2558_ROOT=<absolute run5 folder> REFRACT_2558_EXE=<absolute exe copy> node scripts/verify-tauri-2558.mjs`. Expect `exitCode 0` and no failures in `run5/shots/report.json`.
5. Run `pnpm ci:local` with the same cargo variables, logging to `%TEMP%\scratch\2558-live\ci-local4.log`.
6. Add the live and `ci:local` results to the PR body. Run `gh pr ready 2765` and wait for the checks. Merge with `gh pr merge 2765 --squash --delete-branch`, because it is a single-PR stack (see `docs/stacked-prs.md`).
7. From `C:/Repos/personal/pinion`, run `pnpm worktrees:reap`, then `pnpm worktrees:reap --apply`.
8. Open a docs-only plan PR that marks #2558 done and adds a row for #2763. Docs-only PRs merge without asking.
9. Pick the next `docs/PLAN.md` row and confirm it with Stuart (grill first, then Spec Kit).

## Gotchas

- Do not merge PR #2753 (#2644). It waits on Stuart's manual checks: idle-stopped wake on a real omp, busy on a subagent, idle timeout, and Run now on a Missed step after a relaunch.
- Do not merge PR #2754 (#2512). It stays a draft until Stuart decides the character art licence and the About credit.
- Memory and disk: the shared cargo target grows with each build.
  - Run one cargo job at a time at `CARGO_BUILD_JOBS=1`.
  - Never run vitest or the live script beside a build.
  - A load-induced timeout in `src/renderer/styles/focus-ring-width.test.ts` was a false failure; it passes alone (4/4).
- A fresh worktree needs the voice sidecar `src-tauri/binaries/` (gitignored) copied in before `tauri build` passes. `lane-2558b` already has it.
- Live checks must use a private exe copy, because other lanes rebuild the shared `refract-tauri.exe`.
- `git pull` in `C:/Repos/personal/pinion` is policy-blocked. Use `git fetch` and `origin/main`, and pass `-c rerere.enabled=false` on every merge.
- The bash tool blocks `grep`, `cat`, `head` and `tail` in some commands, so use the grep and read tools. `cmd //c` opens an interactive shell, so wrap it in `powershell -NoProfile -Command`.
- Harness: agent type `reviewer` maps to an unsupported model, so use `code-reviewer`. Task spawns sometimes fail with "already owned by another session generation"; retry with a fresh name.
- Decisions made on Stuart's behalf, posted on #2558 and recorded in spec 001:
  - Cards group by the step's `group` label, with ungrouped steps under **Other steps**.
  - Complete nodes are muted, not green, to match the list's #2150 rule.
  - Reply on the issue to reverse either one.
- Stuart's lane status log is `C:/Users/shopwood/Refract-lanes.md`.

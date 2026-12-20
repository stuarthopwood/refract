# Handoff: Refract Dev Team controller (director)

## Goal

Run Refract (`stuarthopwood/refract`) story lanes in away mode, as Stuart asked: work through epics and issues from `docs/PLAN.md`, and cut a release with `pnpm release` after each epic. This worktree is the controller's (branch `daring-plover`, HEAD `8ec62fa9a`). The controller plans, briefs and merges, and edits no product code.

## Current state

- `#3034` (checklist tab groups) has merged as PR #3043 (`dc0945609`). Its Session and worktree are reaped.
- `#3015` (Live voice fixes, Session "Live voice fixes #2504"): PR #3059 at `aa3959219`. pr-fast, CodeQL and the code and security reviewers pass. It has slot 1 for hold 7 (fmt, clippy, `cargo test --lib voice::gemini::live`, 35-minute cap), and merges once that passes. Then cut v0.84.0.
- `#3030` (checklist replaces todo, Session "Checklist replaces todo #3030"): took slot 2 at 12:25:32Z on `159d4628c` (cap 13:25Z) for voice:build, `ci:local --full`, the debug build and the copy. A fresh code reviewer is re-checking the settings.rs file-size fix.
- `#3019` (Gemini replies switch): waiting for #3015 to merge, then does its renderer half.
- Follow-ups #3057 (WAV wording) and #3060 (Stop and Send placement) are filed.
- `#2504` stays open: the renderer Live controls, the local fallback and the real-key checks are still owed.
- PORT-772 (.NET) is paused until the new year. Stuart is off work.
- The working tree has no uncommitted changes apart from this file.

## Next step

1. Read the newest lane messages, then run `refract_checklist get`.
2. When #3015 merges: run `pnpm worktrees:reap --apply`, then cut v0.84.0 with `pnpm release` through a delegated worker.
3. Give the free slot to #3019, then to #3030's merge. Then pull the next story from `docs/PLAN.md` (UI first, two building lanes at once).
4. Save the three pending vault notes, which are in Mnemopi only: Stuart off work until the new year (2027), the WMI live-check env lesson, and two build slots from 2026-12-20.

## Gotchas

- Build slots: two from 2026-12-20. A third opens only if free RAM stays above about 5 GB with two holds running (it was 5 GB with two clippy runs). Cargo serialises on the shared `CARGO_TARGET_DIR` lock.
- Never launch a live-check exe through WMI. It drops `REFRACT_DATA_DIR` and hands off to Stuart's running Refract. Use a direct spawn with an explicit env.
- Skippy-Brain writes were blocked by the Director overlay (`src-tauri/src/omp/director_overlay.rs:65`). Stuart has added `mcp__skippy_brain_save_candidates` to the allow list, but the overlay only refreshes when a Session launches.
- No .NET work until 2027.
- Status file: `C:/Users/shopwood/Refract-lanes.md` (Away mode section at the end).

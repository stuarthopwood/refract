# Handoff: Refract Dev Team, 2026-12-17 restart for v0.83.0

## Released
- v0.83.0 released 11:39Z: PR #3011 (204d6701e), Release run 50036954443 green. Ships #2932, #2977, #2979 to #2983.

## Slot state at restart
- Both slots free. #2995 released slot 2 at 11:45:16Z and removed owner.txt.
- PORT-772 already has "slot free" for after the restart: full practice Specs run on slot 1, WMI-detached with log and exit file, 50-min cap, machine to itself.

## Lanes
- PORT-772 (R+ project, eager-hare, HEAD 9515cc45a): 53 files uncommitted on disk by repo rule; commits only if the full Specs run is green. Stuart's last working day; must be ready for feature review today.
- Reap generated binaries #2995 (clever-dove, PR #3021, HEAD c543a4c41): ci:local on c1f2dfc35 PASS (25 passed, 6 Rust-tier skipped, 10m56s). After restart: remove HANDOFF.md, merge origin/main (docs/PLAN.md only), mark ready, merge on pr-fast and CodeQL. Then the controller runs `pnpm worktrees:reap --apply` for 8 stuck worktrees. New issues #3018 (p2), #3022 (p3).
- Live voice fixes #2504 (keen-otter, fix/live-voice-errors, issue #3015, HEAD 4cb456c27, HANDOFF.md committed): Live error detail is a WIP commit; Rust in ad50e8f..5c99c48 mostly uncompiled. Owes one worker (VoiceLiveError fields, contract docs, IPC start-error release), then hold 1 (fmt, clippy, scoped cargo tests, 30 min) after PORT-772's run, then gate, then hold 2 (ci:local, voice:build, debug build, exe copy, 60 min). Ships v0.84.0.
- Refract Issue Logger (gentle-raven): re-runs filing of five voice and input issues, #2041 amend, one PLAN PR, with a duplicate check first.

## Slot order after restart
PORT-772 full Specs, then voice hold 1. #2995 needs no slot.

## Waiting on Stuart
- Tick i30 after installing v0.83.0; test Gemini spoken replies (#2932). Skip Live checks until v0.84.0.
- i12: grill #2887, #2888, #2896, #2880.

## Notes
- Checklist p14 is full (40 items); start a new checklist for #3015, #2995 and v0.84.0.
- refract_send_session_message to a busy Session failed once with "Agent is already processing"; reported.

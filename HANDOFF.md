# Handoff: Refract Dev Team (controller), paused 2026-12-17 16:30Z

Stuart paused all Session work at 16:30Z. Checklist p15 holds the state.

## Slot queue (one heavy hold at a time)
1. #3015 Live voice fixes (keen-otter, head 569513b75): detached WMI hold on slot 2 from 16:09:21Z, cap 17:09:21Z: fmt, full cargo test, 6 vitest files, check:parity, check:file-size. Read its log and exit file on resume. If it's green: live check, merge, cut v0.84.0.
2. PORT-772 patient-only Specs with coverage (30-minute cap). Not to be taken until Stuart restarts.
3. #3019 Gemini replies switch (ancient-tern): 30-minute Rust check (fmt, clippy, 4 scoped filters). Renderer half waits for #3015's merge; Stuart chose immediate-retry for "Use local this time".
4. #3034 Checklist tab groups (curious-osprey, PR #3043 draft, head 8c6ab7ff0): gate PASS; full ci:local + debug build hold.
5. #3030 Checklist replaces todo (bold-beaver, head af2ecd365): gate PASS; full ci:local + debug build hold. Re-merge main if #3015 or #3034 has landed.

## Rules in force
- No off-slot vitest over about 50 files while a slot is held.
- Lanes ask before every hold and every rerun.

## Filed today
#3038 voice settings layout, #3044 retired Replies model, #3046 one voice picker, #3048 checklist cap and remove.

## Stuart owes
- i2: grill #2887, #2888, #2896, #2880.
- Optional: git -C C:/Repos/personal/pinion branch -D docs/plan-2026-12-17-omp docs/plan-2026-12-17-voice
- Optional: git -C C:/Repos/personal/pinion merge --ff-only origin/main

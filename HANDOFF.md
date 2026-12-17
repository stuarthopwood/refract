# Handoff: Live and dictation voice fixes (#3015)

## Goal

Fix issue #3015 on branch `fix/live-voice-errors` (cut from `origin/main` `a4d9fc530`). A failed Gemini Live start hid its cause, and dictation could stick at **Transcribing**, blocking Live and speech until restart. The Gemini model pickers also listed non-speech models. Done means: all Phase 6 Convergence tasks in `specs/158-voice-gemini-live-2504/tasks.md` are complete, the five-reviewer gate passes, the final `ci:local` hold passes, and the PR is merged through `gh stack`.

Stuart's decisions are recorded on #3015 under "Decided by Stuart 2026-12-17". This Session is a child of Refract Dev Team (`07a97d0a-e7aa-4689-941f-dc393067214a`); report to it with `refract_send_session_message`.

## Current state

The working tree is clean, and every commit below is pushed except the handoff commit itself, which is pushed with this file.

- `bee0c25` spec convergence across specs 150, 155 and 158. The timeout is 60 s plus the clip length, capped at 180 s, and the spec says why.
- `ad50e8f` T350, T351, T352, T357: the bounded sidecar Stop wait, and release on timeout. The `voice::sidecar` tests passed (28 of 28). The `voice::manager` tests have not been run.
- `cd58267` T360 to T364: model filters from the real `models.list` fixture (`src-tauri/src/voice/gemini/fixtures/models_list_real.json`, which holds names and methods only; no key, checked). Vitest and typecheck pass. The Rust side has not been compiled.
- `7c8c079` T353: dictation and TTS errors name the model, status and redacted reason, plus `warn!`. It has not been compiled.
- `ffc0a84` T358: the renderer shows the Live detail line and clears `recording` after any voice error. Vitest (1290 tests) and typecheck pass.
- `d07dca5`, `c9b887b`, `5c99c48`: WIP for T354 and T356 (Live `errors.rs`, `session_finish.rs`, `session.rs`, `ipc/voice_live_gemini.rs`, and tests), plus rustfmt. It has not been compiled.
- `tasks.md` ticks: only T360 to T364 are ticked. Tick the rest once they are verified.

## Next step

1. Spawn one fresh worker for the rest of T354, T355 and T356, with no cargo. It owes:
   - the optional `model?`, `status?` and `reason?` fields on `VoiceLiveError` in `src/shared/ipc-voice.ts`, and in `src/shared/voiceLive.ts` if needed;
   - the two contract docs under specs 155 and 158;
   - the release of the capture and hold on IPC start errors, with tests.

   Rust must serialise those fields in camelCase and omit them when absent. The renderer already reads them as optional.
2. Ask Refract Dev Team for hold 1 (30-minute cap, hidden and detached, after PORT-772's .NET run, about 12:40Z): `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and `cargo test` filtered to `voice::manager`, `voice::sidecar`, `voice::gemini`, `voice::cloud_dictation`, `voice::cloud_speak`, `ipc::voice_gemini_speak` and `ipc::voice_live_gemini`. Set `CARGO_TARGET_DIR=C:/Users/shopwood/.cargo-target/refract`. No debug build.
3. Fix the failures, tick `tasks.md`, update `docs/PLAN.md` for #3015, then run the five-reviewer gate (`skill://quality-gate`) on the diff from `origin/main`.
4. Ask for hold 2 (60-minute cap, frozen head): `pnpm ci:local`, then `voice:build`, the debug build, and the exe copy to `%TEMP%\scratch\live-voice-fix\`. Then open the PR with `gh stack`, titled `fix(voice): ...`, with `Closes #3015`.

## Gotchas

- No cargo outside a hold granted by Refract Dev Team. The machine has 16 GB of RAM, and even scoped `cargo test` counts as a hold. Always ask, and wait for "slot free".
- Workers run out of request budget on large briefs. Keep each brief to about one task group and about 60 requests, and have workers commit as they go.
- Two workers share this checkout: give them disjoint files, have them stage by explicit path, and push from the director.
- The models fixture has `supportedGenerationMethods: [null]` for three models. `RawModel` skips null entries, so keep that.
- Stuart's real log is at `%LOCALAPPDATA%\com.stuarthopwood.refract.rust-preview\logs\Refract.log`. Never touch `%APPDATA%\refract-tauri` or his running exe.
- Scratch lives in `%TEMP%\scratch\live-voice-fix\` (a log copy and the v0.82.0 source). Delete it by literal path when the lane ends; the controller reaps the worktree.

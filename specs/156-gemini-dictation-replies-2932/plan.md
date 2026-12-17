# Implementation Plan: Personal Agent voice: Gemini Dictation and Spoken replies (#2932)

**Branch**: `spec/2932-gemini-dictation-replies` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)
**Input**: [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/gemini-dictation-replies-ipc.md](contracts/gemini-dictation-replies-ipc.md), [spec 155](../155-gemini-voice-provider-2931/plan.md), [ADR 0028](../../docs/adr/0028-gemini-is-a-cloud-voice-provider-with-the-key-held-in-rust.md)

## Summary

Three file-disjoint slices build against the contract: **Slice S** (sidecar, `src-tauri/refract-voice/`), **Slice R** (host Rust, `src-tauri/src/`), **Slice U** (renderer and shared types). Dictation: sidecar audio-capture mode, host buffers and uploads a WAV through the #2931 client, emits the existing transcript event. Replies: host synthesises per sentence (max two in flight), reorders, decodes, and feeds the sidecar playback queue through a new `PlayAudio` command. Voices: prebuilt from the API, custom voices as a local setting verified by `voices.get`. Errors: a typed `voice-gemini-error` event and an inline "Use local this time". Usage: each result carries its model, seconds and usage metadata; recording follows the pairwise #2932/#2933 rule below.

## Technical context

- **Languages**: Rust 2021 (Tauri v2 host and the `refract-voice` sidecar crate), TypeScript and React.
- **New dependencies**: none planned. `reqwest`, `serde_json`, `base64` (or the existing encoder) and `tokio` come from #2931 and the sidecar protocol; T300 confirms `base64` is already a dependency of both crates before any `Cargo.toml` change. No cargo is run in this planning step.
- **Testing**: Rust unit tests co-located (`*.test.rs` via `#[path]`), fake transports for every network call, a fake sidecar writer; Vitest for the renderer. Tests are written first and seen failing.
- **Constraints**: key never in the renderer, logs, events or `settings.json`; CSP unchanged; the issue's example custom-voice ID in no shipped file (FR-V6); files under 600 lines; `check:file-size` and `check:comment-density` pass; `src-tauri/src/store/settings.rs`, `store/voice.rs`, `ipc/voice.rs`, `src/shared/model.ts` and `VoiceSection.tsx` change additively (one-line registrations) because the Live (#2504) and Usage (#2933) lanes edit them in parallel.

## Constitution check

- Principle V (Tauri security baseline): the key and all Gemini hosts stay in Rust; no new capability, no CSP change. Pass.
- Testing HARD RULE V1: every FR has a co-located test (acceptance-to-test map in tasks.md). Pass.
- Reusable components HARD RULE and narrow-pane layout: the renderer uses shared components and the layout rules, and builds to the UI layout ruling in spec.md ("UI layout", 13 decisions). The ruling needs three small shared-component extensions (`OptionSelect` `groups`/`optionDescription`, `ValidatedTextField` `describedBy`, `VoiceMessageAlert` `'useLocal'`; T364 to T366), each with a co-located test. Pass.
- No god files: new behaviour goes in new modules (see below). Pass.

## Module layout (new files; existing files only get one-line additions)

Sidecar (`refract-voice/src/`): `capture_audio.rs` (audio-return capture mode), `play_audio.rs` (assembles `PlayAudio` chunks into the existing speak queue), additions to `protocol.rs` and `session.rs`.

Host (`src-tauri/src/voice/gemini/`): `audio.rs` (WAV and L16 decode, WAV encode), `voice_id.rs`, `voices.rs` (+ `voices_http.rs` production transport), `speech.rs` (+ `speech_http.rs`), `transcribe.rs` (+ `transcribe_http.rs`), `replies.rs` (ordering, in-flight cap, stop), `dictation.rs` (buffer, upload, terminal event). The speech and transcription results carry the model, audio seconds and raw `usageMetadata` as plain fields; there is no usage type or file. `errors.rs` and `mod.rs` gain the new codes. Host integration into `voice/speak.rs`, `voice/service.rs`, `voice/manager.rs` is by the smallest hooks that call the new modules (the implementer reads those files first; their internals are only partly verified here).

Store/IPC: `store/voice_gemini_voices.rs`, `ipc/voice_gemini_voices.rs`, one-line registrations in `store/voice.rs`, `store/settings.rs`, `ipc/mod.rs`.

Renderer (`src/renderer/features/settings/` and `features/voice/`): `GeminiVoicePicker.tsx`, `CustomVoiceForm.tsx`, `VoiceTierNote.tsx`, `useGeminiVoices.ts`, `AuditionButton.tsx`; `features/voice/geminiVoiceError.ts` (event to inline error state, one-shot local flag) and an inline error component built from the shared components (the #2931 inline error component is reused if `VoiceSection.tsx` already has one; implementer reads it first). Types in `src/shared/model.ts` as additive exports beside the #2931 ones.

## Dependency on #2933 (Usage recorder)

**Decided (Director, 2026-12-16; reconciled 2026-12-16).** #2933 owns the usage recorder API in `src-tauri/src/usage/voice_recorder.rs` (`VoiceUsageRecorder::record`, `parse_usage_metadata`; [issue comment](https://github.com/stuarthopwood/refract/issues/2932#issuecomment-7755822581), `specs/157-voice-usage-2933/contracts/voice-usage-recorder.md`). Spec 156 adds no recorder interface, stub, no-op call or usage type; the call results carry model, seconds and raw `usageMetadata`. The rule is pairwise between #2932 and #2933 only: if `voice_recorder.rs` is on `origin/main` when #2932 merges main, #2932 wires its own Gemini Dictation and Spoken-reply calls (T329; a failed call records `EndReason::Error`), with a fake-recorder test proving one record per call; if #2932 merges first, #2933 wires them. #2932 never wires #2504's Live path. Issue AC 8 is claimed only by the PR whose merge completes the wiring.

## Phasing

0. Fixtures and wire verification (T300).
1. Slices S, R and U in parallel against the contract (R's host integration depends on S's protocol types; U needs only the contract).
2. Join: host integration, docs, ADR amendment, PLAN row, live check (scratch build, never Stuart's data or key).

## Risks

- **Wire shapes unverified** (voices endpoints, custom-voice refusal, transcription model method): T300 gates the code that depends on them.
- **Protocol skew**: a stale sidecar ignores `PlayAudio`; the version gate gives a typed error instead.
- **Rate limits**: two in-flight TTS requests per reply and a reply cap come from one constant; a 429 ends the reply with `gemini_rate_limited`.
- **Latency of per-sentence synthesis**: first-audio delay is one request; accepted, measured in the live check, not optimised here.
- **Parallel lanes** editing the same shared files: all edits additive; rebase conflicts expected only in registration lines.

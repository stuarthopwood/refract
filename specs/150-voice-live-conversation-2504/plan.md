# Implementation Plan: Voice: live conversation mode for the Personal Agent (#2504)

**Branch**: `docs/2504-live-conversation` (docs); implementation lanes stack on the spec 149 lanes | **Date**: 2026-12-05 | **Spec**: [spec.md](./spec.md)
**Input**: spec 150 (clarified), [contracts/voice-ipc-v3.md](./contracts/voice-ipc-v3.md), [ADR 0022](../../docs/adr/0022-voice-runs-in-a-sidecar.md), [ADR 0023](../../docs/adr/0023-spoken-replies-use-pockettts.md), [ADR 0024](../../docs/adr/0024-live-turn-taking-uses-silero-vad-and-software-echo-cancellation.md). Citations are as read in this worktree (`origin/main` at `79c2b8118`). **"New" means not yet existing; "148" and "149" mean the code specs 148 and 149 add, which is not on `origin/main` yet (their branches are `feat/2500-*` and `feat/2502-*`); INFERENCE marks anything not read; GAP marks an unknown a named task settles.**

## Summary

Live conversation extends the spec 148 and 149 voice stack and adds no second sidecar, downloader, settings pattern or status component. The `refract-voice` sidecar gains a Silero VAD (sherpa-onnx VAD C API, same dynamically loaded DLL), a turn state machine, segment-wise transcription, a `sonora` echo canceller fed by the playback stream, barge-in and half-duplex fallback, and protocol v3. The Tauri backend gains a Silero download route, a `LiveManager` (one conversation at a time, end causes, 300 s idle end), three settings and the live requests. The renderer gains a pure turn reducer, a hook that sends each transcript as a message and stops the run on barge-in, a live status inside `ComposerVoice`, a "Live conversation" group in Settings > Personal Agent and palette actions. The CSP and capabilities do not change.

## Technical Context

- **Language**: Rust (sidecar, backend), TypeScript and React (renderer), as 148 and 149.
- **Sending a message** [VERIFIED]: `window.refract.chat.send(sessionId, text, images?)` returns `Result<{ queued: boolean }>` and `chat.stop(sessionId)` returns `Result<StopResult>` (`src/shared/ipc.ts:668-670`). The composer's own send path is `MessageInput.tsx` `sendOnce`; live mode calls the bridge directly and never touches the draft store.
- **Queueing** [VERIFIED]: `session/agent/chat.rs:167-169` sets `streamingBehavior: "followUp"` when the Session is working, so a message sent during a run queues behind it. FR-012 therefore stops the run first.
- **Session status** [VERIFIED]: `SessionStatus = 'idle' | 'working' | 'needs-you' | 'stopped'` (`src/shared/model.ts:263`). "Session stopped" in FR-016 means status `stopped` (the Session's process ended) or archive or delete, never a run Stop (clarification 26).
- **Personal Agent** [VERIFIED]: found by `usePersonalAgentSession` / `kind === 'personal'` (`features/personal-agent/useAgentOrb.ts:22-39`); server-side `SessionKind::Personal` and `is_personal()` in `store/session_kind.rs:29`.
- **Settings precedent** [VERIFIED]: `features/settings/PersonalAgentSection.tsx` (spec 149 adds its Spoken replies group there); 148's `store/voice.rs` extends the `idle_stop` pattern. The new group and settings sit beside them.
- **Composer mount** [VERIFIED]: `features/chat/MessageInput.tsx` mounts `ComposerStatusLine`; 148 adds `ComposerVoice` there and 149 mounts `SpeakingStatus` in it. `LiveStatus` mounts in `ComposerVoice` too, so `MessageInput.tsx` changes by nothing (600-line cap).
- **Palette precedent** [VERIFIED]: `palette/builtinActions.ts` entries with `id`, `label`, `group`, `when()`, `run()`; 148 adds "Dictate", 149 "Stop speaking".
- **Testing**: renderer tests colocated (`*.test.ts(x)`), pure helpers and server-render HTML (148 T023 pattern); Rust tests in `#[cfg(test)]`; loopback server pattern of 148 T011; in-memory pipe tests with fakes (149 T107 pattern).
- **Constraints**: 600-line cap; one cargo job at a time on the shared cache; no CSP or capability change; no transcript, reply text, audio or clip content in logs; OMP owns history (Constitution Principle I): live mode adds no text to a message and edits no transcript.

## Constitution Check

- Principle V (Tauri security baseline): no `media-src`, no new capability, no CSP change; the Silero file is fetched by the Rust backend like the other weights; microphone capture stays in the sidecar. The `sonora` crate is a pure-Rust dependency of the sidecar and adds no capability [INFERENCE: not built; T202 proves it and T241 diffs `src-tauri/capabilities` and `tauri.conf.json`]. PASS.
- Principle I (OMP owns history): `voice.interrupted` records `spokenSentences` in renderer state only and never rewrites the transcript or the next message (clarification 8). PASS.
- No other principle is touched.

## Phases and lanes

Four lanes, each naming its tests (see [tasks.md](./tasks.md)). Ids start at T201 so they never collide with specs 148 (T0xx) and 149 (T1xx).

| Lane | Scope | Depends on |
| --- | --- | --- |
| **A** Sidecar (Rust, `src-tauri/refract-voice/`) | protocol v3, `sonora` spike, VAD, turn machine, segments, echo canceller, playback counters, barge-in, live loop, measurement | 149 lane A merged (sidecar crate, protocol v2, playback, speak loop) |
| **B** Backend (Rust, `src-tauri/src/voice/`, `ipc/`, `store/`) | Silero manifest and download, settings, `LiveManager`, end causes, IPC, widened requests | A's protocol types (T201) and 149 lane B merged |
| **C** Renderer | store, bridge, turn reducer, hook, status, messages, settings group, palette, push-to-talk guard, About credit | contract only, against a fake bridge; 149 lane C for `voice-store`, `ComposerVoice`, `useSpokenReplies`, `VoiceModelPanel` |
| **D** Join | live check, gates, **Stuart's defaults and barge-in confirmation (human)** | A, B, C merged |

If a 149 lane has not merged when a 150 lane starts, the lane stacks its PR on the 149 PR for the same lane (`gh stack`), never copies 149 code. T202 (the `sonora` spike) runs before T206, T208 and T209; if it fails, the plan switches to half-duplex only (clarification 4) before lanes B and C finish.

## Design

### Sidecar (lane A)

- `protocol.rs` (149): v3 commands `mode`, `liveStart`, `liveStop`, `interrupt`; events `modeSet`, `liveReady`, `bargeInChanged`, `turn`, `interrupted`, `liveEnded`; `turnId` on `transcript`; two error codes; accepts 1, 2 and 3.
- `vad.rs`: `Vad` trait (`accept(&[f32]) -> Vec<VadEvent>` with speech start and end sample offsets) and `SherpaSilero` (libloading, same DLL as 148; model path from `liveStart`, size check before load); `FakeVad` for tests. The 2.0.3 DLL's VAD C entry points are [GAP, T203 proves them].
- `turn.rs` (pure): state machine over VAD events and a clock. Starts a turn after 0.3 s of speech, ends it after `silenceMs` of no speech, caps at 120 s, ignores bursts under 0.3 s, keeps a resume-before-timer in the same turn, hands closed speech segments to the segment queue.
- `segments.rs`: a worker that transcribes one segment at a time in order with the existing recogniser and joins texts at turn end (ADR 0024 consequence); `preroll.rs`: a 500 ms ring of cancelled-signal samples prepended to an interrupting turn.
- `echo.rs`: `EchoCanceller` trait, `SonoraAec` (10 ms frames at 16 kHz, render reference pushed from playback), `PassThrough`; used only while playback is active and never with `output: "headphones"`; an init failure returns `PassThrough` plus the `no-echo-canceller` fallback.
- `playback.rs` (149): a per-sentence drained-sample counter (source of `spokenSentences`) and a render tap that feeds `EchoCanceller`.
- `barge.rs` (pure): decides an interruption (0.3 s qualifying speech on the cancelled signal, 300 ms grace window after `speakStarted` on speakers), counts suspect interruptions, owns the half-duplex switch.
- `live.rs` and `session.rs`/`main.rs` (149): routes the four commands, drives capture into echo cancellation, VAD, turn machine and barge-in, emits the events, refuses `start` during live and `liveStart` during a recording with `busy`, never loads the recogniser or synthesizer before `liveStart` and `loadTts`, below-normal priority, stderr logging of lengths and timings only.
- Echo reference alignment and CPU are measured in T210; ADR 0024 did not measure them.

### Backend (lane B)

- `voice/manifest_vad.{rs,json}` and a `'vad'` route in 148's `Downloader` (single file, 5 MB free-space gate, `.part`, `Range`, streaming SHA-256, delete on mismatch to `vad_model_corrupt`); status read by size and SHA-256 from disk, never spawning the sidecar.
- `store/voice.rs`, `ipc/settings_voice.rs`: `voiceLiveEnabled` (false), `voiceLiveSilenceMs` (800), `voiceLiveOutput` (`speakers`), validated in Rust; enabling needs all four prerequisites.
- `voice/live.rs` (`LiveManager`): one conversation, keyed by `sessionId`; checks in order `live-disabled`, `not-personal-agent`, `recording-active`, `live-active`, models and clip, Silero; sends `loadTts`, `mode`, then `liveStart`; maps sidecar events to `voice.liveState`, `voice.turn`, `voice.interrupted`, `voice.transcript{turnId}`; ignores later `speak` for an interrupted `replyId`; never sends `shutdown` while live.
- End causes (`voice/live_end.rs`): End conversation, toggle off, model or clip removal, Session closed or archived or deleted, sidecar exit, capture error, 300 s idle (tokio timer reset by any `turn`, `speakStarted` or reply streaming signal). Each ends exactly once with a `reason` (SC-007 within 1 s).
- `ipc/voice_live.rs`: `voice.liveStart`, `voice.liveStop`, `voice.liveInterrupt`, `LiveStatus` in `getStatus`, the three events; widened `voice.startRecording`, `voice.speak`, `voice.download`, `voice.cancelDownload`, `voice.removeModel`, `voice.removeReplyClip` per the contract.

### Renderer (lane C)

- `features/voice/liveTurns.ts` (pure reducer): events `liveState`, `turn`, `transcript`, `interrupted`, `sessionStatus`, `speakState`, `ended`; state `{ phase, bargeIn, fallback, interrupted: { replyId, spokenSentences } | null }`; effects `send(turnId, text)`, `stopRun`, `announce(message)`. A transcript is sent once per `turnId`, in order, never when empty after trimming.
- `features/voice/useLiveConversation.ts`: mounted with 148's `usePushToTalk`; applies the reducer to bridge events, calls `chat.stop` (on `voice.interrupted`, and at send time if the Session is still working) then `chat.send`; sets the spoken-replies watermark at `liveState: listening` so earlier replies are not read; ends nothing itself.
- `features/voice/{LiveStatus.tsx, liveMessages.ts}`: phase text plus icon, permanent "Microphone on" label, End conversation and Stop speaking buttons, inline error with action, polite live region (148 helper by props), reduced-motion pulse off; mounted in `ComposerVoice` for the Personal Agent only. Start conversation is a `ComposerVoice` button shown only when `voiceLiveEnabled`.
- `features/settings/LiveConversationGroup.tsx` in `PersonalAgentSection.tsx`: toggle (blockers named), silence timer (a labelled range input 0.5 to 2.0 s, step 0.1, with `aria-valuetext`), Speakers or Headphones radio group with a one-line explanation each, Silero panel through 148's `VoiceModelPanel` with props.
- `usePushToTalk.ts` (148, extend): in a conversation never start a recording; in half-duplex while speaking call `liveInterrupt`.
- `useSpokenReplies.ts` (149, extend): enabled when a conversation is active for the Personal Agent whatever the toggle says; marks a reply stopped on `voice.interrupted`.
- `palette/builtinActions.ts`: "Start live conversation" and "End live conversation". About: Silero VAD credit (licence MIT [GAP: T220 confirms the file's licence and the exact credit text]).

### Data

`voiceLiveEnabled: boolean` (false), `voiceLiveSilenceMs: number` (800), `voiceLiveOutput: 'speakers' | 'headphones'` (`speakers`); file `<app data>/voice/silero/silero_vad.onnx`. No migration: unknown settings keys are preserved (148 T012 test).

## Risks

| # | Risk | Mitigation |
| --- | --- | --- |
| 1 | `sonora` 0.3.0 may not build, sign or cancel echo; ADR 0024 did not run it [GAP] | T202 proves it first; failure means half-duplex only with a `Decided:` comment (clarification 4) |
| 2 | Echo leaks on laptop speakers and the agent interrupts itself | AEC plus 300 ms grace window plus echo-loop guard that falls back to half-duplex; T210 and T240 measure; Stuart listens (T242) |
| 3 | The 2.0.3 DLL may not export the VAD C API [GAP] | T203 proves it with the real file before T204 onward builds on it; failure revises the plan (newer DLL or `ort`) before lane B proceeds |
| 4 | Barge-in aborts a long agent run | Accepted and stated in the toggle's description (clarification 7); the unheard text stays in the transcript |
| 5 | A message sent while the Session works queues behind the old reply | Stop the run first (FR-012, T233 test); [VERIFIED: `chat.rs:167-169`] |
| 6 | The microphone stays open unnoticed | Permanent "Microphone on" label, 300 s idle end, every end cause tested (T223) |
| 7 | Memory: recogniser 852 MB + speech 340 MB + VAD | lazy loads, nothing before `liveStart`, idle shutdown; T210 records the working set |
| 8 | Silero URL, hash and licence unpinned [GAP] | T220 reads the release asset, pins bytes and SHA-256, confirms the licence |
| 9 | Turns reorder when a transcription is slow | one transcription at a time, ids on every turn, reducer test with two quick turns |
| 10 | "Session stopped" conflated with a run Stop, so barge-in ends the conversation | clarification 26; T223 test that `chat.stop` does not end a conversation |
| 11 | Sleep or resume leaves the microphone half-open | capture error ends with `mic_unavailable`; T209 test with a failing fake capture |
| 12 | Defaults unconfirmed (0.8 s, Speakers) | T242 human gate; FR-025 |

## Project Structure

```
specs/150-voice-live-conversation-2504/{spec.md, plan.md, tasks.md, analysis.md, contracts/voice-ipc-v3.md}
src-tauri/refract-voice/src/{protocol.rs (v3), vad.rs, turn.rs, segments.rs, preroll.rs, echo.rs, barge.rs, live.rs, playback.rs (counters, render tap), session.rs, main.rs}
src-tauri/src/voice/{manifest_vad.rs, manifest_vad.json, live.rs, live_end.rs}      # new
src-tauri/src/ipc/{voice_live.rs, voice.rs, voice_speak.rs, settings_voice.rs}       # new / widened
src-tauri/src/store/voice.rs                                                          # three settings added
src/shared/ipc.ts                                                                     # v3 names and types
src/renderer/
+-- state/voice-store.ts                      # live status and actions (148 file extended)
+-- features/voice/{liveTurns.ts, useLiveConversation.ts, LiveStatus.tsx, liveMessages.ts}
+-- features/voice/{usePushToTalk.ts, useSpokenReplies.ts, ComposerVoice.tsx}   # extended
+-- features/settings/LiveConversationGroup.tsx   # + PersonalAgentSection.tsx
+-- features/palette/builtinActions.ts        # start and end live conversation
```

**Structure Decision**: all voice code stays in 148's folders; no new package or folder.

## Complexity

No constitution violation. New dependencies: `sonora` (pure Rust AEC3, sidecar only) [GAP, T202]; nothing else beyond 148's `cpal` and sherpa-onnx DLL, which already cover capture, output and the VAD API.

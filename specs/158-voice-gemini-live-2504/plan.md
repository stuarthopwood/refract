# Implementation Plan: Voice: Gemini Live conversation (#2504, cloud path)

**Branch**: `docs/2504-gemini-live-spec` (docs); implementation lanes stack with `gh stack` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)
**Input**: spec 158 (clarified), [contracts/gemini-live-ipc.md](contracts/gemini-live-ipc.md), [spec 155](../155-gemini-voice-provider-2931/plan.md), [spec 150 plan](../150-voice-live-conversation-2504/plan.md), ADR 0022, 0024, 0028. Citations as read on `origin/main` at `32b790073`. **[VERIFIED]** read, **[INFERENCE]** not run, **[GAP]** a named task settles it.

## Summary

A new `src-tauri/src/voice/gemini/live/` module speaks the raw `BidiGenerateContent` protocol over a `LiveTransport` trait. A session task owns the state machine (connect, setup, stream, resume, end); it takes audio in from a `LiveAudio` trait (capture, playback), tool calls out to a `Delegate` trait (the Personal Agent), a `Clock` trait and a `UsageSink` trait. Every collaborator has a fake, so all behaviour is unit-tested with no network and no microphone. `voice.liveStart` routes through `resolve_provider(Live)`; the local path (spec 150) is untouched.

## Research

- **Protocol** [VERIFIED, <https://ai.google.dev/api/live> mirrored at <https://aistudio.google.com/api-reference/live>]: endpoint `/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent`; first message `setup`; wait for `setupComplete`; client messages `realtimeInput` (`audio` blob `audio/pcm;rate=16000`, `audioStreamEnd`), `clientContent`, `toolResponse`; server messages `serverContent` (`modelTurn.parts[].inlineData`, `inputTranscription`, `outputTranscription`, `turnComplete`, `interrupted`), `toolCall`, `toolCallCancellation`, `goAway.timeLeft`, `sessionResumptionUpdate{newHandle,resumable}`, `usageMetadata`. Setup fields: `generationConfig`, `systemInstruction`, `tools`, `realtimeInputConfig`, `sessionResumption`, `contextWindowCompression`, `inputAudioTranscription`, `outputAudioTranscription`. Wire spelling of `speechConfig`, `thinkingConfig`, `triggerTokens` and `slidingWindow` comes from the AI Studio sample in the issue comment of 2026-12-15 [VERIFIED as sample].
- **Close codes** [VERIFIED]: 1007 invalid payload (including unsupported voice ID); 1008 policy (120 s client inactivity with no `goAway`, expired credentials, duplicate session on one handle); 1011 internal (quota 429, max duration, unheeded `goAway`); 1000/1005 normal. Ping/Pong does not reset the 120 s timer.
- **Limits** [VERIFIED, issue sample]: one connection about 10 minutes; audio-only without compression 15 minutes; resumption handles valid 2 hours.
- **Crate** [DECIDED]: `tokio-tungstenite` 0.30 (docs.rs feature list read: `connect`, `handshake`, `stream`, `rustls-tls-webpki-roots`, `rustls-tls-native-roots`, `native-tls`). `Cargo.lock` has `rustls` 0.23.46, `rustls-webpki` 0.103.15 and `tokio-rustls` 0.26.6 but no `tungstenite`; `tokio` (full), `futures-util` 0.3.34, `base64` 0.23, `serde_json` and `reqwest` (`rustls`) are present. Choose `default-features = false, features = ["connect", "rustls-tls-webpki-roots"]` so TLS stays rustls (no native-tls, matching `reqwest`'s `rustls` feature). T301 pins the exact version and checks `cargo tree -d` for a duplicate `rustls` [INFERENCE]. Context7 was blocked by policy in this run, so the crate API was confirmed from docs.rs only: `connect_async(request)` returns a `WebSocketStream` that is a `Stream + Sink` of `Message`; custom headers go on the `IntoClientRequest` request; `Message::Close(Some(CloseFrame{code,reason}))` gives the close code [INFERENCE until T303 compiles it].
- **Audio path** [GAP]: capture (cpal) and playback live in the `refract-voice` sidecar (ADR 0022). Gemini needs 16 kHz mono PCM16 in and plays 24 kHz PCM16 out. T302 decides between (a) sidecar protocol v4 commands `captureStream`/`playPcm` carrying binary or base64 frames over the existing pipe, and (b) host-side cpal. Default expectation: (a), keeping microphone code in one place; the `LiveAudio` trait hides the choice, so spec and tests do not change.

## Constitution check

- Principle V: key only in the upgrade header, held in Rust; no CSP or capability change; asserted by T322 (diff of `tauri.conf.json` and `capabilities`). PASS.
- Principle I: voice turns are Refract-owned entries, never edited into OMP history. PASS.
- Testing HARD RULE V1: every unit has a co-located test; fakes only for the network, clock, capture and Personal Agent. PASS.

## Design

Files under `src-tauri/src/voice/gemini/live/` (all new, each under 600 lines, each with a `*.test.rs`):

| File | Role | Test file |
| --- | --- | --- |
| `mod.rs` | `LiveSession` facade, public types | `mod.test.rs` |
| `wire.rs` | serde types for client and server messages | `wire.test.rs` |
| `setup.rs` | `build_setup(...)`, built-in default persona, tool description | `setup.test.rs` |
| `transport.rs` | `LiveTransport` trait and `WsTransport` (tokio-tungstenite) | `transport.test.rs` (fake) |
| `session.rs` | state machine: connect, setup, stream, resume, end | `session.test.rs` |
| `resume.rs` | handle store, `goAway` handling, backoff, gap buffer | `resume.test.rs` |
| `keepalive.rs` | silence-frame timer over `Clock` | `keepalive.test.rs` |
| `delegate.rs` | `ask_personal_agent` bridge, timeout, error results | `delegate.test.rs` |
| `turns.rs` | transcription to voice turns, ordering | `turns.test.rs` |
| `errors.rs` | close-code and HTTP mapping to `GeminiError` plus `LiveEnd` | `errors.test.rs` |
| `usage.rs` | record builder and `UsageSink` trait | `usage.test.rs` |
| `audio.rs` | `LiveAudio` trait, PCM chunking/resample helpers | `audio.test.rs` |

Wiring (additive): `voice/gemini/mod.rs` gains `pub mod live;` and `GeminiError::VoiceRejected`; `ipc/voice_live_gemini.rs` (new) handles `voice.liveStart` routing for the Gemini path and the `voice:liveState`/`voice:liveNotice` events; `store/voice_turns.rs` (new) persists voice turns; `store/voice_gemini.rs` (spec 155) gains `voiceLiveVoice`; `store/settings.rs` known keys gain one key (additive).

### Lanes

| Lane | Scope | Depends on |
| --- | --- | --- |
| **R** Rust core | wire, setup, errors, resume, keepalive, delegate, turns, usage, session with fakes | spec 155 merged; T301 |
| **A** Audio and transport | `WsTransport`, sidecar protocol v4 or host capture, playback of 24 kHz PCM | R's traits (T305) |
| **S** Storage and IPC | voice turn store, `voice.liveStart` routing, events, `voiceLiveVoice` setting | R's types |
| **U** Renderer | **pending the UI decision record** | contract only |
| **D** Join | `ci:local`, live smoke with a real key (Stuart's), PR evidence | R, A, S, U |

## Risks

| # | Risk | Mitigation |
| --- | --- | --- |
| 1 | Header-based key on the upgrade may not be accepted [GAP] | T303 proves against docs/real run; fallback is documented before code (query key is forbidden by FR-013 unless logs are proven free of URLs) |
| 2 | Audio path through the sidecar adds latency [GAP] | T302 measures; `LiveAudio` isolates it |
| 3 | Non-blocking tool calls unsupported [GAP] | T304; session simply waits and Gemini says "one moment" from the instruction text |
| 4 | Transcript entry kind collides with OMP-owned history | T311 reads `omp/transcript.rs:47`; entries are stored apart and merged at read time |
| 5 | Shared-file conflicts with #2932/#2933 | additive-only edits; rebase before merge |
| 6 | `tokio-tungstenite` pulls a second `rustls` | T301 `cargo tree -d` gate |
| 7 | Reconnect double-session on one handle (1008) | reconnect only after old socket closed (T314 test) |

## Project structure

```
specs/158-voice-gemini-live-2504/{spec.md, plan.md, tasks.md, analysis.md, contracts/gemini-live-ipc.md}
src-tauri/src/voice/gemini/live/*.rs (+ *.test.rs)       # new
src-tauri/src/ipc/voice_live_gemini.rs (+ .test.rs)      # new
src-tauri/src/store/voice_turns.rs (+ .test.rs)          # new
src-tauri/Cargo.toml                                     # tokio-tungstenite added
```

**Complexity**: one new dependency (`tokio-tungstenite`); no constitution violation.

# Implementation Plan: Voice: Gemini Live conversation (#2504, cloud path)

**Branch**: `docs/2504-gemini-live-spec` (docs); implementation lanes stack with `gh stack` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)
**Input**: spec 158 (clarified), [contracts/gemini-live-ipc.md](contracts/gemini-live-ipc.md), [spec 155](../155-gemini-voice-provider-2931/plan.md), [spec 150 plan](../150-voice-live-conversation-2504/plan.md), ADR 0022, 0024, 0028. Citations as read on `origin/main` at `32b790073`. **[VERIFIED]** read, **[INFERENCE]** not run, **[GAP]** a named task settles it.

## Summary

A new `src-tauri/src/voice/gemini/live/` module speaks the raw `BidiGenerateContent` protocol over a `LiveTransport` trait. A session task owns the state machine (connect, setup, stream, resume, end); it takes audio in from a `LiveAudio` trait (capture, playback), tool calls out to a `Delegate` trait (the Personal Agent), a `Clock` trait and a `UsageSink` trait. Every collaborator has a fake, so all behaviour is unit-tested with no network and no microphone. `voice.liveStart` routes through `resolve_provider(Live)`; the local path (spec 150) is untouched.

## Research

- **Protocol** [VERIFIED, <https://ai.google.dev/api/live> mirrored at <https://aistudio.google.com/api-reference/live>]: endpoint `/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent`; first message `setup`; wait for `setupComplete`; client messages `realtimeInput` (`audio` blob `audio/pcm;rate=16000`, `audioStreamEnd`), `clientContent`, `toolResponse`; server messages `serverContent` (`modelTurn.parts[].inlineData`, `inputTranscription`, `outputTranscription`, `turnComplete`, `interrupted`), `toolCall`, `toolCallCancellation`, `goAway.timeLeft`, `sessionResumptionUpdate{newHandle,resumable}`, `usageMetadata`. Setup fields: `generationConfig`, `systemInstruction`, `tools`, `realtimeInputConfig`, `sessionResumption`, `contextWindowCompression`, `inputAudioTranscription`, `outputAudioTranscription`. Wire spelling of `speechConfig`, `thinkingConfig`, `triggerTokens` and `slidingWindow` comes from the AI Studio sample in the issue comment of 2026-12-15 [VERIFIED as sample].
- **Close codes** [VERIFIED]: 1007 invalid payload (including unsupported voice ID); 1008 policy (120 s client inactivity with no `goAway`, expired credentials, duplicate session on one handle); 1011 internal (quota 429, max duration, unheeded `goAway`); 1000/1005 normal. Ping/Pong does not reset the 120 s timer.
- **Limits** [VERIFIED, issue sample]: one connection about 10 minutes; audio-only without compression 15 minutes; resumption handles valid 2 hours.
- **Crate** [DECIDED]: `tokio-tungstenite` 0.30 (docs.rs feature list read: `connect`, `handshake`, `stream`, `rustls-tls-webpki-roots`, `rustls-tls-native-roots`, `native-tls`). `Cargo.lock` has `rustls` 0.23.46, `rustls-webpki` 0.103.15 and `tokio-rustls` 0.26.6 but no `tungstenite`; `tokio` (full), `futures-util` 0.3.34, `base64` 0.23, `serde_json` and `reqwest` (`rustls`) are present. Choose `default-features = false, features = ["connect", "rustls-tls-webpki-roots"]` so TLS stays rustls (no native-tls, matching `reqwest`'s `rustls` feature). T301 pins the exact version and checks `cargo tree -d` for a duplicate `rustls` [INFERENCE]. Context7 was blocked by policy in this run, so the crate API was confirmed from docs.rs only: `connect_async(request)` returns a `WebSocketStream` that is a `Stream + Sink` of `Message`; custom headers go on the `IntoClientRequest` request; `Message::Close(Some(CloseFrame{code,reason}))` gives the close code [INFERENCE until T316 compiles it].
- **Audio path** [DECIDED, Skippy delegated by Stuart 2026-12-16]: capture (cpal) and playback live in the `refract-voice` sidecar (ADR 0022). Gemini needs 16 kHz mono PCM16 in (`audio/pcm;rate=16000`) and returns 24 kHz PCM16 [VERIFIED, <https://ai.google.dev/api/live>]. Live reuses #2932's sidecar primitives (`Event::AudioChunk`, `Event::AudioEnd`, `encode_pcm16`/`decode_pcm16`, `AUDIO_CHUNK_BYTES`, `PROTOCOL_VERSION` 3) and adds three Live-only commands: `LiveCaptureStart`, `LivePlay` and `PlayAudioFlush`. Reason: #2932 capture buffers until Stop, its capture and playback refuse each other with Busy, and its sentence queue holds at most 32 sentences, while Live needs streaming full duplex. Conditions: (1) the duplex exemption applies only while a Live session is active, and every existing Busy rule is unchanged outside Live (tests cover both); (2) `LivePlay` has a bounded queue and backpressure is visible to the session, never dropped silently; (3) `PlayAudioFlush` has generic semantics but is wired only into the Live path. Merge rule: whoever merges second drops its duplicate copy of the shared definitions, keeps both lanes' commands, and bumps the single constant only if main has moved. Keeping microphone code in one place; the `LiveAudio` trait hides the choice.
- **Key header and non-blocking calls** [DECIDED from docs]: see spec.md "Not verified (needs a real key)". No real Gemini key exists for the agents; both decisions are built and tested behind fakes (T303, T304, T310, T316) and confirmed by Stuart's smoke run (T341).

## Dependencies

- **Spec 155** (merged, PR #2947): consumed as is.
- **Spec 150, local Live: not implemented on `origin/main`** [VERIFIED at `32b790073`]: no `liveStart`, `liveStop` or `liveReady` anywhere in `src/` or `src-tauri/`; `PROTOCOL_VERSION` is 2 in `src-tauri/refract-voice/src/lib.rs` (spec 150 needs 3); `src/renderer/features/voice/` has no Live hook, status or settings group; `docs/PLAN.md` lists #2504 as one open row and spec 150's tasks T201-T242 are all unchecked. Consequence: the Gemini path cannot rely on spec 150's code. tasks.md Phase 0b says which spec 150 parts spec 158 builds on when they land (IPC contract, `ComposerVoice` mount, settings group) and which minimal parts it adds if they have not (provider-neutral IPC shell, minimal Start/End control, `canUseLocal` false). The local engine itself is never built by spec 158.
- **#2933** (Usage recorder): conditional, pairwise rule in spec.md FR-012 and tasks.md T323. Never a dependency before it is on main.
- **#2932**: no dependency; shared files change additively and are rebased before merge.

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

**Amended 2026-12-21 (#3046):** `voiceLiveVoice` becomes the one voice for every Gemini mode and `store/voice_gemini.rs` gains `voiceLiveFallbackVoice` (a prebuilt name; the setter accepts only a name in the last fetched `list_prebuilt` result, held in memory, guarded by `validate_live_voice`); `STOCK_LIVE_VOICES` is deleted and nothing replaces it; `voiceRepliesGeminiVoice` and its channel are removed after a one-shot migration in `store/voice_gemini_voices.rs` (Replies voice to the main voice, old Live voice to the fallback); `voice.gemini.listVoices` carries `stock`. Detail: FR-011 and tasks.md Phase 7.

### Lanes

| Lane | Scope | Depends on |
| --- | --- | --- |
| **R** Rust core | wire, setup, errors, resume, keepalive, delegate, turns, usage, session with fakes | spec 155 merged; T301 |
| **A** Audio and transport | `WsTransport`, Live sidecar commands (`LiveCaptureStart`, `LivePlay`, `PlayAudioFlush`) on #2932's primitives, playback of 24 kHz PCM | R's traits (T305) |
| **S** Storage and IPC | voice turn store, `voice.liveStart` routing, events, `voiceLiveVoice` setting | R's types |
| **U** Renderer | `GeminiVoiceGroup` Live voice row, `GeminiLiveAlert`, ended notice, voice-turn kinds, engine label, shared types (T330-T338) | contract; spec 150 lane C or T352 |
| **D** Join | `ci:local`, live smoke with a real key (Stuart's), PR evidence | R, A, S, U |

## Risks

| # | Risk | Mitigation |
| --- | --- | --- |
| 1 | Header-based key on the upgrade may not be accepted [GAP, real key] | decided from docs (T303), tested with a loopback server (T316); if T341 shows it rejected, the change is one line in `transport.rs`; a query key stays forbidden by FR-013 unless logs are proven free of URLs |
| 2 | Audio path through the sidecar adds latency [GAP, real key] | `LiveAudio` isolates it; T341 measures on real hardware; spec.md "Not verified" item 4 |
| 3 | Non-blocking tool calls unsupported or `scheduling` placed differently on the wire [GAP, real key] | decided from the tool-use page behind `FakeTransport` (T304, T310); a model without async calling simply waits; spec.md "Not verified" item 3 |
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

**Complexity**: one new dependency (`tokio-tungstenite`, rustls only); no constitution violation.

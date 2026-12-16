# Tasks: Voice: Gemini Live conversation (#2504, cloud path)

**Input**: [spec.md](spec.md), [plan.md](plan.md), [contracts/gemini-live-ipc.md](contracts/gemini-live-ipc.md)
**Tests**: required (Testing HARD RULE V1); co-located, written first and seen failing. No test opens a network connection: `FakeTransport` implements `LiveTransport`; `FakeClock` implements `Clock`; `FakeAudio`, `FakeDelegate`, `FakeUsageSink` likewise.
**Files**: every file under 600 lines. Shared files (`store/settings.rs` known keys, `store/voice.rs`, `ipc/voice.rs`, `src/shared/model.ts`, `src/shared/ipc.ts`, `VoiceSection.tsx`) change **additively only** (one key, one line, one export); rebase on #2932 and #2933 before merge. Ids T301+ (spec 150 uses T2xx, 155 T2xx).
All paths below are under `src-tauri/src/voice/gemini/live/` unless stated. [P] = touches a file no other open task touches.

## Phase 0: Setup and spikes

- [ ] T301 Add `tokio-tungstenite` (`default-features = false`, `connect`, `rustls-tls-webpki-roots`) to `src-tauri/Cargo.toml`; check `cargo tree -d` shows no second `rustls` (plan Risk 6)
- [ ] T302 Spike: decide audio path (sidecar protocol v4 `captureStream`/`playPcm` vs host cpal); record in `plan.md`; measure added latency
- [ ] T303 Spike (Stuart's key, manual): confirm `x-goog-api-key` on the upgrade and the real setup wire spelling against the fixture; commit a sanitized `fixtures/setup.json`
- [ ] T304 Spike: confirm non-blocking function calls (`behavior`/scheduling) in the tool-use page; record in `plan.md`

## Phase 1: Lane R, Rust core (tests first)

- [ ] T305 [P] [US1] `wire.test.rs` then `wire.rs`: serde round-trips for every client and server message used (setup, realtimeInput, toolResponse, serverContent parts, toolCall, toolCallCancellation, goAway, sessionResumptionUpdate, usageMetadata); several parts in one event (FR-003, FR-006)
- [ ] T306 [P] [US1] `setup.test.rs` then `setup.rs`: builder matches `fixtures/setup.json`; persona first then tool description; empty persona gives the default; a scan test asserts the default text is the only persona text in `src-tauri/` (FR-003, FR-004, SC-005)
- [ ] T307 [P] [US5] `errors.test.rs` then `errors.rs`: HTTP 401/403/429, offline, close 1007/1008 (inactivity vs credentials)/1011 (quota vs duration)/1000/1005 map to `GeminiError` codes, `gemini_voice_rejected` and `LiveEnd`; messages contain no key (FR-009, FR-010, FR-011, SC-008)
- [ ] T308 [P] [US4] `keepalive.test.rs` then `keepalive.rs`: with `FakeClock`, 10 minutes of silence send frames at 5 s and never reach 120 s; Pong does not count (FR-008, SC-007)
- [ ] T309 [P] [US4] `resume.test.rs` then `resume.rs`: handle kept only when `resumable`; `goAway` triggers reconnect before `timeLeft`; backoff 250 ms, 1 s, 3 s then end; 2 s gap buffer; expired handle ends as `limit`; reconnect waits for the old socket to close (FR-007, Risk 7)
- [ ] T310 [P] [US2] `delegate.test.rs` then `delegate.rs`: `toolCall` reaches `FakeDelegate` once; success, rejection, failure, 300 s timeout and cancellation each produce one `toolResponse` with the same `id`; unknown function gives an error result; 32 KB truncation (FR-005, SC-003)
- [ ] T311 [P] [US3] `turns.test.rs` then `turns.rs`: input and output transcription chunks flush at `turnComplete`/`interrupted` in order with roles; empty text writes nothing (FR-006, SC-004). First read `src-tauri/src/omp/transcript.rs:47` and record how voice turns stay outside OMP history
- [ ] T312 [P] [US6] `usage.test.rs` then `usage.rs`: one record per session with durations, tokens from `usageMetadata` and end reason; sink failure does not fail the session; no text in the record (FR-012, SC-009)
- [ ] T313 [P] [US1] `audio.test.rs` then `audio.rs`: `LiveAudio` trait, 16 kHz chunking, 24 kHz output buffering (FR-002)
- [ ] T314 [US1] `session.test.rs` then `session.rs`: open, setup, `setupComplete` gate, stream, close and microphone release within 1 s; no transport without `gemini` from `resolve_provider`; one `ended` per session (FR-001, FR-002, FR-009, SC-001, SC-002); `mod.rs` and `mod.test.rs` for the facade
- [ ] T315 [US5] extend `session.test.rs`: each failure class emits `voice:liveError` with `canUseLocal`; `localOnce` constructs no transport and never changes the saved provider (FR-010, FR-014, SC-008)

## Phase 2: Lane A, transport and audio

- [ ] T316 [US1] `transport.test.rs` then `transport.rs`: `WsTransport` over `tokio-tungstenite` with the key header; a loopback test server in-process on `127.0.0.1` (no internet) proves upgrade, text frames and close codes; key absent from every error string (FR-002, FR-013)
- [ ] T317 [US1] Audio implementation chosen in T302 (sidecar `refract-voice` protocol v4 and `src-tauri/src/voice/sidecar.rs` additive, or host capture) with its own test files; mic release test with a failing and a stopping fake capture
- [ ] T318 [US1] Playback of 24 kHz PCM through the existing playback path; barge-in (`interrupted`) flushes it (spec Summary)

## Phase 3: Lane S, storage and IPC

- [ ] T319 [P] [US3] `src-tauri/src/store/voice_turns.test.rs` then `voice_turns.rs`: append, read in order, survive restart, never touch the OMP session file
- [ ] T320 [US1] `src-tauri/src/ipc/voice_live_gemini.test.rs` then `voice_live_gemini.rs`: `voice.liveStart` routing and refusal order (spec 150 order first, then `gemini_missing_key`), events per contract (FR-014, FR-015); additive registration in `ipc/voice.rs`
- [ ] T321 [P] `settings.setVoiceLiveVoice` and the `voiceLiveVoice` key in `store/voice_gemini.rs` with a test: default `Orus`, validation, custom `voice_...` refused (FR-011); one additive line in `store/settings.rs` known keys
- [ ] T322 [P] Guard test: `tauri.conf.json` `connect-src` and `capabilities/` unchanged; no key or persona text in logs (FR-013, SC-010)
- [ ] T323 Wire the usage sink to the #2933 recorder (additive), after #2933 merges; until then a trait-only sink with its test (FR-012)

## Phase 4: Lane U, renderer (pending the UI decision record)

- [ ] T330 PENDING: Live status line, Gemini voice picker, inline error with "Use local this time", chat notice and voice-turn labels, announcements. Requirements FR-U01.. are added to spec.md when the Manager's UI ruling arrives; tests to be named then (co-located `*.test.tsx`, shared components only)
- [ ] T331 PENDING: `src/shared/ipc.ts` and `model.ts` additive types for the contract events and `localOnce`

## Phase 5: Join

- [ ] T340 `pnpm ci:local` plus debug Tauri build under the build slot; `check:file-size` and `check:comment-density` pass
- [ ] T341 Human (Stuart): live smoke with a real key: start, speak, a delegated request, a 11-minute run across `goAway`, Stop releases the microphone
- [ ] T342 Update `docs/PLAN.md` row for #2504 and regenerate `docs/plan.html` in the implementation PR

## Dependencies and order

- T301-T304 first; T305-T313 are independent files; T314 needs T305-T313; T315 needs T314; Lane A needs T314's traits; Lane S needs T305 and T311.
- Acceptance-to-test map (issue ACs): AC1 -> T314, T316; AC2 -> T310; AC3 -> T311, T319 (+ T330); AC4 -> T306; AC5 -> T309, T307; AC6 -> T308; AC7 -> T315, T307; AC8 (custom voice, manual) -> parked to the spike, defensive 1007 -> T307, T321; AC9 -> T312, T323; AC10 -> T315, T320; AC11 -> T340.

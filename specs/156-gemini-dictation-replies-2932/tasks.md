# Tasks: Personal Agent voice: Gemini Dictation and Spoken replies (#2932)

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/gemini-dictation-replies-ipc.md](contracts/gemini-dictation-replies-ipc.md)
**Tests**: required (Testing HARD RULE V1); co-located, written first and seen failing. Rust tests are `*.test.rs` beside the file via `#[path]`; renderer tests are `*.test.ts(x)` beside the file.
**Slices**: Slice S (sidecar, T301-T308), Slice R (host Rust, T310-T330), Slice U (renderer, T340-T357) touch disjoint files and build against the contract in parallel; Phase 4 joins them. A task marked [P] touches a file no other open task touches. Task IDs continue from T300 (spec 155 used T200-T238).
**Shared-file rule**: edits to `store/settings.rs`, `store/voice.rs`, `ipc/voice.rs`, `ipc/mod.rs`, `src/shared/model.ts` and `VoiceSection.tsx` are one-line additive registrations only (Live and Usage lanes edit them in parallel).
**Never in any task**: the issue's example custom-voice ID, a real key, `%APPDATA%\refract-tauri`.

## Phase 0: Verify before wiring

- [ ] T300 Read the live Gemini docs the issue links (speech generation, voice replication, voices API, Gemini Transcribe 1, models list) and record key-free fixtures under `src-tauri/src/voice/gemini/fixtures/`: a TTS `generateContent` response (WAV and L16 variants), a transcription response with `usageMetadata`, `voices.list` (prebuilt, with and without descriptor, paginated), `voices.get` 200 and 404, a `models.list` page containing `gemini-transcribe-1`, `gemini-transcribe-live-1`, `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, and the custom-voice refusal on a low tier (status and body shape). Synthetic IDs only. Update research.md D3 and D4, replacing each [INFERENCE] with what was found, and confirm `base64` is already a dependency of both crates. If a shape differs from the contract, amend spec/contract in this task before any later one starts (spec FR-V3, FR-V4, FR-D2, FR-R1, D3)

## Phase 1: Slice S, sidecar (`src-tauri/refract-voice/` only)

### Tests first
- [ ] T301 [P] [US2] `src-tauri/refract-voice/src/protocol.test.rs` additions: `PlayAudio` and `Start{capture}` round-trip, `capture` defaults to `transcribe` when absent, `AudioChunk`/`AudioEnd` encode, a `PlayAudio` line at the 24 KiB PCM cap fits `MAX_LINE_BYTES`, `PROTOCOL_VERSION` is 3 and an old `Start` without `capture` still parses (FR-D1, FR-R3)
- [ ] T302 [P] [US2] `src-tauri/refract-voice/src/play_audio.test.rs`: chunks assemble into one sentence on `last`; out-of-order or missing `seq` is rejected with `Internal` and nothing plays; a sentence over 60 s is refused; the assembled sentence enters the speak queue behind the current one and reports `SpeakStarted`/`SpeakDone{Finished}` with its `reply_id` and `index`; `SpeakStop` mid-sentence clears the partial assembly and the queue and reports `Stopped`; refused over `MAX_QUEUED` (FR-R2, FR-R3, FR-R4)
- [ ] T303 [P] [US1] `src-tauri/refract-voice/src/capture_audio.test.rs`: in `audio` mode `Start` emits `AudioChunk`s of at most 24 KiB with increasing `seq` from a fake capture, `Stop` ends with one `AudioEnd` whose `seconds` matches the samples, no recogniser is invoked, `Cancel` emits nothing further, a silent clip still ends with `AudioEnd` (the host decides silence); in `transcribe` mode behaviour is the existing tests unchanged (FR-D1, FR-D3, FR-D4)

### Implementation
- [ ] T304 [US1] `src-tauri/refract-voice/src/protocol.rs`: add `CaptureMode`, `Start.capture`, `Command::PlayAudio`, `Event::AudioChunk`, `Event::AudioEnd`; `PROTOCOL_VERSION` 3, `MIN_PROTOCOL_VERSION` stays 1; keep the file under 600 lines, else split the new types into `protocol_audio.rs` (T301)
- [ ] T305 [US2] `src-tauri/refract-voice/src/play_audio.rs` (new) and the one hook in `speak.rs` that accepts a pre-synthesised sentence in the existing queue (a `Pcm` source beside the text source); reuses `playback.rs` `Output` and `clear` (T302)
- [ ] T306 [US1] `src-tauri/refract-voice/src/capture_audio.rs` (new) and the one hook in `session.rs` that selects it by `Start.capture`; reuses `capture.rs` and `resample_out.rs` to 16 kHz mono (T303)
- [ ] T307 Sidecar `Ready` event already carries the version; assert in a test that the host-visible version is 3 (`session.test.rs`), so the host can gate on it (FR-S1)
- [ ] T308 Run-nothing check list for the Manager: sidecar crate tests `play_audio`, `capture_audio`, `protocol`, `speak`, `session`; `check:file-size`; cargo happens only in the gate

## Phase 2: Slice R, host Rust (`src-tauri/src/` only)

### Tests first (all with fake transports; no network)
- [ ] T310 [P] [US3] `voice/gemini/voice_id.test.rs`: accepts a synthetic `voice_test000000001`; rejects empty, `voice_`, over 64 chars, spaces, uppercase prefix, `voicekey_...` (Stateless variant), URLs, path traversal (`voice_../x`), unicode, NUL; no network involved (US3 malformed IDs, FR-V2)
- [ ] T311 [P] [US1] `voice/gemini/audio.test.rs`: WAV encode of PCM16 round-trips; decode of a fixture WAV and of L16 with `rate=24000` in the MIME; rejects other MIME types, truncated data, zero channels, over 60 s, over a byte cap (FR-D2, FR-R3)
- [ ] T312 [P] [US3] `voice/gemini/voices.test.rs`: fake `VoicesTransport`: `list_prebuilt` returns API order with descriptor present or null, follows pages to the cap; `get` returns found/unknown for 200/404; auth, offline and 429 map to the #2931 typed errors; the key never appears in any error string (FR-V1, FR-V3)
- [ ] T313 [P] [US2] `voice/gemini/speech.test.rs`: fake `SpeechTransport`: request carries the model, the sentence, the voice in the speech-config field and never in the prompt, response decodes to a clip with usage; unsupported audio and oversized audio map to `gemini_error`; the refused-custom-voice fixture maps to `CustomVoiceUnavailable` only when a custom voice was requested (FR-R1, FR-V4)
- [ ] T314 [P] [US1] `voice/gemini/transcribe.test.rs`: fake transport: request is the fixed instruction plus WAV audio and the selected model; the answer is trimmed; an empty answer yields the empty transcript; errors map as in #2931 (FR-D2, FR-D6)
- [ ] T315 [P] [US5] `voice/gemini/usage.test.rs`: `UsageRecord` built from a response's `usageMetadata` with missing fields as `None`; seconds come from the clip, never a guess (FR-U1)
- [ ] T316 [P] [US2] `voice/gemini/replies.test.rs`: fake `SpeechTransport` with gated completion and fake sidecar sink: (a) sentences completing out of order are sent to the sidecar in index order; (b) never more than two requests in flight; (c) `stop` aborts in-flight requests, sends `speakStop`, and a response arriving after stop is never sent; (d) barge-in (new reply id) behaves like stop for the old one and plays the new one; (e) a failed sentence drops the rest, sends `speakDone` error, emits one `voice-gemini-error` with reply id and text; (f) with provider Local the transport records zero calls; (g) one usage record per successful sentence, none for the failed one; (h) a sidecar below protocol 3 yields `gemini_sidecar_outdated` and no request (FR-R1 to FR-R5, FR-U1, FR-U2, US2 AC2)
- [ ] T317 [P] [US1] `voice/gemini/dictation.test.rs`: fake transcribe transport and fake sidecar events: (a) chunks then `AudioEnd` produce one upload and one terminal `transcript` event with the trimmed text; (b) cancel sends nothing and drops the buffer; (c) provider Local (saved or `localOnce`) sends zero bytes and uses the local capture mode; (d) the 300 s cap stops and uploads (FR-D5); (e) silent or empty clip sends nothing and ends on the existing silent/nothing-heard path; (f) each of the four error classes emits one `voice-gemini-error{mode: dictation}` and drops the buffer; (g) one usage record per upload with the clip's seconds; (h) the buffer is gone after every outcome (FR-D1 to FR-D6, FR-U1)
- [ ] T318 [P] [US3] `store/voice_gemini_voices.test.rs`: defaults are `[]` and absent; round-trips through `settings.json`; validation rules (20 max, name trim and length, case-insensitive uniqueness, duplicate id, control characters); removing the selected voice clears the selection in one write; unknown keys outside this module are still preserved; a scan test asserts the default settings JSON and every file under `voice/gemini/fixtures/` contain no example ID, building the needle from two string halves so the test file does not contain it either (FR-V2, FR-V4, FR-V6, FR-S2, issue AC 4)
- [ ] T319 [P] [US3] `ipc/voice_gemini_voices.test.rs`: `addCustomVoice` order: malformed id rejected with no transport call, `voicekey_` rejected with its message, no key gives `gemini_missing_key` with no transport call, unknown id (404) rejected and nothing stored, valid id stored once, auth/offline/429 return the typed error and store nothing; `removeCustomVoice` idempotent; `listVoices` without a key is `gemini_missing_key`; `audition` without a key is `gemini_missing_key` and leaves the saved provider unchanged; the selected voice setter accepts a prebuilt name or a saved custom id and rejects others (FR-V1 to FR-V5, FR-E5)
- [ ] T320 [P] [US4] `voice/gemini/errors.test.rs` additions: `CustomVoiceUnavailable` and `SidecarOutdated` codes and texts are exactly the contract's; no message contains a key, URL or body; `models.test.rs` additions: with a fixture page, Dictation defaults to `gemini-transcribe-1` and Replies to `gemini-3.8-flash-tts` when listed, else the first model, and `gemini-transcribe-live-1` is not offered for Dictation (FR-E1, spec decision on flagships)
- [ ] T321 [P] [US4] `ipc/voice_events.test.rs` (or the closest existing voice IPC test file): `voice.startRecording` and `voice.speak` with saved Gemini and no key return `gemini_missing_key`; with `localOnce` they resolve Local, leave the saved provider unchanged, and call no Gemini client; the `voice-gemini-error` payload shape matches the contract and holds no key (FR-E1, FR-E3, FR-E5, US4)

### Implementation
- [ ] T322 [P] [US3] `voice/gemini/voice_id.rs` (T310)
- [ ] T323 [P] [US1] `voice/gemini/audio.rs` (T311)
- [ ] T324 [US5] `voice/gemini/usage.rs`: `UsageRecord`, `trait UsageSink`, and a `record_from_response` helper (T315). **Production wiring to the #2933 recorder is T329, gated on #2933.**
- [ ] T325 [US3] `voice/gemini/voices.rs` plus `voices_http.rs` (production `reqwest` transport sharing #2931's client rules: header-only key, no redirects, bounded body) (T312)
- [ ] T326 [US2] `voice/gemini/speech.rs` plus `speech_http.rs`; `errors.rs`/`mod.rs` gain `CustomVoiceUnavailable` and `SidecarOutdated` (T313, T320)
- [ ] T327 [US1] `voice/gemini/transcribe.rs` plus `transcribe_http.rs`, batch `generateContent` upload on stop only (FR-D7) (T314); `models.rs` `FLAGSHIPS` gains the Dictation and Replies entries (T320)
- [ ] T328 [US2] `voice/gemini/replies.rs` and [US1] `voice/gemini/dictation.rs` (T316, T317); then the smallest hooks in `voice/speak.rs`, `voice/service.rs`, `voice/manager.rs` that route by `resolve_provider` (read each file first; hooks only, no behaviour change on the Local branch) and `ipc/voice.rs` (`localOnce` on `startRecording` and `speak`, one-line additions) (T321)
- [ ] T329 [US5] **Blocked on #2933.** Adapter from `UsageSink` to #2933's recorder on `origin/main` plus its own test (a real recorder in-memory, one record per call across a Dictation and a Replies call). If the recorder is not on main when this task is reached, report the blocker to the Manager; do not ship a no-op sink and do not claim issue AC 8 (FR-U2)
- [ ] T330 [US3] `store/voice_gemini_voices.rs` and `ipc/voice_gemini_voices.rs` plus the one-line registrations in `store/voice.rs`, `store/settings.rs`, `ipc/mod.rs`; commands and events per the contract (T318, T319)

## Phase 3: Slice U, renderer (files under `src/renderer/` and `src/shared/` only)

### Tests first (against a mocked `window.refract` bridge)
- [ ] T340 [P] [US3] `features/settings/GeminiVoicePicker.test.tsx`: with provider Gemini lists the prebuilt voices (name plus descriptor when present) and the custom voices in one labelled group, selection calls `settingsSetVoiceRepliesGeminiVoice`; with provider Local it offers only the default voice and the existing clip and never calls a Gemini command; keyboard route (arrow keys, Enter), no mouse needed (FR-V1, FR-L1, issue AC 3 and 5)
- [ ] T341 [P] [US3] `features/settings/CustomVoiceForm.test.tsx`: labelled ID and name fields; a malformed ID shows the inline text tied by `aria-describedby` and makes no bridge call; `voicekey_` shows its own text; unknown ID (rejected by the bridge) shows "Gemini does not know that voice ID."; valid ID adds and clears the form; remove button per entry with an accessible name containing the voice name; no key disables the Add button with the reason text (FR-V2, FR-V3, issue AC 3)
- [ ] T342 [P] [US3] `features/settings/VoiceTierNote.test.tsx`: renders the tier and consent text, the two links (voice replication guide, Live capabilities guide) with the external-link treatment the app already uses, and the sentence that a custom voice must be verified against Live as well as TTS (FR-N1, issue AC 6)
- [ ] T343 [P] [US3] `features/settings/AuditionButton.test.tsx`: calls `voiceGeminiAudition` with the chosen voice; announces "Playing sample" then "Sample finished" or the stop in a polite live region; a Gemini error shows the inline error; stop is available while playing (FR-V5)
- [ ] T344 [P] [US4] `features/voice/geminiVoiceError.test.ts`: each of the four classes plus `gemini_error`, `gemini_custom_voice_unavailable` and `gemini_sidecar_outdated` maps to the contract text; a `replies` error keeps reply id and text; a `dictation` error holds none; "Use local this time" for replies calls `voiceSpeak` with `localOnce: true` and the text once and leaves the provider setting untouched; for dictation it sets a one-shot flag consumed by the next `voiceStartRecording({ localOnce: true })` and cleared after it; Dismiss clears with no call (FR-E1 to FR-E5, issue AC 7)
- [ ] T345 [P] [US1] `features/voice/ComposerVoice` test additions (extend the existing file beside it): the inline error renders in the composer voice area, is text plus icon (not colour only), is announced politely, and both "Use local this time" and "Dismiss" are present and keyboard reachable (FR-E2); the transcript insert and send-on-release behaviour is unchanged when provider is Gemini (`deliverTranscript.test.ts` unchanged and green) (US1 AC1, FR-E1)

### Implementation
- [ ] T346 [P] [US3] `src/shared/model.ts` additive types `GeminiVoice`, `CustomVoice`, `GeminiVoiceErrorEvent`, the two new error codes; `voiceGeminiVoices`/`voiceGeminiCustomVoices` fields on the renderer `Settings` mirror; the bridge wiring in `src/shared/` for the commands and the event in the contract (T340-T344)
- [ ] T347 [US3] `features/settings/useGeminiVoices.ts` (loads and caches `voiceGeminiListVoices` per key state, clears on key change)
- [ ] T348 [US3] `GeminiVoicePicker.tsx` built from the shared select/list components in `src/renderer/components/` (extend with a prop if a use case needs more; no one-off control) (T340)
- [ ] T349 [US3] `CustomVoiceForm.tsx` and `VoiceTierNote.tsx` from shared field and link components (T341, T342)
- [ ] T350 [US3] `AuditionButton.tsx` (T343)
- [ ] T351 [US4] `features/voice/geminiVoiceError.ts` and the inline error component, reusing the #2931 inline error if present in `VoiceSection.tsx` (T344)
- [ ] T352 [US1] Wire the inline error into `ComposerVoice.tsx` and `useSpokenReplies` call sites, and `localOnce` through `voiceStartRecording`/`voiceSpeak` (T345)
- [ ] T353 [US3] Mount the picker, form, note and audition in `SpokenRepliesGroup.tsx` per the UI layout ruling the Manager merges into spec.md "UI layout"; until that ruling lands this task builds to `docs/design/layout-rules.md` R1-R10 only. `VoiceSection.tsx`/`PersonalAgentSection.tsx` get a one-line mount at most
- [ ] T354 [P] Accessibility pass checked by test: names, `aria-describedby`, polite live regions, focus returns to the Add field after a failed add and to the voice list after a remove, no colour-only state (spec Accessibility)
- [ ] T355 [P] Narrow-pane layout self-check against `docs/design/layout-rules.md` R1-R10 for the picker, form, note and error (checked list in the PR)
- [ ] T356 `check:ui-text` and `check:parity` pass for the new strings (names and texts come from the contract)
- [ ] T357 [P] Confirm no renderer file or `tauri.conf.json` change names a Gemini host or holds a key (grep-style test in the renderer suite beside the existing CSP check, if one exists; else assert in `ipc` tests)

## Phase 4: Join and release

- [ ] T360 Full local gate: `pnpm ci:local` plain, then with Rust inputs (the Manager runs it once; no cargo in earlier phases)
- [ ] T361 Amend ADR 0028 with the audio path (decode in app, `PlayAudio`, no audio retained), the Dictation capture mode, and custom voices as local settings
- [ ] T362 Update `docs/PLAN.md` row status for #2932 and regenerate `docs/plan.html` in the same change as the implementation PR
- [ ] T363 Live check on a scratch build (never the real data dir or Stuart's key), with a dummy or Stuart-supplied paid key as directed: Dictation batch transcript lands in the composer and send-on-release works; a reply speaks per sentence with a prebuilt voice and stop/barge-in leave silence; the example custom voice from the issue (entered by hand, never committed) speaks a reply on a paid key; an invalid key shows the inline error and "Use local this time" runs one local request; settings.json holds no key

## Dependencies and order

- T300 first; T322-T330 and T340-T353 that rely on a fixture wait on it.
- S before R's integration hooks (T328) need `protocol` types; R's pure modules (T322-T327, T330) and U start at once against the contract.
- T329 waits for #2933 on main; everything else ships without it, but AC 8 is not met until it lands.
- T353 waits on the Manager's UI layout ruling for final placement.
- Join (T360-T363) after all slices.

## Acceptance-to-test map

| Issue acceptance criterion | FRs | Tasks (tests then code) |
| --- | --- | --- |
| 1 Dictation on Gemini: send, insert, send-on-release, cancel, no audio when Local | FR-D1 to FR-D7, FR-E4 | T303, T317, T321, T345 / T306, T327, T328, T352 |
| 2 Replies on Gemini: per sentence, ordering, stop, barge-in leave no queued audio | FR-R1 to FR-R5 | T302, T313, T316 / T305, T326, T328 |
| 3 Picker lists prebuilt, add/remove custom by ID and name, validates; valid, unknown, malformed tests | FR-V1 to FR-V5 | T310, T312, T318, T319, T340, T341 / T322, T325, T330, T348, T349 |
| 4 Example voice speaks (manual); ID in no shipped file (scan test) | FR-V6, FR-S2 | T318 (scan), T363 (manual) |
| 5 Local picker unchanged | FR-L1 | T340 / T348 |
| 6 Tier and consent note with links, Live verification sentence | FR-N1 | T342 / T349 |
| 7 Four error classes, inline error, "Use local this time", saved provider unchanged | FR-E1 to FR-E5 (E2 Dismiss and button: T345; E3 replies local-once: T344) | T320, T321, T344, T345 / T351, T352 |
| 8 One usage record per cloud call (fake recorder) | FR-U1, FR-U2 | T315, T316, T317 / T324, T329 (real recorder, blocked on #2933) |
| 9 `pnpm ci:local`, 600-line cap, why-only comments | FR-Q1 | T308, T356, T360 |

# Feature Specification: Personal Agent voice: Gemini Dictation and Spoken replies with voice pickers (#2932)

**Feature Branch**: `spec/2932-gemini-dictation-replies`
**Created**: 2026-12-16
**Status**: Draft (clarified; see [Clarifications](#clarifications))
**Input**: Issue #2932 (grilled 2026-12-15 by Stuart; body plus two comments, the second a `Decided (Skippy, delegated by Stuart 2026-12-15)` note), epic #2505, [ADR 0028](../../docs/adr/0028-gemini-is-a-cloud-voice-provider-with-the-key-held-in-rust.md). Builds on [spec 155](../155-gemini-voice-provider-2931/spec.md) (merged as PR #2947, commit 12c1d1012: key store, `voice.gemini.*` IPC, provider and model settings, resolver, `models.list` client). Extends [spec 148](../148-voice-push-to-talk-2500/spec.md) and [spec 149](../149-voice-spoken-replies-2502/spec.md) without changing their local behaviour. Siblings in parallel: #2504 (Live, spec 150), #2933 (Usage recorder).
Tags: **[VERIFIED]** read in this worktree (`origin/main` 32b790073); **[INFERENCE]** reasoned, not run (resolved by a recorded fixture in T300 before its code lands); **[DECIDED]** a delegated decision recorded in Clarifications.

## Summary

Dictation (push-to-talk speech to text in the composer) and Spoken replies (the Personal Agent speaking) can each run on Gemini or locally, chosen independently. With Gemini, Dictation sends the clip the Rust capture recorded to the selected transcription model and delivers the transcript through the existing delivery rules. Spoken replies synthesise each sentence with the selected TTS model and voice, then play it through the existing sidecar playback and stop path. Spoken replies get a voice picker per provider: Gemini lists the prebuilt voices and the user's custom voices (a pasted `voice_...` ID plus a display name, checked against the voices API when a key is set); Local keeps the default voice and the reply clip. Failures show an inline error with "Use local this time"; there is never a silent fallback. Each cloud call reports to the Usage recorder from #2933.

## Verified current state

- **[VERIFIED]** #2931 is merged: `src-tauri/src/voice/gemini/{client,errors,key_store,models,resolve}.rs`, `store/voice_gemini.rs` (`voiceDictationProvider`, `voiceRepliesProvider`, `voiceDictationModel`, `voiceRepliesModel`, persona), `ipc/voice_gemini.rs`, `ipc/settings_voice_gemini.rs`. `resolve_provider(saved, key_set, local_once)` returns Local for `local_once`, else the saved provider, else `gemini_missing_key` when Gemini is saved with no key. `models_for_mode` already filters Dictation to `generateContent` models whose id has none of `tts`, `embedding`, `image`, `live`, `imagen`, `veo`, and Replies to ids containing `tts` that support `generateContent`; `FLAGSHIPS` only names a Live flagship, so Dictation and Replies default to the first listed model.
- **[VERIFIED]** The sidecar protocol (`src-tauri/refract-voice/src/protocol.rs`) has `Start/Stop/Cancel` (capture and local recognition), `Speak/SpeakStop` (local TTS), events `Transcript`, `SpeakStarted`, `SpeakDone{Finished|Stopped|Error}`; one JSON line is capped at `MAX_LINE_BYTES` (64 KiB); `PROTOCOL_VERSION` is 2, `MIN_PROTOCOL_VERSION` 1. The speech queue (`speak.rs`) refuses over `MAX_QUEUED` (32) sentences and plays through `playback.rs` (`Output` trait, `CpalOutput`, a one-second ring).
- **[VERIFIED]** No usage recorder exists on `origin/main`: a search of `src-tauri/src`, `src/shared` and `src/renderer` for a usage recorder finds nothing. #2933 has not merged.
- **[VERIFIED]** The renderer delivers a finished transcript through `src/renderer/features/voice/deliverTranscript.ts` (`startTranscriptDelivery`, `deliverTranscript`); the Voice settings are `src/renderer/features/settings/VoiceSection.tsx`.

## User stories and acceptance (each issue criterion maps to an FR, a task and a test)

### US1: Dictation on Gemini (issue AC 1)

With Dictation set to Gemini, a recording is transcribed by the selected Gemini model and the text arrives as it does today.

1. Given Dictation is Gemini and a key is set, when the user records and stops, then Rust sends the clip to the selected transcription model and the transcript is inserted (or sent, with send-on-release) by the unchanged delivery rules. [FR-D1, FR-D2, FR-D6]
2. Given a recording in progress, when the user cancels, then nothing is sent and the audio is dropped. [FR-D3]
3. Given Dictation is Local (saved, or "Use local this time"), then zero audio reaches the Gemini client. [FR-D4]

### US2: Spoken replies on Gemini (issue AC 2)

1. Given Replies is Gemini, when the Personal Agent replies, then each sentence is synthesised with the selected model and voice and plays in order through the existing playback and stop path. [FR-R1, FR-R2, FR-R3]
2. Given a reply is speaking or synthesising, when the user stops it or barges in, then in-flight requests are cancelled and no queued audio remains. [FR-R4]

### US3: Voice picker with custom voices (issue ACs 3, 4, 5, 6)

1. The Gemini picker lists the prebuilt voices from the API and the saved custom voices; the user adds a custom voice by pasting an ID and a name, and removes it. A valid ID is verified with `voices.get` when a key is set; an unknown ID is rejected; a malformed ID is rejected locally without a network call. [FR-V1 to FR-V5]
2. The example voice from the issue, added as a custom voice with a paid key, speaks a reply (manual). Its ID appears in no shipped default, fixture or source file; a test scans for it. [FR-V6, FR-S2]
3. The Local picker offers only the default voice and the existing reply clip and behaves as before. [FR-L1]
4. A tier and consent note with links sits beside the custom voice field and says a custom voice must be verified against Live as well as TTS. [FR-N1]

### US4: Failures never fall back silently (issue AC 7)

Missing key, invalid key, offline, and quota or rate limit each show an inline error with "Use local this time" for Dictation and for Spoken replies. The action runs one local request and leaves the saved provider unchanged. [FR-E1 to FR-E5]

### US5: Usage reporting (issue AC 8)

Every successful cloud call reports its model, audio seconds and usage metadata to the Usage recorder; exactly one record per call. [FR-U1, FR-U2]

### US6: Quality (issue AC 9)

`pnpm ci:local` passes, files stay under 600 lines, comments are why-only. [FR-Q1]

## Functional requirements

### Dictation
- **FR-D1** The Rust capture records the microphone as today. When the resolved provider is Gemini the sidecar runs in an audio-capture mode that returns PCM chunks to the host instead of recognising locally; the host buffers them for the one recording.
- **FR-D2** On stop the host encodes the clip as 16 kHz mono PCM16 WAV and sends it from Rust, through the #2931 client and key, to the model in `voiceDictationModel` (else the default from `listModels`). The reply text is trimmed and emitted as the same terminal `transcript` voice event the local path emits, so `deliverTranscript` is unchanged.
- **FR-D3** Cancel, a capture error and a silent clip send nothing and drop the buffer. A clip is never retained after its request ends, whatever the outcome.
- **FR-D4** When the resolved provider is Local no audio is sent to any Gemini client and the sidecar runs its local recognition exactly as today.
- **FR-D5** A recording stops itself at 300 seconds and is transcribed; the host never buffers more than that.
- **FR-D6** The transcription request is a fixed instruction ("transcribe the speech verbatim, return only the text") plus the audio; the response is plain data inserted as text, never interpreted. An empty transcript follows the existing "nothing heard" path.
- **FR-D7** Dictation uses batch transcription (upload on stop) with the `generateContent` models #2931's filter offers. Streaming transcription models are out of this slice (see Parked).

### Spoken replies
- **FR-R1** For each sentence, with provider Gemini, the host requests synthesis from `voiceRepliesModel` (else the listed default) with the voice from `voiceRepliesGeminiVoice` (else the first prebuilt voice the API lists), selecting the voice through the speech config, never the prompt. At most two requests are in flight per reply.
- **FR-R2** Sentences play in index order even when synthesis completes out of order; each reports `speakStarted` and `speakDone` with the same reply id and sentence index semantics as local.
- **FR-R3** The host decodes the returned WAV (or L16 PCM, by its MIME type) in the app process and feeds it to the sidecar's playback queue in chunks under the line cap, so `speakDone`, stop and barge-in keep one path.
- **FR-R4** Stopping or barging in cancels in-flight requests, drops synthesised-but-unsent audio, and sends `speakStop`; a response that arrives afterwards is dropped by reply generation. No audio remains queued.
- **FR-R5** A failed sentence ends the reply: remaining sentences are dropped, the reply gets `speakDone` with `error`, and a typed `voice-gemini-error` event carries the code, the reply id and the sentence text so the renderer can retry it locally.

### Voices
- **FR-V1** `voice.gemini.listVoices` returns the prebuilt voices (`voices.list`, type prebuilt) with a short descriptor where the API gives one, in API order. With no key it returns `gemini_missing_key`.
- **FR-V2** A custom voice is `{ id, displayName }` in the local setting `voiceGeminiCustomVoices` (max 20). `id` matches `^voice_[A-Za-z0-9]{1,64}$`; `voicekey_` IDs and anything else are rejected locally with a message (a `voicekey_` token expires in 7 days and is credential-like, so it is not stored). `displayName` is trimmed, 1 to 60 characters, no control characters, and unique case-insensitively. A duplicate ID is rejected.
- **FR-V3** Adding with a key set verifies the ID with `voices.get`: found adds it; not found is rejected as unknown; an auth, offline or rate-limit failure returns that typed error and adds nothing. With no key the add is refused with `gemini_missing_key` (nothing unverified is stored).
- **FR-V4** The chosen Replies voice is `voiceRepliesGeminiVoice` (a prebuilt or saved custom ID, absent = default). Removing the selected custom voice resets the choice to the default. A custom voice rejected by TTS at synthesis time (tier or permission) returns `gemini_custom_voice_unavailable`, naming the tier requirement, never a silent fallback.
- **FR-V5** An audition button speaks one fixed sample sentence with the chosen voice through the Replies path (model, errors and stop behave as in a reply). It announces start and stop in a polite live region.
- **FR-V6** The example voice ID from the issue appears in no shipped default, fixture, test data or source file. A test scans the settings defaults and the fixtures directory for it; tests use a synthetic `voice_...` ID.
- **FR-L1** The Local voice picker offers the default voice and the existing reply clip only (`voice.pickReplyClip`), and behaves as before.
- **FR-N1** A note beside the custom voice field states: replicated voices need a paid Gemini API tier (Tier 1 or higher for the TTS models, Tier 3 for Live) and a recorded consent statement; a custom voice must also be verified against Live as well as TTS (#2504). It links the voice replication guide and the Live capabilities guide.

### Errors
- **FR-E1** The four error classes (`gemini_missing_key`, `gemini_invalid_key`, `gemini_offline`, `gemini_rate_limited`) map to the #2931 plain-English texts and show inline, next to the control that failed (composer voice area for Dictation; the reply line or Spoken replies row for replies), never as a toast. `gemini_error` and `gemini_custom_voice_unavailable` show the same way.
- **FR-E2** Each inline error offers "Use local this time" and "Dismiss".
- **FR-E3** For Spoken replies, "Use local this time" speaks that reply's text once through the local path.
- **FR-E4** For Dictation, "Use local this time" arms the next push-to-talk press to run locally, once. The failed clip is already discarded (FR-D3).
- **FR-E5** Neither action changes a saved provider, model or voice.

### Usage and security
- **FR-U1** After each successful `generateContent` call (transcription or synthesis) the host calls the narrow `UsageSink::record` with the mode, model id, audio seconds (clip length for Dictation, synthesised length for Replies) and the response's usage metadata (prompt, output and total tokens, each optional). `models.list`, `voices.list` and `voices.get` do not record. Failed calls record nothing.
- **FR-U2** Exactly one record per call. The sink interface is defined here until #2933's recorder is on main; once it is, `UsageSink` becomes a thin adapter onto it (plan.md "Dependency on #2933").
- **FR-S1** The #2931 invariants hold: the key never reaches the renderer, logs, events or `settings.json`; the CSP is unchanged; no audio, transcript or key is logged. Cloud audio and text leave the device only for a mode whose resolved provider is Gemini.
- **FR-S2** Custom voice IDs are user data stored in `settings.json`, not secrets; no ID is a shipped default (FR-V6).
- **FR-Q1** New files stay under 600 lines, no types/constants dumping grounds, why-only comments, co-located tests for every FR.

## UI layout

*Placeholder.* The ui-architect-v3 layout ruling for the Spoken replies voice picker, the custom voice form, the tier note and the inline error will be merged into this section by the Manager. Until then the renderer tasks (Slice U, plan.md) build to `docs/design/layout-rules.md` R1 to R10 and the shared components, and the layout details are not fixed here.

## Accessibility

Provider, model and voice pickers are labelled native-pattern controls with keyboard routes. The custom voice form has visible labels and inline validation text tied to fields by `aria-describedby`. The audition button is labelled and announces start and stop politely. Recording and speaking states stay visual and announced, never sound alone. Inline errors are text, not colour only, and reachable by keyboard.

## Out of scope

Live (#2504), the Usage page (#2933), in-app voice replication upload, streaming transcription models, retaining or replaying a recorded clip, and any change to local behaviour.

## Clarifications

### Session 2026-12-16 (grilled decisions carried from the issue, dated 2026-12-15)

- Issue body decisions 1 to 7: Dictation and Spoken replies choose Gemini or Local independently of each other and of Live; each lists the API's models for its mode and defaults to the current flagship, picking up newer ones without code (the current TTS models are `gemini-3.8-flash-tts` and `gemini-3.8-flash-lite-tts`, the current transcription models `gemini-transcribe-1` and `gemini-transcribe-live-1`, to be verified against the API list before wiring defaults); each mode has a voice picker for its provider (Gemini: prebuilt plus pasted custom voices; Local: default voice and the existing clip; no replication upload); the example custom voice is an acceptance-test example only and never ships; the settings note the tier and consent requirements with links and say a custom voice must be verified against Live as well as TTS [INFERENCE until tested]; failures show an inline error with "Use local this time", no silent fallback; milestone v1, p0, depends on #2931.
- Comment 1 (custom-voice finding, 2026-12-15): a custom voice is chosen in the speech config (`speechConfig.voiceConfig.voice` on Live and on TTS `generateContent`), never in the prompt; custom voices on `gemini-4-live` need a Tier 3 project; putting the ID in the system instruction does not select the voice [INFERENCE].
- Comment 2 (2026-12-15, Skippy delegated by Stuart): Live custom voice needs a Paid Tier 3 project; Gemini 3.8 Flash TTS and Flash-Lite TTS need Tier 1 or above; stateful `voice_...` IDs are capped at 200 per project and expire 1 year after last use, stateless `voicekey_...` keys expire 7 days after creation; custom voice on Live stays gated behind the pending spike, a lower-tier failure shows a typed inline error naming the tier, #2931 stays out of custom voices.

### Decisions (delegated by Stuart 2026-12-16)

- Q: Where is Gemini TTS audio played? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): the app decodes the WAV and feeds the sidecar's existing playback queue because `speakDone`, stop and barge-in then keep one path and no second audio device is opened.
- Q: How does Dictation capture for Gemini? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): reuse the Rust capture in the sidecar, add an audio-return mode, and upload the clip on stop because the capture, mic selection, level meter and error codes stay identical and `deliverTranscript` is untouched.
- Q: Do models come from a fixed list? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): no; `models.list` filtered by capability (spec 155) with a flagship preference checked against the list, because a new model then appears without a release. The Dictation and Replies flagship preferences are added to `FLAGSHIPS` (`gemini-transcribe-1`, `gemini-3.8-flash-tts`), used only when the list contains them.
- Q: Where do custom voices live? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): a new local setting of `{ id, displayName }` entries, because they are user data not secrets; verified with `voices.get` when a key is set because a typo then fails at add time, not at the first spoken reply.
- Q: Should an unverified custom voice be storable with no key? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): no, because a stored ID that was never checked would fail later with a confusing synthesis error, and Gemini needs a key to be chosen anyway.
- Q: Does Dictation get a voice picker? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): no; the voice picker belongs to Spoken replies, because transcription has no voice. Dictation's provider and model pickers come from #2931. This reads grilled decision 3 ("each mode has a voice picker") as "each mode that speaks"; flagged for Stuart's review.
- Q: What does "Use local this time" do for Dictation? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): arms the next push-to-talk press to run locally once, because replaying the stored clip locally would need a clip retained and a new local-transcribe-from-file command, and keeping spoken audio after a failed upload is a privacy cost the issue never asked for.
- Q: Which transcription transport? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): batch on stop through `generateContent`, because #2931's filter already offers exactly those models and the streaming model needs the Live WebSocket client (#2504). `gemini-transcribe-live-1` stays filtered out of the Dictation picker (its id contains `live`) until a later slice.
- Q: Does a failed call record usage? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): no, because nothing was billed and the record's seconds and tokens come from the response.
- Q: How are custom-voice tier failures shown? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): a new typed code `gemini_custom_voice_unavailable` with text naming Tier 1 or higher, matching the Live rule in comment 2, because a generic "Gemini returned an error" would hide the cause. The status and body that mean it come from a recorded fixture (T300) [INFERENCE until then].
- Q: Are `voicekey_` stateless keys accepted? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): no, because they expire in 7 days and are credential-like; the form says to use a stateful `voice_` ID.

Parked (not decided; hard to reverse or external, with Stuart): streaming transcription (`gemini-transcribe-live-1`) after #2504's WebSocket client lands; whether Dictation should later retain a failed clip for a local retry; the Tier 3 custom-voice spike on Live; any Google account, billing or consent-recording step.

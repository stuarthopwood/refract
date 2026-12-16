# Feature Specification: Personal Agent voice: Gemini Dictation and Spoken replies with voice pickers (#2932)

**Feature Branch**: `spec/2932-gemini-dictation-replies`
**Created**: 2026-12-16
**Status**: Draft (clarified; see [Clarifications](#clarifications))
**Input**: Issue #2932 (grilled 2026-12-15 by Stuart; body plus two comments, the second a `Decided (Skippy, delegated by Stuart 2026-12-15)` note), epic #2505, [ADR 0028](../../docs/adr/0028-gemini-is-a-cloud-voice-provider-with-the-key-held-in-rust.md). Builds on [spec 155](../155-gemini-voice-provider-2931/spec.md) (merged as PR #2947, commit 12c1d1012: key store, `voice.gemini.*` IPC, provider and model settings, resolver, `models.list` client). Extends [spec 148](../148-voice-push-to-talk-2500/spec.md) and [spec 149](../149-voice-spoken-replies-2502/spec.md) without changing their local behaviour. Siblings in parallel: #2504 (Live, spec 150), #2933 (Usage recorder).
Tags: **[VERIFIED]** read in this worktree (`origin/main` 32b790073); **[INFERENCE]** reasoned, not run (resolved by a recorded fixture in T300 before its code lands); **[DECIDED]** a delegated decision recorded in Clarifications.

## Summary

Dictation (push-to-talk speech to text in the composer) and Spoken replies (the Personal Agent speaking) can each run on Gemini or locally, chosen independently. With Gemini, Dictation sends the clip the Rust capture recorded to the selected transcription model and delivers the transcript through the existing delivery rules. Spoken replies synthesise each sentence with the selected TTS model and voice, then play it through the existing sidecar playback and stop path. Spoken replies get a voice picker per provider: Gemini lists the prebuilt voices and the user's custom voices (a pasted `voice_...` ID plus a display name, checked against the voices API when a key is set); Local keeps the default voice and the reply clip. Failures show an inline error with "Use local this time"; there is never a silent fallback. Usage recording follows the pairwise #2932/#2933 rule in Clarifications (#2933 owns the recorder API; whichever of the two merges second wires the calls).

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

Every successful cloud call reports its model, audio seconds and usage metadata to the Usage recorder; exactly one record per call. Spec 156 adds no recorder interface of its own: #2933 owns the recorder API and the pairwise rule in Clarifications decides who wires the calls. Issue AC 8 is met only once those calls are wired. [FR-U1, FR-U2]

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
- **FR-U1** Every successful `generateContent` call (transcription or synthesis) returns, on its result, the model id, the audio seconds (clip length for Dictation, synthesised length for Replies) and the response's usage metadata (prompt, output and total tokens, each optional), so the recorder call can be wired without re-parsing. `models.list`, `voices.list` and `voices.get` do not record. Failed calls record nothing.
- **FR-U2** Exactly one record per call, through #2933's `src-tauri/src/usage/voice_recorder.rs`. Spec 156 adds no recorder interface, stub or no-op call. Who wires the Dictation and Spoken-reply calls, and when, follows the Clarifications entry "Usage recorder ownership". #2932 never wires #2504's Live path.
- **FR-S1** The #2931 invariants hold: the key never reaches the renderer, logs, events or `settings.json`; the CSP is unchanged; no audio, transcript or key is logged. Cloud audio and text leave the device only for a mode whose resolved provider is Gemini.
- **FR-S2** Custom voice IDs are user data stored in `settings.json`, not secrets; no ID is a shipped default (FR-V6).
- **FR-Q1** New files stay under 600 lines, no types/constants dumping grounds, why-only comments, co-located tests for every FR.

## UI layout

Condensed from the ui-architect-v3 ruling (13 numbered decisions). Each is **Decided (Skippy, delegated by Stuart 2026-12-16)** unless marked otherwise. Layout rule IDs (R1 to R10) are from `docs/design/layout-rules.md`; the PR body lists the pre-merge layout gate.

1. **Provider and model pickers stay in `GeminiModeRow`.** The Dictation and Spoken replies provider and model pickers stay in the existing `GeminiModeRow` rows (Settings > Voice > "Gemini cloud voice", order Live, Dictation, Spoken replies). Nothing is duplicated into Personal Agent, because spec 155 put the key, the privacy notice and every provider selector together and `GeminiModeRow` already meets R5 (a two-option `ToggleGroup`) and R3. The voice picker is the only new control; its disabled note says where to switch the provider.
2. **No Dictation voice picker** (accepted by the Director). Speech-to-text has no output voice, Local Dictation has none either, and AC5 and the acceptance examples cover Spoken replies only. This reads issue decision 3 ("each mode") narrowly; Stuart may reverse it.
3. **Placement: Settings > Personal Agent > Spoken replies.** The Local clip already lives there. Order: the switch, `VoiceModelPanel`, `ReplyClipPicker` (Local, unchanged), then a new `SettingsGroup` "Gemini voice" (Local before Gemini, matching the `Local | Gemini` toggle). Both voice groups always render. The Gemini voice group is disabled with an `InlineStatus` info note "Available when Spoken replies uses Gemini. Change it under Settings > Voice.", tied to the controls by `aria-describedby`; hiding a control cannot say why it is missing (the spec 155 thinking-level ruling). Satisfies R3, R8; existing rows keep their two-line shape (R1).
4. **Voice picker is `OptionSelect` (Radix `Select`) extended with `groups?: { label: string; options: string[] }[]` and `optionDescription?(option)`.** Groups render `SelectGroup` plus `SelectLabel`: "Prebuilt voices" (30), then "Custom voices" (omitted when empty). The descriptor is a muted span beside the item text, outside `SelectItemText`, so the trigger shows the name only; if `SelectItem` cannot hold it, add a `description` prop to `SelectItem` rather than hand-styling an item. The "any" item reads "Default voice". `aria-label` is "Spoken replies Gemini voice". Radix supplies arrow keys, Home, End and typeahead, so 30 items need no combobox. A custom voice the API later rejects shows as "<name> (no longer available)", copying the "(no longer listed)" model pattern. Satisfies R5, R6, R9.
5. **Custom voice add form** is a `SettingRow` (`layout="stacked"`) titled "Add a custom voice" with two `ValidatedTextField`s, "Voice ID" (placeholder `voice_…`, never a real ID) and "Display name", plus a ghost `sm` `Button` "Add" styled like `StringListEditor`'s Add (`StringListEditor` has only one field). The tier note id reaches the ID field through a new optional `describedBy` prop on `ValidatedTextField`. Validation uses its existing hint/error `aria-describedby` wiring: malformed ID (not `voice_` plus alphanumerics), duplicate ID or name, and an empty or over-40-character name are checked on Add; an ID `voices.get` rejects shows "Google has no voice with this ID"; a lookup failure shows `geminiErrorText`; a submit failure uses `errorRole="alert"` while per-field edits stay polite; Enter in either field commits, Escape reverts; while `voices.get` runs, Add uses `aria-disabled` plus `InlineStatus tone="loading"`, never `disabled`, so focus is kept; with no key the voice is added as "Not checked" and no cloud call is made. Satisfies R3, R10.
6. **Removal is a per-voice row under the form**, not inside the Select (menu items cannot hold buttons). Line 1: name plus a right-aligned `Button variant="text-destructive"` "Remove" (the `ReplyClipPicker` "Remove clip" pattern) with `aria-label="Remove voice <name>"`. Line 2: the ID in mono plus "Checked" or "Not checked", joined by ` · `. The group label carries a `tabular-nums` count (`0` when empty). No confirm dialog, because the voice can be re-added. Removing the selected voice resets the choice to "Default voice"; focus moves to the next row's Remove button, or to the ID field when none are left; a polite message announces "Removed <name>. Voice reset to default." when the selection reset. Satisfies R1, R3, R6, R10.
7. **Audition** is a ghost `sm` `Button` in the voice row's control slot, immediately after the Select: a `Volume2Icon` plus "Play sample", which becomes "Stop" while playing (the text swap is the only state cue; no `aria-pressed`). It uses `aria-disabled`, not `disabled`, with `aria-describedby` giving the reason when no key is set or the provider is Local. Starting it stops any reply speech. One persistent sr-only `role="status"` region in the row announces "Playing sample of <voice>", "Sample finished" and "Stopped"; it stays mounted and its text changes so each announcement fires, and it is not the error region. A failure shows `InlineStatus tone="error"` with `geminiErrorText` and no "Use local this time", because a sample is not a reply. Focus stays on the button. Satisfies R3, R9.
8. **Tier and consent note** is the `description` of the "Add a custom voice" `SettingRow`, directly above the two fields (adjacent per issue AC6), always visible, never in a tooltip or accordion; `text-xs text-muted-foreground`. It states that replicated voices need a paid Gemini API tier (Tier 1 or higher for Spoken replies, Tier 3 for Live) and a recorded consent statement from the voice's owner, and that the voice must be checked against Live as well as Spoken replies. It carries two underlined `ExternalLink`s, "Voice replication guide" and "Quota tiers". It is wired into both fields through `describedBy` (decision 5).
9. **One error-text source.** Every surface renders `geminiErrorText(error)` from `gemini-voice-text.ts` plus the "Use local this time" action; no surface writes a second copy of the sentences. Pattern: "<what failed>. <what to do or why>." Colour is never the only cue: an icon plus sr-only "Error:" (`InlineStatus`) or the Alert icon. Missing key, invalid key, offline, and rate limit or quota each get one sentence in the existing table.
10. **Dictation error in the composer** reuses `VoiceErrorAlert` / `VoiceMessageAlert` (`ListeningStatus.tsx`; an `Alert` with in-flow `AlertActions`, `role="alert"`). Add the four Gemini codes to the voice message table and a third action kind `'useLocal'` (new `VoiceMessageAlert` prop value), labelled "Use local this time" with `aria-label="Use local this time for Dictation"` (visible text contained in the accessible name, WCAG 2.5.3). It is the only action on a Gemini error, a ghost button never filled (the filled slot is reserved for a single commit action), and calls `useLocalThisTime('dictation')`. The alert announces itself and focus is not stolen; on press, focus returns to the composer through the existing `handoffTo` and the `ListeningStatus` live region announces the local transcribing state.
11. **Spoken replies error** is the same `VoiceMessageAlert` in `SpeakingStatus` (the Session pane line) with the `'useLocal'` action and the code from `speechError`, shown for the newest reply only. Pressing it calls `useLocalThisTime('replies')` and speaks that reply locally once; focus goes to the composer, as `StopSpeakingButton` already does. The saved provider is untouched. The Settings-side error stays in `GeminiModeRow`, shown only while the provider is Gemini.
12. **Local voice picker is unchanged.** `ReplyClipPicker` (Choose clip, Chosen clip, Remove clip, `CLIP_CONSENT`) and the downloaded default voice keep their rows, copy and order. No Local voice Select is added, because the default voice is not a choice (AC5).
13. **Layout and a11y gate.** All new rows use `SettingRow` (stacked under 28rem), `SettingsGroup`, `ValidatedTextField` and `InlineStatus`, with no new one-off primitive. Every control has a visible or `aria-label` name, a keyboard route, a focus ring from the shared primitives, and no focus loss on busy states. The PR body records the pre-merge layout gate (R1, R3, R5, R6, R7, R8, R9, R10).

**Shared-component changes this ruling needs** (T364 to T366 in tasks.md, each with a co-located test): `OptionSelect` gains `groups` and `optionDescription` (decision 4, plus `SelectItem` `description` only if needed); `ValidatedTextField` gains `describedBy` (decision 5); `VoiceMessageAlert` gains the `'useLocal'` action kind (decision 10).

**Where the ruling differs from earlier FR text, for the Manager to reconcile before implementation:** (a) decision 5 adds a voice with no key as "Not checked", while FR-V3 and the "unverified custom voice" Clarification refuse it with `gemini_missing_key`; (b) decision 5 caps the display name at 40 characters and decision 10 makes "Use local this time" the only error action, while FR-V2 allows 60 characters and FR-E2 also lists "Dismiss"; (c) decision 5's unknown-ID text is "Google has no voice with this ID", while T341 says "Gemini does not know that voice ID."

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
- Q: Usage recorder ownership (pairwise #2932/#2933)? -> A: Decided (Director, 2026-12-16): #2933 owns the usage recorder API in `src-tauri/src/usage/voice_recorder.rs`. Spec 156 adds no recorder interface, stub or no-op call. The rule is pairwise between #2932 and #2933 only. If #2933 merges first, #2932 wires its own Gemini Dictation and Spoken-reply `voice_recorder` calls when it merges main, with a fake-recorder test proving one record per call. If #2932 merges first, #2933 wires them. #2932 never wires #2504's Live path.
- Q: Was the pickup authorised without a triage comment? -> A: Decided (Skippy, delegated by Stuart 2026-12-16): no pinion-issue-triage bot comment exists on #2932; pickup is authorised because the issue author stuarthopwood is a repo admin who grilled and approved the issue, and the Director accepted the Specify route into spec 156.

Parked (not decided; hard to reverse or external, with Stuart): streaming transcription (`gemini-transcribe-live-1`) after #2504's WebSocket client lands; whether Dictation should later retain a failed clip for a local retry; the Tier 3 custom-voice spike on Live; any Google account, billing or consent-recording step.

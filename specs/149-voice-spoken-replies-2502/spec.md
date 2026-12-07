# Feature Specification: Voice: spoken replies for the Personal Agent (#2502)

**Feature Branch**: `feat/2502-spoken-replies`
**Created**: 2026-12-05
**Status**: Draft (clarified; see [Clarifications](#clarifications))
**Input**: Issue #2502 (grilled 2026-12-01), epic #2505, [ADR 0022](../../docs/adr/0022-voice-runs-in-a-sidecar.md) (sidecar), [ADR 0023](../../docs/adr/0023-spoken-replies-use-pockettts.md) (PocketTTS through sherpa-onnx), [ADR 0024](../../docs/adr/0024-live-turn-taking-uses-silero-vad-and-software-echo-cancellation.md) (barge-in boundary only). Extends [spec 148](../148-voice-push-to-talk-2500/spec.md) (push-to-talk). Tags: **[VERIFIED]** read in this worktree (`origin/main` at `3c7a64b29`), **[INFERENCE]** not read, **[GAP]** unknown, to be settled by the named task. Skippy-Brain notes relied on: "Refract voice epic 2505 speech in and spoken replies 2026-12-01".

## Summary

When the developer turns on "Spoken replies" in Settings > Personal Agent, the Personal Agent's replies are read aloud, sentence by sentence, as they stream in, in a default British voice downloaded with the model, or in a voice cloned locally from a reference clip the developer picks. Text-to-speech and playback run in the existing `refract-voice` sidecar (ADR 0022, ADR 0023); no text or audio leaves the machine and the WebView plays nothing. Only the Personal Agent speaks; every other **Session** stays silent. The text reply is unchanged and is always the source of truth: speech is an addition that can be stopped, never a requirement.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Hear the Personal Agent's reply (Priority: P1)

A developer with spoken replies on sends a message to the Personal Agent. As the reply streams in, each finished sentence is spoken; the first sentence starts before the reply is complete.

**Why this priority**: It is the feature.

**Independent Test**: With a fake bridge and a scripted transcript, growing one `assistant-text` item emits one `voice.speak` per finished sentence, in order, and the tail is flushed when `streaming` turns false.

**Acceptance Scenarios**:

1. **Given** spoken replies are on and the speech model (with its default voice) is ready, **When** the Personal Agent's reply streams in, **Then** a "Speaking" state with a Stop speaking button shows beside the Personal Agent's composer and a polite live region announces "Speaking" once.
2. **Given** a reply of several sentences, **When** the first sentence ends, **Then** the renderer sends it for speech without waiting for the rest; later sentences queue behind it in order.
3. **Given** the reply contains a code fence, a table, a URL or markdown marks, **Then** code fences and tables are skipped, URLs are dropped, links speak their label, and headings, lists and emphasis speak as plain words (see [`toSpeakable`](#clarifications)).
4. **Given** the reply is longer than 1,500 speakable characters, **Then** speech stops after the sentence that crosses the limit and the status says the rest is on screen.
5. **Given** a Project Session (worktree) or any non-Personal Session receives a reply, **Then** nothing is spoken and no speech request is sent.
6. **Given** the Personal Agent's transcript is replayed (app start, Session switch, `reset` op), **Then** history is never spoken; only replies that start streaming after the toggle is on are spoken.

### User Story 2 - Stop speaking (Priority: P1)

**Acceptance Scenarios**:

1. **Given** speech is playing, **When** the developer presses the Stop speaking button (keyboard or pointer) or runs the palette action "Stop speaking", **Then** sound stops within one playback buffer, queued sentences are dropped, the rest of that reply is not spoken, and "Speech stopped" is announced.
2. **Given** speech is playing, **When** the developer sends a new message, stops the run, the run ends in a turn error, the Session is stopped or archived, or turns the toggle off, **Then** speech stops the same way.
3. **Given** speech is playing, **When** the developer starts push-to-talk (spec 148), **Then** speech stops before the recording starts, so the microphone never hears the speakers.
4. **Given** speech was stopped for a reply, **When** more of that reply streams in, **Then** it stays silent; the next reply speaks normally.

### User Story 3 - Turn spoken replies on for the first time (Priority: P1)

**Acceptance Scenarios**:

1. **Given** the toggle is off (default), **When** the developer opens Settings > Personal Agent, **Then** a "Spoken replies" group shows the toggle, the speech model panel and the reference clip picker; the toggle shows off until the model (with its default voice) is verified. A clip is optional.
2. **Given** the model is missing, **Then** the panel states the download size (98 MB archive, about 200 MB installed), the destination (app data folder), the licence (CC BY 4.0, converted to ONNX by sherpa-onnx) and offers Download and Cancel; progress shows with a labelled progress bar, announced politely at most every 10 percent.
3. **Given** a download is running, **When** Cancel is pressed, **Then** it stops and keeps the `.part` file for resume.
4. **Given** the archive or any extracted file does not match the pinned SHA-256, **Then** it is deleted, the panel shows "Model download is corrupt, retry", and the toggle stays off (`tts_model_corrupt`).
5. **Given** less than 300 MB is free on the app data drive, **Then** the panel says so before downloading.
6. **Given** the model is ready and no clip is chosen, **Then** the toggle can be turned on and replies speak in the default British voice (Alba MacKenna `casual.wav`); the picker still offers a clip, with its consent text, and a chosen clip wins.

### User Story 4 - Choose and remove the reference clip (Priority: P1)

**Acceptance Scenarios**:

1. **Given** the picker, **Then** the text says Refract uses the clip only on this machine, never uploads or ships it, and that the developer must have the speaker's consent to clone a voice.
2. **Given** the developer picks a WAV file of at least 1 second and at most 20 MB, **Then** Refract copies it into the app data folder, shows its file name and size, and the sidecar later encodes its first 10 seconds.
3. **Given** the file is not a readable WAV, is shorter than 1 second or larger than 20 MB, **Then** the picker shows `clip_invalid` with the reason and keeps the previous clip.
4. **Given** a clip is set, **When** the developer chooses Remove clip, **Then** the copy is deleted, speech stops if playing, and the toggle stays on so the next reply uses the default voice.
5. **Given** the stored clip file is deleted by hand, **When** a reply would be spoken, **Then** speech falls back to the default voice; the text is unaffected.

### User Story 5 - Errors never hurt the text (Priority: P1)

**Acceptance Scenarios**:

1. **Given** each speech error (`tts_model_missing`, `tts_model_corrupt`, `clip_missing`, `clip_invalid`, `audio_output_unavailable`, `busy`, `internal`), **Then** one inline message with a Retry or the matching action shows (a recording in progress shows "Speech paused while recording" with no action) beside the Speaking status, announced politely, once per reply (not once per sentence); the text reply is unchanged.
2. **Given** the sidecar exits unexpectedly while speaking, **Then** the backend reports `internal`, the remainder of that reply is not spoken, and the next reply respawns the sidecar.
3. **Given** no audio output device exists, **Then** `audio_output_unavailable` shows and the toggle stays on.

### User Story 6 - Credit and removal (Priority: P3)

**Acceptance Scenarios**:

1. **Given** About, **Then** it shows "PocketTTS by Kyutai, CC BY 4.0" with the licence link and the note that the weights were converted to ONNX.
2. **Given** the model panel, **When** Remove model is confirmed, **Then** the model folder is deleted (and the toggle turns off), while the clip stays until removed separately.

### Edge Cases

- Several Personal Agent replies in a row: the second reply's sentences queue behind the first only if the first is still speaking and the user did not stop; a new user message always stops the previous reply first (US2).
- A reply that contains only code: nothing is spoken, no error, status does not appear.
- A sentence splitter must not split at `e.g.`, `i.e.`, `Dr.`, decimals (`3.5`), file names (`foo.ts`), version numbers or ellipses.
- The Personal Agent Session is not focused: speech continues; Stop speaking is reachable from its composer and the palette.
- Push-to-talk and speech share one sidecar; they never run at once (FR-022).
- Voice input off, spoken replies on: the sidecar loads only the text-to-speech model (no 852 MB recogniser).
- Spoken replies off, voice input on: the text-to-speech model is never loaded or read.
- Windows volume muted: speech plays silently; the Speaking state still shows. [INFERENCE: `cpal` cannot read the mixer; no attempt to detect it.]
- App closes while speaking: the sidecar's stdin closes and it exits (ADR 0022).
- A screen reader user: the Speaking state is announced once, never per sentence, and everything stays readable; the toggle is off by default.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Spoken replies MUST be off by default, never required, and every action reachable by keyboard and button (WCAG 2.1 AA). Only the Personal Agent Session speaks.
- **FR-002**: A "Spoken replies" toggle MUST live in Settings > Personal Agent (`PersonalAgentSection.tsx` [VERIFIED]), independent of the "Voice input" toggle of spec 148. It MUST turn on only when the speech model, including the default voice, is verified; a reference clip is optional, overrides the default voice when set, and removing it keeps replies on.
- **FR-003**: Enabling MUST download the PocketTTS archive of ADR 0023 into `<app data>/voice/pockettts/` using `.part` with `Range` resume, a streaming SHA-256 check of the archive, extraction with a path-traversal guard, a per-file SHA-256 check against the manifest and an atomic install of the folder. Nothing is bundled in the installer. Free space under 300 MB blocks the download with a message.
- **FR-004**: The reference clip MUST be chosen through a backend-owned file dialog (the `DialogExt` precedent in `ipc/file_attachments.rs` [VERIFIED]), validated (WAV, 1 s or longer, 20 MB or smaller), copied to `<app data>/voice/reference/voice.wav` and removable. The setting stores only the display name. The clip MUST NOT be uploaded, logged, bundled or committed.
- **FR-005**: The renderer MUST speak only `assistant-text` items of a Session whose `kind` is `'personal'` [VERIFIED: `useAgentOrb.ts:22`], created after the toggle turned on. Thinking, tool, notice, advisory and turn-error items are never spoken.
- **FR-006**: Reply text MUST be reduced to speakable text by a pure `toSpeakable` (code fences and tables skipped, inline code spoken as its text, URLs dropped, link labels kept, heading, list, quote and emphasis marks removed, whitespace collapsed) and split into sentences as it streams; each finished sentence is sent as one `voice.speak`. The tail is flushed when `streaming` becomes false.
- **FR-007**: At most 1,500 speakable characters per reply MUST be spoken; speech ends after the sentence that crosses the limit and the status tells the developer the rest is on screen.
- **FR-008**: Speech MUST stop within one playback buffer on: Stop speaking (button, palette action), a new user message in the Personal Agent, the run being stopped, a turn error, the Session being stopped or archived, the toggle turning off, the clip or model being removed, and push-to-talk key-down. Stopping drops queued sentences and silences the rest of that reply.
- **FR-009**: Playback MUST happen in the sidecar through `cpal` output on the default device, at the sample rate the model reports, resampled to the device rate. The WebView plays no audio; the CSP and capabilities MUST NOT change beyond spec 148 (Constitution Principle V).
- **FR-010**: The sidecar protocol MUST bump to version 2 as in [contracts/voice-ipc-v2.md](./contracts/voice-ipc-v2.md): `loadTts`, `speak`, `speakStop`, `ttsReady`, `speakStarted`, `speakDone` and five new error codes. The sidecar accepts versions 1 and 2; speech-to-text messages are unchanged.
- **FR-011**: The text-to-speech model MUST load lazily on the first `speak`, the speech-to-text model MUST NOT load when only spoken replies are on, and the backend MUST send `shutdown` 120 s after the last recording or speech ends (never while speaking). Both models unload on shutdown.
- **FR-012**: A "Speaking" state MUST show as text plus an icon with a Stop speaking button beside the Personal Agent's composer, never by colour or sound alone, with the pulse off under reduced motion. A polite live region MUST announce "Speaking" once per reply, "Speech stopped" on a user stop and each error; it MUST NOT announce each sentence.
- **FR-013**: Speech errors MUST map to `tts_model_missing`, `tts_model_corrupt`, `clip_missing`, `clip_invalid`, `audio_output_unavailable`, plus the existing `busy`, `internal`, `network`, `insufficient-space`; a failure MUST leave the text reply untouched and report once per reply.
- **FR-014**: Settings `voiceRepliesEnabled` (false) and `voiceReplyClip` (null or a file name of at most 255 characters) MUST persist in the settings store, follow the `idle_stop` pattern, and be validated in Rust. Enabling without a verified model (which includes the default voice) returns `tts_model_missing`; a clip is not needed.
- **FR-015**: The backend MUST refuse `voice.speak` for any Session that is not the Personal Agent (`not-personal-agent`), using the session row's kind [VERIFIED: `store/session_kind.rs:29`], so a renderer bug cannot make a Project Session speak.
- **FR-016**: The model panel, the progress bar and the live-region helper of spec 148 MUST be reused (generalised by props), not copied.
- **FR-017**: About MUST show "PocketTTS by Kyutai, CC BY 4.0" with the licence link and the conversion note, then "Default voice: Alba MacKenna (casual) from Kyutai TTS voices, CC BY 4.0" with the licence link; the model folder MUST hold the archive's `LICENSE` (in the manifest) and, if the tarball contains it, `README.md` (ADR 0023 says to keep both; the manifest lists only `LICENSE`, so T112 settles `README.md` by listing the tarball [GAP]).
- **FR-018**: Tests are required for every task (AGENTS.md Testing, main since 2026-11-11); renderer tests colocated, Rust tests in `#[cfg(test)]` modules.
- **FR-019**: Nothing in this slice bundles model weights or any voice clip in the installer; the sidecar binary and DLLs are those of spec 148. The default voice is a download, not a bundle: it is fetched with the model on first enable into the app data folder and checked against its pinned SHA-256.
- **FR-020**: Stuart waived the own-clip audition (T132) on 2026-12-06: the slice ships with the default British voice, and a user clip, if set, still wins.
- **FR-024**: The default reply voice MUST be Alba MacKenna `casual.wav` from `kyutai/tts-voices` (CC BY 4.0), pinned to commit `323332d33f997de8394f24a193e1a76df720e01a` (`https://huggingface.co/kyutai/tts-voices/resolve/323332d33f997de8394f24a193e1a76df720e01a/alba-mackenna/casual.wav`, 958,542 bytes, SHA-256 `46264e83cb99115c3d210260e029117566d9c64f20266d10daa78107759ede3e`). It is stored beside the weights and a mismatch is `tts_model_corrupt`.
- **FR-021**: This slice MUST NOT implement barge-in, turn detection or live conversation (#2504). `speakStop` is the only interruption, and the sidecar owns playback so #2504 can feed its echo reference (ADR 0024).
- **FR-022**: One audio activity at a time: a recording stops speech first; speech never starts while a recording runs (the reply stays silent and the status says why).
- **FR-023**: No reply text, sentence or clip content MUST be logged anywhere; the sidecar logs lengths and timings to stderr only.

### Key Entities

- **Voice settings** (additions): `voiceRepliesEnabled`, `voiceReplyClip`.
- **Speech status** (backend to renderer, the `tts` field of `VoiceStatus`, see [contracts/voice-ipc-v2.md](./contracts/voice-ipc-v2.md)): `{ model, downloadedBytes, totalBytes, freeBytes, clip: null | { name, bytes }, speaking: null | { sessionId, replyId } }`.
- **Reply speech state** (renderer, per reply id): `{ spokenChars, sentenceIndex, stopped, capped }`.
- **Model manifest**: `src-tauri/src/voice/manifest_tts.json` (archive URL, bytes, SHA-256, eight file entries of ADR 0023).
- **Reference clip**: one file, `<app data>/voice/reference/voice.wav`.

## Success Criteria *(mandatory)*

- **SC-001**: With a warm sidecar and the model loaded, the first audio of a reply starts within 1.0 s of the first sentence being sent (ADR 0023 measured 0.65 to 0.71 s on a busy machine); the live check records the number on #2502.
- **SC-002**: Stop speaking silences output within 250 ms in a live check; a renderer test proves queued sentences are dropped and later text of that reply is not sent.
- **SC-003**: No `voice.speak` request is ever sent for a non-Personal Session (renderer test) and the backend refuses one (Rust test).
- **SC-004**: With spoken replies off, no sidecar is spawned for speech and no PocketTTS file is read; with voice input off and replies on, the recogniser is never loaded.
- **SC-005**: Each of the seven speech error codes has a rendered, announced, retryable message and leaves the text reply untouched (renderer tests).
- **SC-006**: `cargo test`, `pnpm test`, typecheck, lint, `check:file-size` pass; the CSP and capability files differ from spec 148's result by nothing.
- **SC-007**: A corrupted archive and a corrupted extracted file each fail verification and are deleted (Rust tests with fixtures, plus a live check).
- **SC-008**: Sidecar memory returns to zero (process gone) 120 s after the last speech; loaded text-to-speech adds about 340 MB working set (ADR 0023); both recorded in the live check.
- **SC-009**: Waived (Stuart, 2026-12-06): no own-clip audition verdict is required before release; the slice ships with the default voice (FR-020, T132 waived).

## Assumptions

- **A1**: Windows only, as spec 148 (A1).
- **A2**: English replies; PocketTTS speaks what it is given, and no language detection is attempted.
- **A3**: Default audio output device only; a device picker, volume and speed controls are out of scope (the Windows mixer sets volume).
- **A4**: The clip is WAV only in this slice; other formats are out of scope (the sherpa-onnx wave reader takes WAV [INFERENCE]).
- **A5**: Spec 148 lands first: the sidecar crate, the downloader, the manager, `voice-store`, the settings pattern and the model panel exist. This spec extends them; if a 148 name changes, update the references here.
- **A6**: The Personal Agent is a single Session (`kind === 'personal'`) [VERIFIED: `usePersonalAgentSession`]; speech is keyed by that Session id, with no multi-Personal-Agent handling.

## Clarifications

Decided (Skippy, delegated by Stuart 2026-12-05, from the grilled decisions on #2502/#2505 and ADRs 0022 to 0024). Each is also posted as a `Decided:` comment on #2502.

1. **Where audio plays.** Decided: in the sidecar through `cpal` output, not in the WebView. This avoids `media-src 'self' blob:` in the CSP (ADR 0022 allows either), keeps PCM off the IPC, and gives ADR 0024's echo canceller its reference signal. This replaces ADR 0023's listed `audio` (PCM chunk) message: no `audio` message crosses the IPC.
2. **Which text speaks.** Decided: `assistant-text` items of the Personal Agent only, created after the toggle turned on; never history, thinking, tools, notices or errors.
3. **Sentence streaming.** Decided: the renderer splits growing text into finished sentences and sends each; the sidecar queues and generates in order, streaming chunks into the playback buffer (ADR 0023: first sentence starts before the rest is generated).
4. **`toSpeakable` rules.** Decided: skip code fences and tables silently; keep inline code as its text; drop URLs and keep link labels; strip heading, list, quote and emphasis marks; collapse whitespace.
5. **Length cap.** Decided: 1,500 speakable characters per reply (about 100 seconds of speech at ADR 0023's pace); the rest is on screen and the status says so.
6. **Stop triggers.** Decided: the button, a palette action "Stop speaking" (no chord, so no clash), a new user message, stopping the run, a turn error, the Session stopping or archiving, the toggle off, model or clip removal, and push-to-talk key-down. No Escape binding (Escape in the composer clears the draft).
7. **Push-to-talk interplay.** Decided: key-down stops speech first; speech never starts during a recording (FR-022).
8. **Voice for users with no clip.** Decided 2026-12-06 (Stuart, replacing "the toggle needs a clip"): a default British voice, Alba MacKenna `casual.wav` (CC BY 4.0, the ADR 0023 bake-off stand-in), downloads with the model into app data, pinned by commit and SHA-256 (FR-024). It is not bundled in the installer. A user clip wins. Kyutai's VCTK voices are also CC BY 4.0, so no cleaner licence was available; Alba was kept because the bake-off measured it.
9. **Clip storage.** Decided: copy a validated WAV into app data (so moving the original does not break speech), keep only the display name in settings, remove with one action.
10. **Clip limits.** Decided: WAV, at least 1 s, at most 20 MB; the sidecar encodes the first 10 s (ADR 0023). 20 MB covers 10 s of 48 kHz 32-bit stereo several times over.
11. **Model download.** Decided: Rust downloads the release tarball by pinned SHA-256, extracts it with `bzip2` and `tar` crates (ADR 0023 offered extractor or mirror; no mirror exists), verifies each extracted file, installs the folder atomically, deletes the archive. Entries not in the manifest are ignored; absolute, parent and link entries abort with `tts_model_corrupt`.
12. **Free space.** Decided: 300 MB gate (ADR 0023).
13. **Playback rate.** Decided: read the sample rate from the generated audio, resample to the device (ADR 0023).
14. **Run settings.** Decided: two threads, two sampling steps (ADR 0023); not user-configurable.
15. **Memory.** Decided: lazy TTS load on first `speak`; recogniser never loaded for replies alone; shared 120 s idle shutdown, never during speech (ADR 0023 inference).
16. **Voice embedding cache.** Decided: not built; T105 measures first audio on a quiet machine and T106 caches the encoded clip only if first audio exceeds 1.0 s.
17. **Where the toggle lives.** Decided: Settings > Personal Agent, own toggle, independent of Voice input (epic grill, #2060 decision 6).
18. **Personal Agent only, enforced twice.** Decided: the renderer never sends for other Sessions, and the backend refuses with `not-personal-agent` (FR-015).
19. **Orb.** Decided: the state orb gains no "speaking" state; a separate Speaking status with a Stop button is added, so `agentOrbState` and its three placements stay unchanged.
20. **Announcements.** Decided: "Speaking" once per reply, "Speech stopped" on a user stop, errors once per reply, no per-sentence or completion announcement (speech itself is the signal and screen reader users would hear both).
21. **Barge-in and live mode.** Decided: out of scope (#2504); `speakStop` and sidecar-owned playback are the only hooks they need.
22. **Voice quality gate.** Waived by Stuart on 2026-12-06: the slice ships with the default voice without his own-clip audition (T132).
23. **Credit.** Decided: About shows "PocketTTS by Kyutai, CC BY 4.0", the conversion note and the default voice's credit and licence; the archive's `LICENSE` stays beside the weights, with `README.md` if the tarball holds one (T112 checks).
24. **Speech while the Personal Agent is not focused.** Decided: it continues; the Stop button, the palette and a new message all stop it.
25. **Spec numbering.** Decided: this is spec 149 (148 is the highest on `origin/main`; no open PR claims 149 or 150).

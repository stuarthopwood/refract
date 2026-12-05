# Feature Specification: Voice: push-to-talk speech input in the composer (#2500)

**Feature Branch**: `feat/2500-push-to-talk`
**Created**: 2026-12-05
**Status**: Draft (clarified; see [Clarifications](#clarifications))
**Input**: Issue #2500 (grilled 2026-12-01), epic #2505, [ADR 0022](../../docs/adr/0022-voice-runs-in-a-sidecar.md) (merged, PR #2706). Tags: **[VERIFIED]** read in this worktree (`origin/main` at `c87592a24`), **[INFERENCE]** not read, **[GAP]** unknown, to be settled by the named task.

## Summary

A developer holds a key, or the composer's mic button, to dictate. On release, Refract transcribes the recording on this machine and puts the text into the composer of the **Session** the recording started in, for review. A setting switches to "send on release". All audio capture and transcription run in the `refract-voice` sidecar (ADR 0022); no audio leaves the machine and the WebView never touches the microphone.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Dictate into any Session's composer (Priority: P1)

A developer with voice enabled holds the push-to-talk chord (default `Ctrl+Shift+Space`) or presses and holds the composer mic button, speaks, and releases. The cleaned transcript appears at the caret in that Session's composer. Enter sends it.

**Why this priority**: It is the feature. Everything else supports it.

**Independent Test**: With the model installed and a scripted fake sidecar, key-down starts a recording, key-up inserts the fake transcript at the caret, and the draft is unsent.

**Acceptance Scenarios**:

1. **Given** voice is enabled and the model is installed, **When** the developer holds the chord in a Session composer, **Then** the composer shows a "Listening" state with elapsed time, and a polite live region announces "Listening".
2. **Given** a recording is running, **When** the developer releases the chord, **Then** the composer shows "Transcribing", then inserts the cleaned text at the caret (a single space is added when the neighbouring character is not whitespace) and announces "Transcript inserted".
3. **Given** a transcript was inserted, **When** the developer presses Enter, **Then** the message sends through the normal send path; nothing was sent before.
4. **Given** voice works in the Personal Agent Session and in a worktree Session, **When** either composer is focused, **Then** the chord and mic button work in both.
5. **Given** a recording started in Session A, **When** the developer switches to Session B before releasing, **Then** the recording continues and the transcript lands in Session A's draft, and Session A's row shows a one-time unseen-draft cue only if the draft store already has one (no new cue is added). [INFERENCE: the draft store is keyed by session id; T020 confirms.]

### User Story 2 - Cancel and short taps (Priority: P1)

**Acceptance Scenarios**:

1. **Given** a recording is running, **When** the developer presses Escape, **Then** the recording is discarded, no transcript is inserted, "Recording cancelled" is announced, and the draft is **not** cleared (the existing Escape-clears-draft behaviour of `MessageInput.tsx:571` does not run).
2. **Given** no recording is running, **When** the developer presses Escape in the composer, **Then** the existing behaviour is unchanged (draft clear, `composerEscapeClear.ts`).
3. **Given** a hold shorter than 300 ms, **When** released, **Then** the recording is discarded without an error and "Recording too short" is announced.
4. **Given** a recording reaches 120 seconds, **When** the cap hits, **Then** it stops as if released and transcribes.

### User Story 3 - Send on release (Priority: P2)

**Acceptance Scenarios**:

1. **Given** Settings > Voice > "Send on release" is on, **When** a transcript arrives, **Then** it is inserted at the caret and the draft is sent through the same path as Enter (including queueing as a follow-up while the agent is busy); an empty transcript sends nothing.
2. **Given** the setting is off (default), **When** a transcript arrives, **Then** nothing is sent.

### User Story 4 - First enable downloads the model (Priority: P1)

**Acceptance Scenarios**:

1. **Given** voice is off (default), **When** the developer turns on "Voice input" in Settings > Voice, **Then** a panel states the download size (about 801 MB), the destination (app data folder), the licence (CC BY 4.0) and offers Download and Cancel. The toggle shows off until the download verifies.
2. **Given** a download is running, **When** it progresses, **Then** progress (bytes, percent, file) shows with a labelled progress bar, announced politely at most every 10 percent; Cancel stops it and keeps `.part` files for resume.
3. **Given** a file's SHA-256 mismatches the pinned manifest, **Then** that file is deleted, the panel shows "Model download is corrupt, retry", and voice stays off (`model_corrupt`).
4. **Given** less than 1 GB is free on the app data drive, **Then** the panel says so before downloading anything.
5. **Given** voice is off or the model is missing, **When** the developer presses the mic button or the chord, **Then** the mic button is not rendered when voice is off; when voice is on but the model is missing (deleted by hand), the composer shows the inline `model_missing` error with a "Download model" action.

### User Story 5 - Errors with retry (Priority: P1)

**Acceptance Scenarios**:

1. **Given** each sidecar error code (`model_missing`, `model_corrupt`, `mic_unavailable`, `mic_disconnected`, `mic_silent`, `busy`, `internal`), **Then** the composer shows one inline message beside the mic button with a Retry (or the matching action), announced politely; focus stays in the composer.
2. **Given** the sidecar exits unexpectedly mid-recording, **Then** the backend reports `internal`, discards the recording, and the next key-down respawns the sidecar.
3. **Given** `mic_silent` or `mic_unavailable`, **Then** the message names the Windows setting "Let desktop apps access your microphone".

### User Story 6 - Settings > Voice (Priority: P2)

**Acceptance Scenarios**:

1. **Given** Settings, **Then** a "Voice" section lists: Voice input (toggle, default off), Push-to-talk key (chord, default `Ctrl+Shift+Space`), Send on release (toggle, default off), and the model status with Remove model.
2. **Given** the developer rebinds the chord to one owned by an existing shortcut, **Then** the field refuses it and names the clash.
3. **Given** About, **Then** it shows the model credit text from ADR 0022.

### Edge Cases

- Key auto-repeat while holding must not restart the recording (ignore `event.repeat`).
- Releasing any key of the chord (including a modifier) ends the recording; window blur during recording cancels it (a key-up never arrives).
- A second recording while one runs anywhere in the app returns `busy`.
- IME composition in the composer: the chord is ignored while `event.isComposing`.
- The sidecar is spawned on key-down and loads while the developer speaks; audio captured before `ready` is buffered by the sidecar and transcribed after load.
- Idle: 120 s after the last recording, the backend sends `shutdown`; the next key-down respawns it.
- Closing the app closes the sidecar's stdin, so it exits.
- Model folder removed by hand: `model_missing` on next `load`.
- Sleeping agent or stopped Session: dictation still inserts text; send follows the existing not-started path.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Voice input MUST be off by default, never required, and every action reachable by keyboard and button (WCAG 2.1 AA).
- **FR-002**: The composer MUST show a mic button (an `IconButton`, label "Dictate", tooltip and `aria-label` equal, with a `Kbd` of the configured chord) when voice is enabled. Pointer: hold to record, release to stop. Keyboard on the focused button: Space or Enter toggles (press starts, press again stops).
- **FR-003**: A configurable app-wide chord, default `Ctrl+Shift+Space`, MUST record while held and stop on release. It is app-wide inside the Refract window only; an OS-global hook is out of scope.
- **FR-004**: While recording, the composer MUST show "Listening" with mm:ss elapsed time, in text and an icon (never colour or sound alone), and a polite live region MUST announce state changes (listening, transcribing, inserted, cancelled, too short, each error). Elapsed time is not announced every second.
- **FR-005**: Escape during a recording MUST cancel and discard it and MUST NOT clear the draft; with no recording, Escape behaves as today.
- **FR-006**: A recording under 300 ms MUST be discarded without error; a recording over 120 s MUST auto-stop and transcribe.
- **FR-007**: On release the transcript MUST be cleaned (punctuation and casing come from the model; filler words `um`, `uh`, `uhm`, `erm`, `er` removed case-insensitively as whole words; whitespace collapsed) and inserted at the caret of the originating Session's composer. The transcript MUST NOT be sent unless "Send on release" is on.
- **FR-008**: "Send on release" (default off) MUST send through the same path as Enter.
- **FR-009**: Voice settings (`voiceInputEnabled`, `voicePushToTalkKey`, `voiceSendOnRelease`) MUST persist in the settings store, follow the `idle_stop`/`session_cleanup` pattern, and be validated in Rust (`invalid-argument` for a bad chord).
- **FR-010**: Enabling voice MUST download the model files of ADR 0022 into `<app data>/voice/fluid-speech-pro/` using the pinned commit, `.part` files with `Range` resume, per-file SHA-256 verification and atomic rename. Nothing is bundled in the installer. Free space under 1 GB blocks the download with a message.
- **FR-011**: The Rust backend MUST spawn `refract-voice` with `tokio::process::Command` (the repo's spawn precedent, `kill_on_drop(true)`), `BELOW_NORMAL_PRIORITY_CLASS`, `CREATE_NO_WINDOW`, `--num-threads=2`, speak the ADR 0022 IPC v1 (newline-delimited JSON, `v` and numeric `id`), send `shutdown` after 120 s idle, and kill the sidecar when the app exits.
- **FR-012**: The CSP and Tauri capabilities MUST NOT change (Constitution Principle V): no `media-src`, no `getUserMedia`, no shell plugin, no new permission.
- **FR-013**: The renderer MUST reach the backend only through new `window.refract.voice` IPC (`voice.getStatus`, `voice.download`, `voice.cancelDownload`, `voice.removeModel`, `voice.startRecording`, `voice.stopRecording`, `voice.cancelRecording`) and events (`voice.state`, `voice.downloadProgress`, `voice.transcript`, `voice.error`), declared in `src/shared/ipc.ts` and mirrored in `tauri-bridge/index.ts`.
- **FR-014**: One recording at a time app-wide; the transcript is delivered to the Session that started it.
- **FR-015**: The release build MUST bundle `refract-voice.exe` as `externalBin` and the sherpa-onnx DLLs next to it, signed through the existing `signCommand` overlay; CI MUST build the sidecar and fetch the DLLs by pinned SHA-256.
- **FR-016**: Slice 2 MUST measure release-to-text on a quiet machine and record it on #2500. If a 10-second clip takes more than 5 s, the sidecar MUST transcribe finished speech segments while the key is held (ADR 0022).
- **FR-017**: About MUST show the Fluid Speech Pro credit (ADR 0022 text); the model folder MUST hold the model's LICENSE and NOTICE.
- **FR-018**: Tests are required for every task (AGENTS.md Testing, main since 2026-11-11); renderer tests colocated, Rust tests in `#[cfg(test)]` modules.

### Key Entities

- **Voice settings**: three persisted fields above.
- **Voice status** (backend to renderer): `{ enabled, model: 'missing'|'downloading'|'ready'|'corrupt', downloadedBytes, totalBytes, freeBytes, recording: null | { sessionId, startedAt, phase: 'listening'|'transcribing' } }`.
- **Model manifest**: `src-tauri/src/voice/manifest.json` (path, bytes, SHA-256 of the eight ADR files, plus LICENSE/NOTICE if present at the pinned commit), compiled in with `include_str!`.
- **Transcript event**: `{ sessionId, text, audioMs, inferMs }`.

## Success Criteria *(mandatory)*

- **SC-001**: Key-down to "Listening" visible in under 150 ms with a warm sidecar (renderer test with a fake bridge asserts state, a live check records the time).
- **SC-002**: Release-to-text of a 10-second clip is 5 s or less on a quiet machine, or segment-while-held is implemented and the last segment alone waits; recorded on #2500.
- **SC-003**: Idle sidecar memory returns to zero (process gone) 120 s after the last recording; recorded via a live check.
- **SC-004**: With voice off, no sidecar process exists and no model file is read.
- **SC-005**: Each of the seven error codes has a rendered, announced, retryable message (renderer tests).
- **SC-006**: `cargo test` (sidecar crate and backend voice module), `pnpm test` (new renderer tests), typecheck, lint, `check:file-size` pass; CSP and capabilities files are byte-identical to `origin/main`.
- **SC-007**: A deliberately corrupted model file fails verification and is deleted (Rust test with a fixture, plus a live check).

## Assumptions

- **A1**: Windows only, as the app is today. **[VERIFIED]** `src-tauri/Cargo.toml` is Windows-targeted (`Win32_*` features).
- **A2**: English text; the model's multilingual output is inserted as received and the filler list is English only.
- **A3**: Default microphone only; a device picker is out of scope (the `devices` command stays in the contract unused by this slice).
- **A4**: No OS-global hotkey and no tray-based dictation; adding either needs a capability and its own ADR.
- **A5**: No audio or transcript is logged or persisted; the sidecar logs lengths and timings to stderr only.

## Clarifications

Decided (Skippy, delegated by Stuart 2026-12-05, from the grilled decisions on #2500/#2505 and ADR 0022). Each is also to be posted as a `Decided:` comment on #2500.

1. **Global push-to-talk binding.** Decided: default `Ctrl+Shift+Space`, configurable, app-wide inside the Refract window. A grep of `src/renderer` found no `Space` chord and no `Ctrl+Shift+Space` [VERIFIED]; chords in use include `Ctrl+Shift+X` (stop), `Ctrl+Shift+H` (hide chat) and `Ctrl+Z` (restore), and bare `Space` resumes a paused Session [VERIFIED]. `Ctrl+Space` was rejected (Windows IME toggle), F-keys rejected (F2 rename, F10 menus), bare modifiers rejected (cannot be told apart from typing). The Windows Ctrl+Shift layout-switch hotkey fires only on a modifier-only tap, so it does not clash [INFERENCE]. T031 greps the full chord table again before the default ships.
2. **Escape clash.** Decided: while a recording runs, the push-to-talk hook handles Escape in the capture phase and stops propagation, so `MessageInput.tsx:571` never runs; when idle nothing changes (the `useReadoutCard.ts:100` pattern).
3. **Hold on a button.** Decided: pointer is hold-to-talk; keyboard on the button is press-to-start, press-to-stop, because holding Space on a button is not an accessible route.
4. **Release to text.** Decided: insert at the caret, one separating space when needed, selection replaced.
5. **Clean mode.** Decided: the model supplies punctuation and casing [INFERENCE: Parakeet TDT v3 output; T032 confirms on a fixture]; a pure TypeScript `cleanTranscript` removes the five fillers and collapses whitespace.
6. **Minimum and maximum.** Decided: 300 ms minimum, 120 s cap.
7. **Session binding.** Decided: the transcript goes to the Session that started the recording.
8. **Send on release.** Decided: reuses the Enter send path; empty transcript sends nothing.
9. **Window blur.** Decided: blur or visibility change during a hold cancels the recording.
10. **Model download.** Decided: Rust owns it; manifest compiled in; progress by Tauri event; resumable; 1 GB free-space gate; removable from Settings.
11. **Settings keys.** Decided: `voiceInputEnabled` (false), `voicePushToTalkKey` (`"Ctrl+Shift+Space"`), `voiceSendOnRelease` (false).
12. **Level meter.** Decided: not shown in this slice; `level` messages are ignored (state shows text and elapsed time).
13. **Device picker.** Decided: out of scope (A3).
14. **Segmented transcription.** Decided: built only if the quiet-machine measurement exceeds 5 s (FR-016); the task is gated on the recorded number.
15. **OS microphone setting.** Decided: only `mic_silent`/`mic_unavailable` messages name the setting; no attempt to read it.
16. **Voice and spoken replies.** Decided: this slice adds no TTS and no Personal Agent toggle; slice #2502 owns them. Voice input has one master toggle that every Session respects.

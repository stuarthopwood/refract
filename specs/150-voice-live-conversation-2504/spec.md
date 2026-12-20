# Feature Specification: Voice: live conversation mode for the Personal Agent (#2504)

**Feature Branch**: `feat/2504-live-conversation`
**Created**: 2026-12-05
**Status**: Draft (clarified; see [Clarifications](#clarifications))
**Input**: Issue #2504 (grilled 2026-12-01, with the `Decided:` comment that live conversation follows ADR 0024), epic #2505, [ADR 0022](../../docs/adr/0022-voice-runs-in-a-sidecar.md) (sidecar), [ADR 0023](../../docs/adr/0023-spoken-replies-use-pockettts.md) (PocketTTS), [ADR 0024](../../docs/adr/0024-live-turn-taking-uses-silero-vad-and-software-echo-cancellation.md) (Silero VAD, silence timer, software echo cancellation, barge-in). Extends [spec 148](../148-voice-push-to-talk-2500/spec.md) (speech in) and [spec 149](../149-voice-spoken-replies-2502/spec.md) (spoken replies); builds on them, never copies them. Tags: **[VERIFIED]** read in this worktree (`origin/main` at `79c2b8118`), **[INFERENCE]** not read, **[GAP]** unknown, to be settled by the named task. Code that specs 148 and 149 add is not on `origin/main` yet (their branches are `feat/2500-*` and `feat/2502-*`); "148" and "149" below mean that code. Skippy-Brain notes relied on: "Refract voice epic 2505 speech in and spoken replies 2026-12-01".

## Summary

When the developer starts a live conversation with the Personal Agent, Refract keeps the microphone open, detects the end of each spoken turn, sends the words to the Personal Agent as a normal message, reads the reply aloud as it streams in, and lets the developer interrupt by speaking over it (barge-in). Everything runs in the existing `refract-voice` sidecar: Silero VAD for turn-taking, software echo cancellation so the agent does not hear itself, PocketTTS for the reply. The text transcript is the source of truth and is unchanged; a conversation is an addition that one button ends. Only the Personal Agent can hold a conversation; no Project Session ever opens the microphone for it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Talk to the Personal Agent hands-free (Priority: P1)

A developer with live conversation turned on presses Start conversation beside the Personal Agent's composer, says a question and stops. About 0.8 s later the words are sent as a message; the agent's reply is spoken as it streams in.

**Why this priority**: It is the feature.

**Independent Test**: With a fake bridge, a `voice:liveState` `listening` event, then `voice:turn` `start`, `voice:turn` `end` and a `voice:transcript` carrying a `turnId`, the renderer calls `chat.send(sessionId, text)` exactly once and the Session shows the user message.

**Acceptance Scenarios**:

1. **Given** live conversation is on and every model is ready, **When** the developer presses Start conversation, **Then** a status shows "Starting" (text and icon) until the microphone is open, then "Listening", with a visible "Microphone on" indicator and an End conversation button.
2. **Given** a conversation is listening, **When** the developer speaks, **Then** the status shows "Hearing you" while speech lasts; after `silenceMs` of silence the transcript is sent as a message and the status shows "Thinking".
3. **Given** the agent's reply streams in, **Then** each finished sentence is spoken (spec 149's `useSpokenReplies`, whatever the "Spoken replies" toggle says) and the status shows "Speaking" with a Stop speaking button; when the reply is done the status returns to "Listening".
4. **Given** the transcript of a turn is empty after trimming (breath, cough, noise), **Then** nothing is sent and the status returns to "Listening".
5. **Given** a long pause inside a turn (under `silenceMs`), **Then** the turn is not cut; speech before and after the pause is one message.
6. **Given** the developer speaks for 120 s without stopping, **Then** the turn ends at 120 s and a new one opens, so no turn is lost.
7. **Given** the Session is a Project Session or any non-Personal Session, **Then** no Start conversation control is shown and the backend refuses `voice.liveStart` with `not-personal-agent`.

### User Story 2 - Interrupt the agent (barge-in) (Priority: P1)

**Acceptance Scenarios**:

1. **Given** the agent is speaking and the developer speaks for at least 0.3 s, **Then** sound stops within one playback buffer, generation stops, the rest of that reply stays silent, the status shows "Hearing you", and the developer's words become the next turn.
2. **Given** the agent's run is still streaming when the developer interrupts, **Then** the renderer stops the run (`chat.stop`) before the new message is sent, so the message is not queued behind the old reply.
3. **Given** an interruption, **Then** the Speaking status says "Interrupted after N of M sentences" and records which sentences were fully played; the transcript is not edited.
4. **Given** the agent's own voice from the speakers (no headphones), **Then** echo cancellation stops it from counting as an interruption: a reply played to completion with nobody speaking produces no `voice:interrupted` (live check).
5. **Given** the first 300 ms of a sentence on speakers, **Then** no interruption can start (grace window); on headphones there is no grace window.
6. **Given** the developer's first words are spoken while the agent is still talking, **Then** the words spoken during the 0.5 s before the interruption was detected are part of the turn (pre-roll).

### User Story 3 - End the conversation (Priority: P1)

**Acceptance Scenarios**:

1. **Given** a conversation, **When** the developer presses End conversation (keyboard or pointer) or runs the palette action "End live conversation", **Then** the microphone closes, speech stops, the open turn is dropped, "Conversation ended" is announced and the indicator disappears.
2. **Given** a conversation, **When** the Session is stopped, archived or deleted, live conversation is turned off in Settings, a speech or live model or the clip is removed, or 300 s pass with no speech from either side, **Then** it ends the same way (`reason` in the contract) and says why when the cause was not the developer's.
3. **Given** the app closes, **Then** the sidecar's stdin closes and the microphone is released (ADR 0022).
4. **Given** a conversation, **When** the developer sends a typed message, **Then** it is sent normally, speech of the previous reply stops, and the conversation continues.

### User Story 4 - Turn live conversation on for the first time (Priority: P1)

**Acceptance Scenarios**:

1. **Given** the toggle is off (default), **When** the developer opens Settings > Personal Agent, **Then** a "Live conversation" group shows the toggle, the silence timer, the output choice (Speakers or Headphones) and the Silero model panel.
2. **Given** the speech-to-text model, the speech model, a clip or the Silero file is missing, **Then** the toggle is disabled and each blocker is named beside it with the action that fixes it (the existing panels and the clip picker of specs 148 and 149).
3. **Given** the Silero file is missing, **Then** its panel states 644 KB, the app data destination and the licence, and offers Download; the file is verified against a pinned SHA-256; a mismatch is deleted with "Model download is corrupt, retry" (`vad_model_corrupt`).
4. **Given** the silence timer, **Then** it accepts 0.5 s to 2.0 s in 0.1 s steps, defaults to 0.8 s, and a change applies from the next turn of a running conversation.
5. **Given** the output choice, **Then** it defaults to Speakers; Headphones turns echo cancellation and the grace window off from the next conversation; the setting shows a one-line explanation of each.

### User Story 5 - Errors and fallbacks never hurt the text (Priority: P1)

**Acceptance Scenarios**:

1. **Given** each error code `voice.liveStart` can return (the list in [the contract](./contracts/voice-ipc-v3.md): the model, speech model, clip and Silero codes, `live-disabled`, `live-active`, `recording-active`, `not-personal-agent`, `mic_unavailable`, `audio_output_unavailable`, `invalid-argument`, `internal`), **Then** one inline message with its action shows beside the live status, announced politely, and the text conversation is unaffected.
2. **Given** echo cancellation cannot start or the sidecar detects an echo loop (two suspect interruptions in a row), **Then** the conversation continues in half-duplex: the microphone is ignored while the agent speaks, the status says "Echo cancellation is off: press the dictation key to interrupt", and that key interrupts.
3. **Given** the sidecar exits unexpectedly, **Then** the conversation ends with `error` and one message, the microphone is released, and Start conversation works again (the sidecar respawns).
4. **Given** the microphone is unplugged or denied by Windows, **Then** `mic_unavailable` shows the same message as spec 148 and no conversation starts.

### User Story 6 - The developer always knows the microphone is open (Priority: P1)

**Acceptance Scenarios**:

1. **Given** a conversation, **Then** a text label "Microphone on" with an icon is visible in the Personal Agent's composer area at all times, not by colour alone and not hidden when the window is unfocused, until it ends.
2. **Given** each state change (Listening, Thinking, Speaking, ended, a fallback, an error), **Then** a polite live region announces it once; "Hearing you" is shown but not announced, because it changes with every utterance and would speak over the developer's screen reader.

### Edge Cases

- Push-to-talk during a conversation: refused with `live-active` unless the conversation is half-duplex and the agent is speaking, where the dictation key is the interrupt (clarification 10).
- A reply that is only code: nothing is spoken, no error; the status returns to "Listening" when the run ends.
- Spoken replies off, live on: replies speak during the conversation only; after it ends the toggle's own state applies.
- A Personal Agent run that needs the developer ("needs-you", a question): the conversation keeps listening; the developer answers by voice as a normal message, which is how an ask answer is not given (the ask form is answered by hand, as today) [INFERENCE: not traced; T231 checks].
- The developer speaks while the agent is only thinking (no sound yet): that is a normal turn; the renderer stops the run first (same rule as barge-in) so the new message replaces the pending reply.
- Several quick turns: each ends and sends in order; a transcription of an earlier turn that is still running never reorders messages (turns carry ids; the sidecar queues segments).
- Windows volume muted: the conversation proceeds silently; the Speaking state still shows [INFERENCE: `cpal` cannot read the mixer].
- Background music or a video call on the same machine: it can trigger turns; no filtering is attempted (the developer ends the conversation or uses headphones).
- Laptop lid closed, sleep or resume: the sidecar's capture stream errors, the conversation ends with `mic_unavailable`, and no state is stuck.
- A screen reader user: states are announced once each, nothing is conveyed by sound alone, and the feature is off by default.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Live conversation MUST be off by default and never required. Every action (start, end, stop speaking, settings) MUST be reachable by keyboard and button (WCAG 2.1 AA). Only the Personal Agent Session can hold a conversation.
- **FR-002**: A "Live conversation" group MUST live in Settings > Personal Agent (`PersonalAgentSection.tsx` [VERIFIED]), with its own toggle `voiceLiveEnabled`, independent of "Voice input" (148) and "Spoken replies" (149). The toggle MUST turn on only when the speech-to-text model, the speech model, a reference clip and the Silero file are all ready, and say which is missing.
- **FR-003**: The Silero VAD file (644 KB) MUST be downloaded on demand into `<app data>/voice/silero/` by 148's downloader (`.part`, `Range` resume, streaming SHA-256 pinned in a manifest, atomic install) and never bundled in the installer (epic grill 2026-12-01). It MUST be verified again by size and SHA-256 before every conversation.
- **FR-004**: The sidecar protocol MUST bump to version 3 as in [contracts/voice-ipc-v3.md](./contracts/voice-ipc-v3.md): commands `mode`, `liveStart`, `liveStop`, `interrupt`; events `modeSet`, `liveReady`, `bargeInChanged`, `turn`, `interrupted`, `liveEnded`; `turnId` on `transcript`; two error codes. The sidecar accepts versions 1, 2 and 3, and every version 1 and 2 message behaves as before.
- **FR-005**: Turn-taking MUST use Silero VAD through the sherpa-onnx VAD C API in the sidecar (ADR 0024). A turn starts after 0.3 s of speech and ends after `voiceLiveSilenceMs` of no speech (default 800, range 500 to 2000), capped at 120 s per turn; a burst under 0.3 s is ignored; speech resuming before the timer keeps the same turn.
- **FR-006**: The sidecar MUST transcribe each closed speech segment of a turn while the timer runs and join the segments in order at the turn's end (ADR 0024 consequence), so end-of-turn latency is the timer plus the last segment's transcription, not the whole turn's.
- **FR-007**: A turn's transcript MUST reach the renderer as `voice:transcript` with a `turnId`; the renderer MUST send it with `chat.send` to the Personal Agent's Session without a review step, never insert it into the composer, never touch the composer's draft, and send nothing when the trimmed text is empty.
- **FR-008**: Echo cancellation MUST be `sonora` (WebRTC AEC3 port) inside the sidecar, fed the audio the sidecar plays as its render reference, running only while the agent speaks and never with output set to Headphones (ADR 0024). The voice activity detector MUST read the cancelled signal.
- **FR-009**: Barge-in MUST follow ADR 0024: while a sentence plays, a speech segment of at least 0.3 s on the cancelled signal (not in the first 300 ms of a sentence on speakers) stops generation, flushes the playback buffer, sends `interrupted` with `spokenSentences`, and opens a turn that includes a 500 ms pre-roll. No word-count gate.
- **FR-010**: `spokenSentences` MUST count only sentences of the reply whose last sample drained from the playback buffer; a generated or queued sentence does not count.
- **FR-011**: Half-duplex MUST be the fallback (ADR 0024): while the agent speaks the microphone frames are dropped before the detector, and the interrupt is `interrupt` from the dictation chord. The sidecar enters it at start when the echo canceller cannot initialise, and mid-conversation after two suspect interruptions in a row (an interruption whose turn transcribes to nothing). The renderer shows which mode is in force.
- **FR-012**: On `voice:interrupted` the renderer MUST stop the Session's run if it is working, mark the reply stopped for speech (spec 149's rule: later text of that reply stays silent), and record `spokenSentences`; it MUST NOT edit the transcript or add text to the next message. OMP owns history (Constitution Principle I).
- **FR-013**: A live status MUST show the phase as text plus an icon (Starting, Listening, Hearing you, Thinking, Speaking, ended with its reason), a permanent "Microphone on" label while open, an End conversation button and, while speaking, Stop speaking; pulses off under reduced motion; a polite live region announces each phase change except "Hearing you", once each, and each error and fallback.
- **FR-014**: The status MUST be reused or generalised from 149's `SpeakingStatus` and 148's `ComposerVoice`, live-region helper and `VoiceModelPanel` (props, never copies, FR-016 of 149), and mount only for the Personal Agent.
- **FR-015**: Start and end MUST also be palette actions ("Start live conversation", "End live conversation", no chord), with `when()` true only when they can act.
- **FR-016**: A conversation MUST end, with a `reason`, on: End conversation, toggle off, Session stopped, archived or deleted, removal of any model or the clip, sidecar exit, capture failure, and 300 s with no speech from either side. Ending closes the microphone, stops speech and drops the open turn without a transcript.
- **FR-017**: A conversation and a push-to-talk recording MUST never overlap: `voice.startRecording` returns `live-active`, `voice.liveStart` returns `recording-active`. During a half-duplex conversation the dictation chord, while the agent speaks, calls `voice.liveInterrupt` and does nothing else.
- **FR-018**: `voice.speak` MUST be allowed during a conversation for the Personal Agent whatever `voiceRepliesEnabled` says; the backend MUST keep refusing every non-Personal Session (`not-personal-agent`) using the session row's kind [VERIFIED: `store/session_kind.rs:29`, per spec 149].
- **FR-019**: Settings `voiceLiveEnabled` (false), `voiceLiveSilenceMs` (800) and `voiceLiveOutput` (`"speakers"`) MUST persist in the settings store, follow 148's `idle_stop`-based pattern, be validated in Rust, and survive unknown keys. Removing a prerequisite turns the toggle off.
- **FR-020**: Live mode MUST NOT change the CSP or capabilities beyond specs 148 and 149 (Constitution Principle V); audio never crosses the IPC and the WebView plays and records nothing. The `sonora` dependency MUST build and sign with the sidecar's existing pipeline (ADR 0024 consequence; task T202 proves it before the echo and live wiring tasks T206, T208 and T209 start).
- **FR-021**: The sidecar MUST run at below-normal priority with one thread for the VAD and the echo canceller on the capture thread, and MUST NOT load the speech or recogniser models until `liveStart`. After a conversation ends it MUST shut down 120 s later as in spec 148, never while speaking or live.
- **FR-022**: Tests are required for every task (AGENTS.md Testing, main since 2026-11-11); renderer tests colocated, Rust tests in `#[cfg(test)]` modules; the existing tests of specs 148 and 149 MUST pass unchanged.
- **FR-023**: No transcript, reply text, audio or clip content MUST be logged; the sidecar logs lengths, timings, `silenceMs`, `echoCancel`, the mode and the barge-in latency to stderr only.
- **FR-024**: The conversation MUST ignore nothing silently: every refusal or end the developer did not cause has a message and a live-region announcement; the text conversation is never blocked by a voice failure.
- **FR-025**: Before this slice ships, Stuart MUST confirm the 0.8 s default silence timer and the Speakers default, and listen to barge-in on his laptop speakers (task T242, owner human). The slice does not ship, and release notes do not announce live conversation, until a `Decided:` comment from Stuart exists on #2504.
- **FR-026**: This slice MUST NOT add a semantic end-of-turn model, a word-count barge-in gate, WASAPI communications mode, device pickers, or live mode for any Session other than the Personal Agent.
- **FR-027** (new 2026-12-17, #3015): Every path on which a local conversation fails to start or ends in error (sidecar launch or `live_port` failure, `liveStart` rejected by the sidecar, model or VAD load failure, capture failure, sidecar exit) releases the manager's live hold (`live_holds` back to 0, which re-arms the 120 s idle shutdown of FR-021), closes capture and playback, clears the conversation, and emits the one end event with its `reason`, within the 1 s of SC-007. A `recording-active` refusal (FR-017) only ever reflects a recording that is really running: a dictation stuck at Transcribing clears by spec 155 FR-017's deadline, so it cannot block `voice.liveStart` for good. This extends FR-016; nothing in specs 150's other FR is superseded.

### Key Entities

- **Voice settings** (additions): `voiceLiveEnabled`, `voiceLiveSilenceMs`, `voiceLiveOutput`.
- **Live status** (backend to renderer, the `live` field of `VoiceStatus`, see the contract): `{ active: null | { sessionId, phase, bargeIn }, vad: { model, downloadedBytes, totalBytes } }`.
- **Conversation** (backend): one at a time, keyed by `sessionId`; ends with a `LiveEndReason`.
- **Turn**: `turnId`, start, end, `silenceMs`, `audioMs`, the transcript.
- **Live phase** (renderer, derived): `preparing | listening | hearing | thinking | speaking | ended`, from `voice:liveState`, `voice:turn`, the Session status and `voice:speakState`.
- **Silero manifest**: `src-tauri/src/voice/manifest_vad.json` (URL, bytes, SHA-256) [GAP: URL and hash pinned by T220].

## Success Criteria *(mandatory)*

- **SC-001**: With the models warm, the time from the end of the developer's speech to the message being sent is the silence timer plus at most 1.5 s of transcription for the last segment of a 10 s turn (ADR 0022 RTF 0.56 to 0.81 gives 0.4 to 0.7 s for a 0.5 s tail [INFERENCE]); T210 and T240 record the numbers on #2504.
- **SC-002**: Barge-in latency (end of the 0.3 s qualifying speech to silence at the output) is at most 250 ms in a live check on laptop speakers; the sidecar reports `latencyMs` and T210 records it.
- **SC-003**: On laptop speakers, a 30 s run of agent speech with nobody talking produces zero false interruptions in at least 5 of 5 runs, or the echo-loop guard switches to half-duplex and the conversation says so; the result is recorded on #2504 (T210, T240).
- **SC-004**: No microphone is opened, no sidecar spawned and no model loaded while live conversation is off or no conversation runs (Rust and renderer tests; `getStatus` spawns nothing).
- **SC-005**: Every error code `voice.liveStart` can return has a rendered, announced, actionable message and leaves the text conversation untouched (renderer tests).
- **SC-006**: A turn is never lost, duplicated or reordered: tests with scripted turns (including a 120 s cap, a resume before the timer and two quick turns) show one `chat.send` per non-empty turn, in order.
- **SC-007**: A conversation ends, microphone closed and sidecar idle-shutdown scheduled, within 1 s of each cause in FR-016 (backend tests with a fake clock; live check for the Session stop).
- **SC-008**: `cargo test`, `pnpm test`, typecheck, lint, `check:file-size` pass; the CSP and capability files differ from spec 149's result by nothing (the `sonora` crate adds no capability).
- **SC-009**: CPU and memory of a running conversation are recorded: the VAD adds under 5% of one core on average and under 160 MB working set over spec 149's TTS-loaded figure [INFERENCE from ADR 0024's measurements, not met until T210 records it].
- **SC-010**: Stuart's confirmation of the 0.8 s default, the Speakers default and a barge-in listen on his own speakers exist on #2504 before release.
- **SC-011** (new 2026-12-17, #3015): For each failure exit in FR-027, a backend test with a fake sidecar asserts `live_holds == 0`, no capture open, and that a following `voice.liveStart` is accepted.

## Assumptions

- **A1**: Windows only, as specs 148 and 149.
- **A2**: English speech; no language detection.
- **A3**: Default input and output devices only; no pickers (FR-026).
- **A4**: Specs 148 and 149 land first: the sidecar crate, downloader, manager, `voice-store`, settings pattern, `VoiceModelPanel`, `ComposerVoice`, `useSpokenReplies`, `SpeakingStatus`, clip store and `usePushToTalk` exist. This spec extends them; if a name there changes, update the references here.
- **A5**: The Personal Agent is one Session (`kind === 'personal'`) [VERIFIED: `useAgentOrb.ts:22`]; no multi-Personal-Agent handling.
- **A6**: `sonora` 0.3.0 behaves as its README says (ADR 0024: not run); if it fails T202, the slice ships half-duplex only (clarification 4), which ADR 0024 names as the fallback.
- **A7**: `chat.send` while the Session is working queues as a follow-up [VERIFIED: `session/agent/chat.rs:167-169` sets `followUp` when `working`], which is why FR-012 stops the run first.

## Clarifications

Decided (Skippy, delegated by Stuart 2026-12-05, from the grilled decisions on #2504/#2505 and ADRs 0022 to 0024). Each is also posted as a `Decided:` comment on #2504.

1. **Scope of the Personal Agent.** Decided: Personal Agent only, enforced twice (the renderer never shows or sends the start for another Session; the backend refuses with `not-personal-agent`), as spoken replies.
2. **Where the toggle and controls live.** Decided: own toggle in Settings > Personal Agent (epic grill, #2060 decision 6); Start and End buttons beside the Personal Agent's composer inside `ComposerVoice`; palette actions with no chord (Escape in the composer clears the draft [VERIFIED per spec 149]).
3. **Prerequisites.** Decided: live needs all four of speech-to-text model, speech model, clip, Silero file; the toggle names the missing ones. It does not need the "Spoken replies" toggle on: during a conversation replies speak regardless.
4. **If `sonora` fails.** Decided: T202 is the first lane-A task that touches audio. If `sonora` does not build, sign or cancel echo, the slice ships half-duplex only (ADR 0024 fallback): barge-in by the dictation key, `bargeIn: "key"` always, the "Speakers"/"Headphones" setting still saved; a `Decided:` comment records it and the plan is revised before lanes B and C finish.
5. **Silero file.** Decided: downloaded, not bundled, although ADR 0024 allowed bundling the 644 KB file: the epic grill says weights are never bundled, and the downloader already exists. It is pinned by SHA-256 and re-verified before each conversation; T220 pins the real URL and hash [GAP].
6. **Turn to message.** Decided: the transcript is sent at once with `chat.send`, no review step, because review defeats a hands-free conversation; the composer and its draft are untouched; empty text is dropped. (Push-to-talk keeps its review-then-Enter default from the epic grill.)
7. **Interrupting a running agent.** Decided: a barge-in stops the run (`chat.stop`) before the new message is sent, so the message is not queued behind the old reply (A7); the same applies to speech during "Thinking". This follows other stacks' behaviour of cancelling in-flight work on interruption (ADR 0024 cites Pipecat). The risk, a long tool run aborted by speaking, is accepted and stated in the Settings description of the toggle.
8. **What the agent "heard".** Decided: ADR 0024 asks the app to commit only the text the user heard. OMP owns history and Refract never edits it (Constitution Principle I), so the app records `spokenSentences` in `voice-store`, shows "Interrupted after N of M sentences" in the status, and sends no extra text with the next message. The unheard part stays visible in the transcript.
9. **Phases and announcements.** Decided: Starting, Listening, Hearing you, Thinking, Speaking; "Thinking" runs from the sent message until the first `speakStarted` or the run ending with nothing to say. All are announced once per change except "Hearing you".
10. **Push-to-talk during live.** Decided: refused with `live-active`, except in half-duplex while the agent speaks, where the chord sends `interrupt` and nothing else. The chord's settings and 148's tests are untouched.
11. **Silence timer and output.** Decided: `voiceLiveSilenceMs` 500 to 2000 in 100 steps, default 800; `voiceLiveOutput` `speakers` (default) or `headphones` (ADR 0024). Stuart confirms both defaults before ship (FR-025).
12. **Segment transcription.** Decided: segment-wise as in ADR 0024; one transcription at a time, in order; a segment already transcribed is kept if speech resumes (it belongs to the same turn).
13. **Barge-in timing.** Decided: 0.3 s qualifying speech, 300 ms grace window after `speakStarted` on speakers only, 500 ms pre-roll; T210 measures and may shorten the grace window only if false interruptions stay at zero.
14. **Echo-loop guard.** Decided: two suspect interruptions in a row (the turn transcribes to nothing) switch to half-duplex for the rest of the conversation and are announced.
15. **Idle end.** Decided: 300 s with no speech from either side ends the conversation (`idle-timeout`), so an unattended microphone never stays open. The reply's streaming counts as speech from the agent.
16. **Microphone indicator.** Decided: a permanent "Microphone on" text label with an icon while open (US6); the Windows microphone privacy indicator also shows because the sidecar opens the device.
17. **Turn cap.** Decided: 120 s per turn, then a new turn opens (as push-to-talk's cap).
18. **Sidecar lifetime.** Decided: the sidecar spawns on `liveStart`; the 120 s idle shutdown of spec 148 applies after a conversation ends, never during one.
19. **Models during live.** Decided: `liveStart` loads the recogniser and the VAD in the sidecar; the speech model loads lazily on the first reply as in spec 149, but the host sends `loadTts` first so the first reply is not delayed (T222); memory for all three is recorded by T210.
20. **Downloads.** Decided: the Silero download is `voice.download { model: 'vad' }` through the existing downloader and panel (generalised by props); the existing 148 and 149 panels are unchanged.
21. **Smart Turn, word-count gate, WASAPI communications mode, device pickers.** Decided: out of scope (FR-026, ADR 0024).
22. **Orb.** Decided: no new orb state; the live status carries the phases, as spoken replies did (spec 149, clarification 19).
23. **Voice quality and defaults gate.** Decided: Stuart confirms the 0.8 s timer, the Speakers default and barge-in on his laptop speakers before ship (T242, owner human, `Decided:` comment on #2504). If he rejects the defaults, the setting defaults change in one commit; if barge-in fails on his speakers, half-duplex becomes the default.
24. **Spec numbering.** Decided: this is spec 150 (149 is the highest on `origin/main`; no open PR claims 150).
25. **Branch and PR.** Decided: docs on `docs/2504-live-conversation`; implementation lanes branch from the spec 149 implementation branches and stack with `gh stack`.
26. **Stop versus Session stopped.** Decided: stopping the agent's run (`chat.stop`, which a barge-in itself sends) leaves the conversation running; only the Personal Agent Session itself becoming stopped, archived or deleted ends it (`session-stopped`), because otherwise every barge-in would end the conversation (T223 and T231 test it).
27. **Failure clean-up and a stuck dictation (#3015).** Decided (Stuart's report on #3015, 2026-12-17): Live failed first, then a dictation stuck at Transcribing refused Live with "Finish the recording before starting a Live conversation." Every failure exit releases the hold (FR-027), and the bound on the dictation wait lives in spec 155 FR-017 because it is a dictation fix.

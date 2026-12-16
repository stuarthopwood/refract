# Feature Specification: Voice: Gemini Live conversation for the Personal Agent (#2504, cloud path)

**Feature Branch**: `docs/2504-gemini-live-spec` (docs); implementation lanes stack on it | **Created**: 2026-12-16 | **Status**: Draft (clarified; UI requirements pending, see [Pending](#pending))
**Input**: Issue #2504 (amended and grilled 2026-12-15, decisions 1-7), [ADR 0028](../../docs/adr/0028-gemini-is-a-cloud-voice-provider-with-the-key-held-in-rust.md), [ADR 0024](../../docs/adr/0024-live-turn-taking-uses-silero-vad-and-software-echo-cancellation.md). Builds on [spec 155](../155-gemini-voice-provider-2931/spec.md) (merged, PR #2947): consumes its key store, `resolve_provider`, `voice.gemini.*` IPC, Live model, thinking level and persona settings. [Spec 150](../150-voice-live-conversation-2504/spec.md) (the local, no-key path) stays as it is; this spec adds the cloud path beside it. Siblings: #2932 (spec 156, Dictation and Spoken replies), #2933 (spec 157, Usage recorder).
Tags: **[VERIFIED]** read in this worktree or in the cited Google page; **[INFERENCE]** reasoned, not run; **[DECIDED]** a recorded decision; **[GAP]** unknown that a named task settles.

## Summary

With a Gemini API key set and Live on Gemini, starting Live opens a Gemini Live session (`BidiGenerateContent` WebSocket) from Rust. The user's microphone audio streams to Gemini, Gemini's audio plays through the existing Rust playback path, and Gemini handles turn-taking and barge-in. Gemini hands real work to the Personal Agent through one function, `ask_personal_agent(request)`; the Personal Agent's reply returns as the function result. Both sides of the conversation are written into the Personal Agent transcript as voice turns. The session resumes across connection limits, stays alive through silence, reports usage, and on a failure shows an inline error whose "Use local this time" starts spec 150's local Live for that session only. With no key, nothing in this spec runs.

## User scenarios

### US1 - Talk to Gemini Live (P1)
Given a Gemini key and Live on Gemini, when the user starts Live in the Personal Agent chat, a Live session opens from Rust and the user can speak and hear Gemini reply; Stop closes the session and releases the microphone at once. With no key, no Gemini connection is ever opened.

### US2 - Real work goes to the Personal Agent (P1)
Given the user asks for something that needs tools, memory, repos or approvals, Gemini calls `ask_personal_agent`, Refract sends the request to the Personal Agent as if typed, and the reply comes back to Gemini to speak. A rejected or failed request returns an error result Gemini can say aloud.

### US3 - The conversation is readable afterwards (P1)
User speech and Gemini's spoken answers appear in the Personal Agent transcript, in order, labelled as voice turns, next to the Personal Agent's own replies.

### US4 - Long conversations just work (P1)
A conversation lasting beyond one connection (about 10 minutes) continues across a `goAway` or connection drop with no user-visible break; silence never idles the session out; an idle close or unrecoverable limit ends Live with a notice in the chat.

### US5 - Failures are visible and recoverable (P1)
Missing or invalid key, offline, quota or rate limit show an inline error with "Use local this time", which starts local Live for that session and leaves the saved provider unchanged. A refused custom voice shows a typed inline error, never a silent fallback.

### US6 - Cost is recorded (P2)
Each Live session writes one usage record to the recorder from #2933.

## Requirements

Every FR names its acceptance test file(s) in [tasks.md](tasks.md). Tests are co-located, written first and seen failing; none opens a network connection (a fake transport sits behind the `LiveTransport` trait, a fake `Clock` drives time).

- **FR-001 (provider gate).** Live uses Gemini only when `resolve_provider(Live, local_once)` returns `gemini` (spec 155 FR for D5). No `LiveTransport` or `GeminiClient` is constructed otherwise. With provider `local` or unset-and-no-key, `voice.liveStart` takes spec 150's path unchanged.
- **FR-002 (open and close).** Starting opens exactly one WebSocket to `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent` with the key in the `x-goog-api-key` header only [VERIFIED endpoint; key header: INFERENCE, T303 confirms, else `?key=` is forbidden by FR-016]. The first frame is the setup message; nothing else is sent until `setupComplete`. Stop (or any end cause) closes the socket, stops capture and playback, and releases the microphone within 1 s.
- **FR-003 (setup message).** The setup carries: `model` (`models/` plus the Live model setting, default `gemini-4-live`), `generationConfig.responseModalities: ["AUDIO"]`, `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName` (the Live voice setting), `thinkingConfig.thinkingLevel` (the spec 155 setting), `systemInstruction`, `tools[0].functionDeclarations` (`ask_personal_agent`), `inputAudioTranscription` and `outputAudioTranscription` (both `{}`), `sessionResumption` (with the stored handle on a reconnect), and `contextWindowCompression.slidingWindow` with trigger and target tokens. A pure builder `build_setup(...)` produces it and is tested against a recorded JSON fixture.
- **FR-004 (system instruction).** `systemInstruction` is the persona text from #2931 settings followed by the `ask_personal_agent` tool description, in that order; an empty persona sends the built-in default (a warm, helpful, gender-neutral AI assistant). The persona text is read only from local settings and appears in no shipped default, fixture or log.
- **FR-005 (delegation).** On `toolCall` for `ask_personal_agent`, Refract sends `request` to the Personal Agent session as a normal message (the agent-tools send path), waits for its reply, and answers with `toolResponse` carrying the same `id`. A rejected, failed, timed-out (300 s) or cancelled request returns `{ "error": "<plain text>" }` as the result, never a missing response. `toolCallCancellation` cancels the wait. Unknown function names return an error result. Approvals the Personal Agent raises use the existing approval UI. While the call is pending the model may keep talking ("one moment"): the declaration uses non-blocking behaviour if the API offers it [GAP: T304 confirms against the tool-use page; if not, the session simply waits].
- **FR-006 (transcript).** `inputTranscription` text becomes a `user` voice turn and `outputTranscription` text a `model` voice turn, flushed at `turnComplete` or `interrupted`, in arrival order. Voice turns are stored as a Refract-owned transcript entry kind, never written into the OMP session file (Constitution Principle I); they carry the Live session id and render beside normal messages. Empty text writes nothing.
- **FR-007 (resumption and compression).** `sessionResumption` is always enabled; the latest `sessionResumptionUpdate.newHandle` (when `resumable`) is kept in memory only. On `goAway` the client reconnects with the handle before `timeLeft` ends; on a transport drop (close 1006 or 1011 not caused by quota) it reconnects once per drop with exponential backoff (250 ms, 1 s, 3 s; then ends). Audio captured during the gap (up to 2 s) is buffered and sent after `setupComplete`. Playback never restarts mid-sentence on the user's side [INFERENCE]. Sliding-window compression is in every setup.
- **FR-008 (inactivity).** While the microphone is open the connection never goes 120 s without a client message: capture frames are sent as they arrive; if none was sent for 5 s, a 100 ms silence frame is sent. A fake-clock test advances 10 minutes of silence and asserts no 1008. Protocol Ping/Pong does not count [VERIFIED, close-code table of the Live reference].
- **FR-009 (ends and notices).** An end cause produces exactly one `ended` event with a typed reason: `user`, `idle-timeout` (close 1008 with the inactivity text), `limit` (resumption failed, 1011 with duration or quota text), `error`. `idle-timeout` and `limit` write a notice into the chat (text, not only sound or colour). Close 1000 and 1005 are normal [VERIFIED].
- **FR-010 (failures).** Mapping: no key -> `gemini_missing_key`; HTTP 401/403 on upgrade or close 1008 with a credentials reason -> `gemini_invalid_key`; connect, DNS or timeout failure -> `gemini_offline`; HTTP 429 or close 1011 with `RESOURCE_EXHAUSTED` -> `gemini_rate_limited`; anything else -> `gemini_error`. These reuse spec 155's `GeminiError` codes. Each failure ends the attempt with an event the renderer shows as an inline error with "Use local this time". That action calls `voice.liveStart { sessionId, localOnce: true }`, which starts spec 150's local Live for this session only and never writes the saved provider. There is no silent fallback and no automatic retry loop beyond FR-007.
- **FR-011 (voice).** The voice is a stock Gemini voice chosen in the Live voice picker (Rust setting `voiceLiveVoice`, default `Orus` [DECIDED: the sample's default; stock list comes from the API where possible]). Custom voices on Live are out of scope (Tier 3 and an unproven spike). A defensive typed error exists: close 1007 right after setup maps to `gemini_voice_rejected` with text naming the voice, never a fallback to another voice.
- **FR-012 (usage).** Each session writes one record to the #2933 recorder at end: session id, model, start and end, input and output audio seconds, token counts from `usageMetadata`, end reason. If the recorder is unavailable the session still ends normally. The record never holds transcript text.
- **FR-013 (security).** The key reaches only the WebSocket upgrade header; it never appears in a log, event, error, URL, fixture or `settings.json`. `connect-src` and capabilities are unchanged (traffic is Rust-side). Persona text, transcripts and audio never reach logs; logs hold lengths, timings, close codes and message kinds.
- **FR-014 (local path unchanged).** With no key, or `localOnce`, behaviour is exactly spec 150. `voice.liveStart` gains an optional `localOnce` argument and a `provider` field in `voice:liveState`; nothing else in spec 150's contract changes.
- **FR-015 (one conversation).** Live is one conversation at a time across both paths; the spec 150 refusals (`not-personal-agent`, `recording-active`, `live-active`) apply to the Gemini path in the same order, before any network work.
- **FR-016 (hygiene).** No source file over 600 lines; shared files (`store/settings.rs` known keys, `store/voice.rs`, `ipc/voice.rs`, `src/shared/model.ts`, `VoiceSection.tsx`) change additively only; comments are why-only.

## Success criteria

- **SC-001** Start, then Stop: the fake transport sees one connection, one setup, one close; the fake capture reports released within 1 s (FR-002).
- **SC-002** With no key or `localOnce`, zero `LiveTransport` constructions (FR-001, FR-010, FR-014).
- **SC-003** A fake `toolCall` reaches the Personal Agent sender once and a matching `toolResponse` is sent for success, rejection, failure and timeout (FR-005).
- **SC-004** A scripted conversation produces voice turns in order with roles (FR-006).
- **SC-005** The built setup matches the fixture; the persona is first, the tool description second; empty persona gives the default; no persona text exists in `src-tauri/` or `src/` defaults (FR-003, FR-004).
- **SC-006** A fake `goAway`, a dropped socket and a 1008 inactivity close behave as FR-007 and FR-009 say (FR-007, FR-009).
- **SC-007** Ten fake-clock minutes of silence produce no 1008 (FR-008).
- **SC-008** Each failure class in FR-010 produces its code; "Use local this time" leaves the saved provider unchanged (FR-010).
- **SC-009** One usage record per session (FR-012).
- **SC-010** `pnpm ci:local` passes; `check:file-size` and `check:comment-density` pass; `tauri.conf.json` and capabilities have no diff (FR-013, FR-016).

## Edge cases

- Reconnect with an expired handle (valid 2 hours): treated as `limit` (FR-009).
- Two `toolCall`s in one message: each runs once and gets its own response; at most 3 run concurrently.
- A reply longer than 32 KB is truncated at a sentence boundary before it returns to Gemini [DECIDED; INFERENCE on the model's limit].
- User stops Live while a tool call is pending: the Personal Agent request is not cancelled (it is a normal message); the late reply is discarded for Gemini and still appears in the chat.
- Duplicate session on one handle closes 1008 [VERIFIED]: a reconnect never starts before the old socket reports closed.
- Gemini speaks while the Personal Agent session is stopped or archived: Live ends with `error` and a notice.

## Clarifications

Session 2026-12-16 (the 2026-12-15 grill, decisions 1-7 of the issue, plus the Manager's rulings):

- Q: When does Live use Gemini? -> A: [DECIDED] Only when `resolve_provider(Live)` is `gemini`; no key means spec 150. Reason: ADR 0028, no client without a key.
- Q: How does Gemini do real work? -> A: [DECIDED] One function, `ask_personal_agent(request)`; the reply is the function result. Reason: one narrow, testable bridge; approvals stay in the normal UI.
- Q: Where is the system instruction from? -> A: [DECIDED] Persona setting (empty = built-in default), then the tool description; never in the repo.
- Q: Which model? -> A: [DECIDED] The Live model setting from spec 155, default `gemini-4-live`, listed from the API (`bidiGenerateContent`).
- Q: Custom voices on Live? -> A: [DECIDED] Out of scope: need Paid Tier 3, wait for the spike. A refused voice shows a typed inline error (1007), never a silent fallback. The manual acceptance example in the issue body (`voice_1tonhl8ik79n`) moves to the spike and is not a task here.
- Q: What happens on failure? -> A: [DECIDED] Inline error with "Use local this time" (this session only); no silent fallback.
- Q: Session limits? -> A: [DECIDED] Resumption plus sliding-window compression; `goAway` reconnects; 1008 idle or an unrecoverable limit ends Live with a chat notice; silence frames keep the mic-open connection alive.
- Q: Usage? -> A: [DECIDED] One record per session to the #2933 recorder.
- Q: Which WebSocket crate? -> A: [DECIDED] `tokio-tungstenite` (new dependency; none is in `Cargo.lock`), see plan.md research. Reason: smallest async client that reuses the `rustls` stack already linked for `reqwest`.
- Q: Where do voice turns live? -> A: [DECIDED] A Refract-owned transcript entry kind beside OMP messages, never in the OMP session file.

## Pending

- **UI requirements (FR-U01..)**: pending the Manager's UI decision record (a separate UI ruling). The Live status line, Live voice picker, inline error with "Use local this time", chat notice rendering, voice-turn labelling and accessibility announcements are specified there, not here. Backend contracts above are complete without them; plan.md Lane C and tasks T330-T339 are placeholders marked pending until the record lands.
- Spike items that need Stuart's account, not this spec: custom voice on Live (Tier 3).

# Feature Specification: Voice: Gemini cloud provider foundation (#2931)

**Feature Branch**: `spec/2931-gemini-voice-provider`
**Created**: 2026-12-15
**Status**: Draft (clarified; see [Clarifications](#clarifications))
**Input**: Issue #2931 (grilled 2026-12-15, with the `Decided (Stuart, 2026-12-15)` comment), epic #2505, [ADR 0028](../../docs/adr/0028-gemini-is-a-cloud-voice-provider-with-the-key-held-in-rust.md). Extends [spec 148](../148-voice-push-to-talk-2500/spec.md), [spec 149](../149-voice-spoken-replies-2502/spec.md) and [spec 150](../150-voice-live-conversation-2504/spec.md) without changing their local behaviour. Foundation for #2932 (Dictation and Spoken replies on Gemini), #2504 (Live) and #2933 (Usage).
Tags: **[VERIFIED]** read in this worktree (`origin/main` at spec time); **[INFERENCE]** reasoned, not run; **[DECIDED]** a delegated decision recorded in Clarifications.

## Summary

The user can add a Gemini API key in Settings, then choose Local or Gemini separately for Live, Dictation and Spoken replies, pick a model per mode from what Google reports, set how hard Live thinks, and write an optional voice persona. The key lives in Windows Credential Manager and never reaches the renderer. With no key, nothing changes: everything stays local and no Gemini traffic happens. This slice adds no speech, no WebSocket and no usage records; it stores and validates the choices that #2932, #2504 and #2933 consume.

## User scenarios and testing

### US1 - Add, replace and clear the Gemini key (P1)

The user opens Settings > Voice, types a key into a masked field (optionally revealing it while typing), saves it, and sees "Key set". Later they replace or clear it. The key is never shown back.

**Independent test**: with a fake credential store, set, replace, clear and read the status; serialise every IPC response and `settings.json` and find no key text.

1. Given no key, When the user saves a key, Then status is "set" and the field is empty again.
2. Given a key is set, When the user saves a different key, Then it replaces the old one and status stays "set".
3. Given a key is set, When the user clears it, Then status is "not set"; clearing again is harmless.
4. Given the user types a key, When they use the reveal toggle, Then the text shows while typing, and after saving the field is empty and masked.
5. Given a key is set, Then no screen, log line, IPC response or settings file contains it.

### US2 - Choose Local or Gemini per voice mode (P1)

Live, Dictation and Spoken replies each have a Local or Gemini selector. With no key the Gemini option is disabled with the reason "Add a Gemini API key first". Setting a key switches only modes that have no saved choice to Gemini.

1. Given no key, Then every mode resolves to Local and the Gemini option is disabled with a reason.
2. Given a key and a mode with no saved choice, Then that mode resolves to Gemini.
3. Given a key and a mode the user saved as Local, Then it stays Local after the key is added, replaced or cleared and re-added.
4. Given a mode saved as Gemini and the key is then cleared, Then the saved choice stays, the Settings row says the key is missing, and the next request for that mode fails with a missing-key error (no silent switch to Local).

### US3 - Pick a model per mode (P1)

Each Gemini mode has a model picker listing the models the API reports for that mode, defaulting to the current flagship. Live lists `gemini-4-live` and defaults to it when the API reports it. A newer model appears without a code change.

1. Given a fake model list with an extra newer model, Then the picker shows it.
2. Given Live, Then only models that support `bidiGenerateContent` are listed.
3. Given the list call fails, Then the picker keeps the last known list (or just the saved model) and shows an inline error.
4. Given a saved model the API no longer lists, Then it still shows as selected, marked "no longer listed".

### US4 - Live thinking level (P2)

Live has a thinking level: Minimal, Low, Medium or High, stored locally beside the Live provider and model, default Minimal. #2931 stores and validates it; #2504 consumes it.

1. Given any level is chosen, Then it persists and reloads; an unknown value is rejected.

### US5 - Voice persona (P2)

Settings > Personal Agent has an optional multi-line "Voice persona" field, saved only in local settings. Empty means the built-in default: a warm, helpful, gender-neutral AI assistant.

1. Given the field is empty, Then the stored value is empty and the effective persona is the built-in default.
2. Given text is saved, Then it persists locally and appears in no shipped default or repo file.

### US6 - Privacy notice and visible failures (P1)

While any mode resolves to Gemini, Settings shows a persistent text notice that audio and text for that mode go to Google, with a link to the data-use terms. A missing or invalid key, being offline, or a quota or rate limit shows an inline error with "Use local this time", which makes exactly one request run locally and leaves the saved provider unchanged.

1. Given all modes are Local, Then no notice shows; given one is Gemini, Then it shows.
2. Given each error kind, Then the inline error names it in plain words and offers "Use local this time".
3. Given the user chooses "Use local this time", Then the next request for that mode resolves to Local once, the saved provider is unchanged, and the request after that resolves as before.

### Edge cases

- Offline when saving a key: saving works (it needs no network); the first model list reports offline.
- A key Google rejects: the key stays stored so the user can replace or clear it; the model list reports "invalid key".
- Model list has more than one page: all pages are read, up to a cap of 10 pages.
- A model ID in the list that is not a safe identifier is ignored rather than shown.
- Settings file edited by hand to a Gemini provider with no key: treated as a saved choice; US2 scenario 4 applies.

## Requirements

### Functional requirements

- **FR-001**: The Gemini API key is stored, replaced, cleared and reported through Windows Credential Manager, in Rust. The renderer only ever learns whether a key is set.
- **FR-002**: The key never appears in an IPC response, event, log line, error message, URL, `settings.json` or the renderer's memory after saving. Debug output of the key type is redacted.
- **FR-003**: The Settings key field is masked, has an accessible name, and has a labelled reveal toggle (`aria-pressed`) that applies only while typing. Set, replace and clear are the only actions.
- **FR-004**: Settings keep a provider per mode (`live`, `dictation`, `replies`), each `local`, `gemini` or unset. Unset resolves to Gemini when a key is set and to Local otherwise. A saved choice is never overwritten by adding, replacing or clearing a key.
- **FR-005**: Choosing Gemini for a mode with no key is rejected with `gemini_missing_key`; the UI also disables the option with a reason.
- **FR-006**: A mode that is saved as Gemini with no key does not resolve to Local silently: a request for it fails with `gemini_missing_key`. No Gemini client is constructed when no key is set.
- **FR-007**: The Gemini client lists models with `models.list`, follows `nextPageToken`, and filters per mode: Live by `supportedGenerationMethods` containing `bidiGenerateContent`; Spoken replies by text to speech model IDs; Dictation by the transcription filter in research.md. It sends the key in a request header, never in the URL.
- **FR-008**: Each mode stores an optional model ID. Unset means the mode's flagship: `gemini-4-live` for Live when the API reports it, otherwise the first listed model for the mode.
- **FR-009**: The client returns typed errors: missing key, invalid key (HTTP 401 or 403, or a 400 whose body reports an invalid key), offline, rate limited or quota (HTTP 429), and other (with the HTTP status). Mapping is a pure function covered by unit tests.
- **FR-010**: Live stores a thinking level `minimal`, `low`, `medium` or `high`, default `minimal`, validated on write.
- **FR-011**: A "Voice persona" text, at most 4000 characters after trimming, is stored only in local settings. The shipped default and the repo contain none. Empty means the built-in default.
- **FR-012**: While any mode resolves to Gemini, Settings shows a persistent text privacy notice with a link to the Gemini data-use terms. It is not a tooltip.
- **FR-013**: Every Gemini error shows inline, announced through a polite live region, not by colour alone, with a real "Use local this time" button. Choosing it applies to one request for that mode, then clears, and never changes the saved provider.
- **FR-014**: The CSP `connect-src` stays `'self' ipc: http://ipc.localhost`; no capability changes. All network access is in Rust.
- **FR-015**: The local voice paths of specs 148, 149 and 150 behave exactly as before for every mode that resolves to Local.
- **FR-016**: Every new control uses a shared component from `src/renderer/components/` and follows `docs/design/layout-rules.md` (R1-R10).

### Key entities

See [data-model.md](data-model.md): `VoiceProvider`, `VoiceMode`, `GeminiModel`, `GeminiError`, `ThinkingLevel`, and the settings fields. The IPC shapes are in [contracts/gemini-voice-ipc.md](contracts/gemini-voice-ipc.md).

## Success criteria

- **SC-001**: A user with no key sees no behaviour change and no outbound Gemini request in any voice mode.
- **SC-002**: A user can go from no key to Gemini chosen for a mode, with a model picked, in under one minute using only Settings.
- **SC-003**: A search of serialised IPC responses and `settings.json` for the saved key text finds nothing, in every test state.
- **SC-004**: A model Google adds appears in the picker without a code change (proven with a fake list).
- **SC-005**: Every error kind produces an inline message with "Use local this time" reachable by keyboard.
- **SC-006**: `pnpm ci:local` passes; new files stay under the 600-line cap.

## Assumptions

- [INFERENCE] The Windows Credential Manager entry is created per Windows user and is readable by the app only, as the OS store provides; Refract adds no extra encryption.
- [INFERENCE] A Gemini request for the model list is cheap and free of charge on both tiers.
- Gemini accounts, keys and billing are the user's own; Refract creates none.

## Out of scope

- Any speech, streaming, WebSocket or audio in Rust (#2932, #2504).
- Usage records (#2933).
- Custom voice IDs (`voice_...` in `speechConfig.voiceConfig.voice`); they stay in #2932 and the pending Tier 3 spike. Voice pickers are #2932 and #2504.
- Consuming the thinking level and persona (#2504).
- Changing ADR 0028 (already merged).

## Clarifications

### Session 2026-12-15

Stuart's decisions (comment `Decided (Stuart, 2026-12-15)` on #2931, and grill items 1-7 in the issue body, all final):

- Q: Which model does the Live picker list and default to? → A: The Live picker lists `gemini-4-live`, the default when the API reports it.
- Q: Does Live get a thinking level? → A: Yes: Minimal, Low, Medium or High, stored locally beside the Live provider and model. #2504 consumes it; #2931 stores and validates it.
- Q: Are custom voice IDs in scope? → A: No; they stay in #2932 and the pending Tier 3 spike.

Decided by Skippy, delegated by Stuart (away), each with its reason. Stuart may reverse any of them:

- Q: What does a mode saved as Gemini do when the key is later cleared? → A: [DECIDED] The saved choice is kept and the next request fails with `gemini_missing_key`, shown inline with "Use local this time". Reason: grill item 6 forbids a silent fallback; keeping the choice avoids rewriting a user's choice (FR-004).
- Q: Does saving a key validate it online? → A: [DECIDED] No. Saving needs no network. The first model list reports `gemini_invalid_key` if Google rejects it, and the key stays stored. Reason: works offline, and one fewer path that holds the key in memory.
- Q: Where is the last known model list kept? → A: [DECIDED] In the renderer store, in memory only, per mode. Reason: no persistence is needed and a stale list on disk could hide a retired model.
- Q: How is a persona length bounded? → A: [DECIDED] 4000 characters after trimming. Reason: a system instruction must stay small; a bound keeps settings.json small.
- Q: Wire form of the thinking level? → A: [DECIDED] Lowercase `minimal|low|medium|high`; #2504 maps it to the API's uppercase values. Reason: matches the other lowercase enums in settings.
- Q: How is the Dictation (transcription) model list filtered? → A: [DECIDED] A named filter function in one file, defined in research.md, tested table-driven; confirmed against a recorded real response at the start of #2932. Reason: the issue marks the exact filter [INFERENCE] and the API has no transcription flag.
- Q: How does "Use local this time" work in a slice with no speech? → A: [DECIDED] The shared error notice and a one-shot flag in the renderer store (`localOnce`, per mode) are built here; Rust's provider resolver takes the flag. #2932 and #2504 send it with their requests. Reason: the behaviour is testable now and the consumers need only pass a flag.
- Q: Where do the three provider selectors sit? → A: [DECIDED] Settings > Voice, in a new "Gemini" group below Dictation; the persona is in Settings > Personal Agent as the issue says. Reason: one place for the key, the notice and the selectors keeps the privacy notice adjacent to what causes it.
- Q: Does the thinking level hide when Live is Local? → A: [DECIDED, ui-architect-v3 ruling from the first review gate] No: it always shows, disabled with the note "Available when Live conversation uses Gemini" when Live is not Gemini, and the note is part of the toggle group's description. Reason: a hidden control cannot say why it is missing, and the row would appear and vanish as the provider changes.
- Q: Does an error from a Gemini setting save raise a toast? → A: [DECIDED, ui-architect-v3 ruling] No: errors stay inline in the row that owns the setting (the mode, thinking level or persona row), with "Use local this time" and the model-list error shown only for a mode whose provider is Gemini. Reason: a toast disappears, and the row already shows the state.
- Q: Which HTTP statuses mean an invalid key? → A: [DECIDED] 401 and 403, plus a 400 whose body reports `API_KEY_INVALID` [INFERENCE: from Google's usual response; confirm with a recorded fixture]. Reason: an invalid key is what users hit most.

Parked (not decided; hard to reverse or external): none in this slice. The Tier 3 custom-voice spike and any Google account or billing step stay with Stuart.

### Session 2026-12-17 (#3019)

- Q: Does the resolver rule change? -> A: No. A saved choice stands and an unset mode follows the key. Readiness follows it: Gemini plus a saved key needs no local model, Local needs its verified model, Gemini without a key is not ready. The shared readiness rule and its gates are specified in spec 156 (FR-P1 to FR-P6).

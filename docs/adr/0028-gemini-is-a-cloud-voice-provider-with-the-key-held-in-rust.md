# Gemini is a cloud voice provider, with the API key and the connection held in Rust

Status: Accepted. Date: 2026-12-15. Decider: Stuart (grill-with-docs, 2026-12-15; issues #2931, #2932, #2504 and #2933). Supersedes in part [ADR 0023](0023-spoken-replies-use-pockettts.md), and the "no audio leaves the machine" scope of epic #2505.

Epic #2505 built voice as local-only: speech in and spoken replies run in the `refract-voice` sidecar ([ADR 0022](0022-voice-runs-in-a-sidecar.md), [ADR 0023](0023-spoken-replies-use-pockettts.md)), and the live conversation design ([ADR 0024](0024-live-turn-taking-uses-silero-vad-and-software-echo-cancellation.md), #2504) was local as well. Epic #2505 listed cloud speech as out of scope. On 2026-12-15 Stuart chose to add Google's Gemini as a cloud voice provider, because Gemini Live gives real-time, interruptible conversation that the local stack does not match, and because Gemini voices, including custom ones, sound better than the local default.

**Context:**

- Constitution Principle V (Tauri security baseline) is binding. The CSP in `src-tauri/tauri.conf.json` allows `connect-src 'self' ipc: http://ipc.localhost`, and the renderer must not talk to the network.
- Gemini Live is a stateful WebSocket API ([Live API overview](https://aistudio.google.com/docs/live-api)). The current Live model is `gemini-4-live` ([model page](https://aistudio.google.com/docs/models/gemini-4-live)). Gemini has text to speech models ([speech generation](https://aistudio.google.com/docs/speech-generation)) and transcription models for dictation. Model IDs change often, so the app must not hard-code the only choice.
- Data use depends on the Gemini API tier: on the free tier Google may use content to improve its products, on the paid tier it does not ([terms](https://aistudio.google.com/docs/terms)). The user, not Refract, owns the key and its tier.
- Cost is per audio token and per minute ([pricing](https://aistudio.google.com/docs/pricing)), so the Usage view needs a record of it.
- Custom and replicated voices have tier and consent requirements ([voice replication](https://aistudio.google.com/docs/voice-replication)); Refract does not run that flow.

**Decision:**

- **Gemini is a cloud voice provider, and it is the default for a voice mode when a Gemini API key is set.** With no key, every voice mode stays local, exactly as ADR 0022, ADR 0023 and ADR 0024 describe. Live, Dictation and Spoken replies each choose Local or Gemini independently. Settings shows a plain notice that audio is sent to Google whenever a Gemini provider is active.
- **The key lives in Windows Credential Manager** through the `keyring` crate and never reaches the renderer. Settings has a masked key field: set, replace, clear, never shown back, with a reveal-while-typing toggle and an accessible label.
- **Rust owns the connection.** Rust opens the Gemini WebSocket and the HTTPS calls, and streams audio to and from the renderer over IPC. The CSP gets no `connect-src` change and no new capability.
- **Live delegates to the Personal Agent.** Gemini Live hears and answers in real time. Anything that needs tools, memory, repositories or approvals goes to the Personal Agent through an `ask_personal_agent` function call, and both sides of the voice conversation are written into the Personal Agent transcript. Principle I (OMP owns history) still holds for the agent's own work; the voice turns are a separate transcript entry kind.
- **Models are discovered, not pinned.** Each mode's model picker lists the models the API reports for that mode (Live: those supporting `bidiGenerateContent`; text to speech; transcription) and defaults to the current flagship (`gemini-4-live` for Live), so a newer model needs no code change.
- **Voice persona is a local setting.** An optional "Voice persona" text in Settings > Personal Agent is the Live system instruction, ahead of the `ask_personal_agent` tool description. It lives only in the user's local settings, never in the repository or the shipped defaults. Empty means the built-in default: a warm, helpful, gender-neutral AI assistant.
- **Voices.** Each mode has a voice picker. Gemini offers the stock voices (Live loads its list from the API where possible), plus custom voices the user adds by pasting a Gemini voice ID with a display name. There is no in-app voice replication upload. A custom voice must be verified against Live as well as text to speech [INFERENCE until tested].
- **Failures are visible.** A missing or invalid key, being offline, or a quota or rate limit shows an inline error with a "Use local this time" action. There is no silent fallback to local. Live uses session resumption and context window compression ([session management](https://aistudio.google.com/docs/live-api/session-management)); an idle or limit close ends Live with a notice.
- **Usage.** Rust records each cloud voice session from Gemini's usage metadata into a new `usage.db` table ([ADR 0006](0006-refract-local-usage-database.md) keeps `usage.db` local); the Usage view gets a Voice section (#2933). Local use shows minutes only, with cost 0.

**Alternatives considered:**

- Keep voice local only. Rejected: Stuart wants Gemini Live's real-time conversation and voices, and the local stack stays as the no-key route.
- Connect from the renderer with an ephemeral token. Rejected: it needs a `connect-src` change for Google's host, puts a credential and audio streams in the WebView, and breaks Principle V. Rust holding the key makes ephemeral tokens unnecessary.
- Keep the key in `settings.json` or the OS environment. Rejected: settings files are plain text and easy to attach to a bug report; Credential Manager is the platform store.
- A silent fallback to local when Gemini fails. Rejected: it would change what is sent to Google, and how the user is billed, without telling them.
- Ship a persona or voice as a default. Rejected: a persona is private to the user's local settings.

**Consequences:**

- Audio leaves the machine whenever a Gemini provider is active. The notice in Settings, and Local being the choice when no key is set, are the controls; the Gemini tier (free or paid) decides whether Google may use the content, and Settings links the terms.
- Refract adds a Rust Gemini client module (WebSocket and HTTPS), the `keyring` dependency, a new `usage.db` table, and the Settings and Usage UI. Each lands under #2931, #2932, #2504 and #2933 with unit tests.
- The local stack is not retired: ADR 0022, ADR 0023 (apart from its local-only scope) and ADR 0024 stay in force for the no-key path and for "Use local this time".
- Gemini model IDs, prices and limits change; prices are read from the usage metadata and the cited pricing page, and the app handles unknown models through the API list. Promotional TTS prices double on 2027-01-01 ([pricing](https://aistudio.google.com/docs/pricing)), so cost estimates must not be hard-coded.
- Revisit this ADR if Gemini needs a renderer-side connection, if the `keyring` crate cannot store the key on a supported platform, or if the Live API stops supporting function calls for `ask_personal_agent`.

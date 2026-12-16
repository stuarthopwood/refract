# Research: Voice usage (#2933)

Fetched 2026-12-16 with the `read` tool and `curl`. Anything not confirmed is **[INFERENCE]**.

## Gemini usage metadata field names

Source: https://aistudio.google.com/api-reference/live (the `ai.google.dev` Live reference redirects here) and https://aistudio.google.com/api-reference/generate-content (the `ai.google.dev/api/generate-content` URL redirects here).

- Live server message carries `usageMetadata`: `LiveUsageMetadata` with `promptTokenCount`, `cachedContentTokenCount`, `responseTokenCount`, `toolUsePromptTokenCount`, `thoughtsTokenCount`, `totalTokenCount` and the arrays `promptTokensDetails`, `cacheTokensDetails`, `responseTokensDetails`, `toolUsePromptTokensDetails`, each of `ModalityTokenCount`.
- `ModalityTokenCount` is `{ modality, tokenCount }`. `modality` is one of `MODALITY_UNSPECIFIED`, `TEXT`, `IMAGE`, `VIDEO`, `AUDIO`, `DOCUMENT`.
- `generateContent` responses carry `usageMetadata` with `promptTokenCount`, `candidatesTokenCount`, `totalTokenCount`, `thoughtsTokenCount`, `promptTokensDetails`, `candidatesTokensDetails` of the same `ModalityTokenCount`. [INFERENCE: the generate-content page was read for `ModalityTokenCount` (confirmed) but the `candidatesTokensDetails` spelling was not re-checked on that page; the parser tests must pin it and the first real response verifies it.]
- Mapping used by the helper: input audio tokens = `promptTokensDetails[AUDIO]`; input text = `promptTokensDetails[TEXT]`; output audio = `responseTokensDetails[AUDIO]` (Live) or `candidatesTokensDetails[AUDIO]`; output text = `responseTokensDetails[TEXT]` plus `thoughtsTokenCount` (D10). Missing details arrays give 0 for that modality, never an error.
- Cumulative vs delta: D11 (inference).

## Prices (per 1M tokens, USD, paid tier)

Source: https://aistudio.google.com/docs/pricing (fetched 2026-12-16; the page shows model sections with a promotional rate "through December 31, 2026" and a higher "starting January 1, 2027").

| Model id | Input | Output | Effective |
|---|---|---|---|
| `gemini-4-live` | text 0.75; audio 3.00 (or 0.005/min); image/video 1.00 | text 4.50 (incl. thinking); audio 12.00 (or 0.018/min) | stated without a date change |
| `gemini-transcribe-1` | audio 1.25 (or 0.0019/min) | text 7.50 | stated without a date change |
| `gemini-3.8-flash-tts` | text 0.50 | audio 9.00 | through 2026-12-31 |
| `gemini-3.8-flash-tts` | text 1.00 | audio 18.00 | from 2027-01-01 |
| `gemini-3.8-flash-lite-tts` | text 0.50 | audio 6.00 | through 2026-12-31 |
| `gemini-3.8-flash-lite-tts` | text 1.00 | audio 12.00 | from 2027-01-01 |

Notes:
- The TTS sections list several price blocks per model (lower ones at 0.25/4.50 and higher at 0.90/16.20 for Flash TTS). **[INFERENCE]** The first block is the standard paid rate and the others are batch or priority tiers; the page text read did not label them. The table uses the first block; confirm the tier labels when implementing T-tasks.
- `gemini-3.1-flash-tts-preview` and `gemini-2.5-*-tts` rows exist on the page; they are not in the table because #2932 has not chosen them. The table is keyed by model id, so adding a row is a one-line change; any model not in the table prices as unknown (`NULL`).
- Per-minute figures are Google's own estimates (25 audio tokens per second, per the Transcribe note); the table stores per-token rates only and uses `audio_seconds` for display, not for cost.
- Live `gemini-4-live` thinking tokens are billed at the output text rate ("Output price (including thinking tokens)").

## Worked examples (used as unit-test fixtures)

- Live, `gemini-4-live`: input audio 30,000, output audio 12,000, input text 2,000, output text 1,000 gives 0.09 + 0.144 + 0.0015 + 0.0045 = **0.24 USD**.
- Dictation, `gemini-transcribe-1`: input audio 1,500, output text 200 gives 0.001875 + 0.0015 = **0.003375 USD**.
- Replies, `gemini-3.8-flash-tts` on 2026-12-20: input text 200, output audio 10,000 gives 0.0001 + 0.09 = **0.0901 USD**; on 2027-01-02: 0.0002 + 0.18 = **0.1802 USD**.
- Unknown model `gemini-x-unlisted`: cost `NULL`.

## Decisions

- **D1 Storage unit**: seconds as REAL, tokens as INTEGER, cost as REAL USD; rounding only at display.
- **D2 Price lookup**: sorted by `effective_from` date per model; the row in force on the use date wins; no row means unknown.
- **D3 Writer**: reuse the `usage-ingest` thread and its channel; add one `Msg` variant carrying a `VoiceUsageOp`; reads use `open_reader` as existing queries do.
- **D4 Where the upsert key lives**: `start` allocates the row id synchronously from a counter seeded by `MAX(id)`, or returns it via a reply channel. [INFERENCE: pick the reply channel during implementation; it keeps ids authoritative.]

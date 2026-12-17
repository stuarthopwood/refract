# Data model: Voice usage (#2933)

## Table `voice_usage` (migration 7 to 8)

| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PRIMARY KEY | row id returned by `start` |
| `started_at_ms` | INTEGER NOT NULL | from the injected `Clock` |
| `mode` | TEXT NOT NULL | CHECK in (`live`, `dictation`, `replies`) |
| `provider` | TEXT NOT NULL | CHECK in (`gemini`, `local`) |
| `model` | TEXT NOT NULL | model id, or `local` model label; never a voice ID |
| `audio_seconds` | REAL NOT NULL DEFAULT 0 | |
| `input_audio_tokens` | INTEGER NOT NULL DEFAULT 0 | |
| `output_audio_tokens` | INTEGER NOT NULL DEFAULT 0 | |
| `input_text_tokens` | INTEGER NOT NULL DEFAULT 0 | |
| `output_text_tokens` | INTEGER NOT NULL DEFAULT 0 | includes thought tokens (D10) |
| `est_cost_usd` | REAL | NULL means unknown, never 0 for an unknown model; local rows store 0 |
| `price_date` | TEXT | effective-from date of the price row used; NULL for local and unknown |
| `end_reason` | TEXT NOT NULL | CHECK in (`normal`, `idle_close`, `limit`, `error`); `open` rows use `error` after D6 close |

Index: `voice_usage_started` on `started_at_ms`.

This column list is the privacy allow-list (FR-010): no audio, transcript, voice ID, key or prompt text column exists.

## Rust types (`usage/voice_recorder.rs`)

- `VoiceMode { Live, Dictation, Replies }`, `VoiceProvider { Gemini, Local }`, `EndReason { Normal, IdleClose, Limit, Error }`.
- `VoiceCounts { input_audio, output_audio, input_text, output_text: u64 }`.
- `trait Clock { fn now_ms(&self) -> i64; }` with a `FakeClock` in tests.
- `PriceRow { model, effective_from: &str, input_text, input_audio, output_text, output_audio: f64 /* USD per 1M tokens */ }`.

## IPC shapes

See [contracts/voice-usage-ipc.md](contracts/voice-usage-ipc.md). Cost fields are `number | null` in TypeScript; `null` renders "Unknown".

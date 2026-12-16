# Data model: Gemini Dictation and Spoken replies (#2932)

## Settings (flat in `Settings`, additive; file `store/voice_gemini_voices.rs`)

| Key | Type | Default | Validation |
| --- | --- | --- | --- |
| `voiceGeminiCustomVoices` | array of `{ id, displayName }` | `[]` | at most 20; `id` matches `^voice_[A-Za-z0-9]{1,64}$`; `displayName` trimmed, 1 to 60 chars, no control characters, unique case-insensitively; ids unique |
| `voiceRepliesGeminiVoice` | string, absent when unset | absent | a prebuilt voice name (`^[A-Za-z0-9_-]{1,64}$`) or the `id` of a saved custom voice |

The shipped defaults hold neither key's data (an empty list, no voice). No example ID is anywhere in the defaults, fixtures or source (FR-V6). Removing the selected custom voice clears `voiceRepliesGeminiVoice` in the same write. #2931's provider and model keys are reused unchanged.

## Rust types (`src-tauri/src/voice/gemini/`)

- `CustomVoice { id, display_name }` (serde camelCase); `VoiceId` newtype with `parse(&str) -> Result<VoiceId, VoiceIdError>` (`Malformed`, `Stateless`).
- `PrebuiltVoice { id, display_name, descriptor: Option<String> }`.
- `AudioClip { samples_pcm16: Vec<i16>, sample_rate: u32 }` with `seconds()`, `to_wav()`; `decode_audio(mime, bytes) -> Result<AudioClip, GeminiError>` (WAV or L16).
- `CallUsage { mode, model, audio_seconds: f64, prompt_tokens: Option<u64>, output_tokens: Option<u64>, total_tokens: Option<u64> }`: plain data parsed from the response and returned on each successful speech or transcription result. It is not a recorder interface; the recorder API is #2933's (`usage/voice_recorder.rs`) and is wired per the pairwise rule in spec Clarifications.
- `trait SpeechTransport` (synthesize one sentence), `trait TranscribeTransport` (transcribe one clip), `trait VoicesTransport` (list prebuilt, get one); production `reqwest` implementations share #2931's client settings (15 s connect, no redirects, error bodies capped, key in header only).
- `GeminiError` gains `CustomVoiceUnavailable` (wire code `gemini_custom_voice_unavailable`).

## Sidecar protocol additions (`refract-voice/src/protocol.rs`)

- `Command::Start` gains `capture: CaptureMode` (`transcribe` default, `audio`).
- `Command::PlayAudio { id, reply_id, index, sample_rate, seq, last, pcm }` (PCM16 mono base64, at most 24 KiB of PCM per line).
- `Event::AudioChunk { id, seq, pcm }`, `Event::AudioEnd { id, seconds }`.
- `PROTOCOL_VERSION` 3; `MIN_PROTOCOL_VERSION` 1.

## State

- Dictation: `Idle -> Recording(buffer) -> Uploading -> Done | Failed`; the buffer exists only in `Recording` and `Uploading` and is dropped on every exit.
- Replies: per reply `{ generation, next_to_play, in_flight <= 2, pending: BTreeMap<index, AudioClip> }`, dropped on stop, error or finish.
- Local-once: renderer-held one-shot flag per mode, never persisted.

## Events (host to renderer)

`voice-gemini-error { mode: "dictation" | "replies", code, message, replyId?, text? }`. `message` is plain English with no key, URL or body. Existing `voice-transcript`, `speak-started`, `speak-done` events are unchanged.

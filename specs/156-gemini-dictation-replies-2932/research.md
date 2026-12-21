# Research: Gemini Dictation and Spoken replies (#2932)

Tags as in spec.md. Everything marked [INFERENCE] is resolved by a recorded, key-free fixture in T300 before the code that depends on it.

## D1 Playback of cloud audio [DECIDED]

Decode in the app, feed the sidecar. **[VERIFIED]** `speak.rs` owns the queue, `speakStarted` and `speakDone`; `playback.rs` owns the output ring and `clear`. A second player in the app would need its own device, its own stop and its own barge-in. Chosen: a new sidecar command `PlayAudio { id, reply_id, index, sample_rate, seq, last, pcm }` (PCM16 mono, base64) that enqueues a pre-synthesised sentence into the same queue, where `Speak` enqueues text to synthesise. `SpeakStop` already clears both. The 64 KiB line cap (`MAX_LINE_BYTES`) means a sentence is sent as chunks of at most 24 KiB of PCM (about 32 KiB base64); the sidecar assembles a sentence until `last`. A sentence over 60 seconds of audio is refused (`gemini_error`). Protocol: additive, `PROTOCOL_VERSION` 3, `MIN_PROTOCOL_VERSION` stays 1; the host refuses the Gemini path with a typed error when the sidecar reports a version below 3 (a stale sidecar), so an old sidecar never silently ignores `PlayAudio`.

## D2 Dictation capture [DECIDED]

`Start` gains an optional `capture` field: `transcribe` (default, today's behaviour) or `audio`. In `audio` mode the sidecar skips the recogniser, resamples to 16 kHz mono as the local path already does (`resample.rs`) and emits `AudioChunk { id, seq, pcm }` (PCM16, base64, at most 24 KiB per line) and, after `Stop`, `AudioEnd { id, seconds }`. `Level` and capture errors are unchanged. The host buffers chunks (cap 300 s, 9.6 MB), encodes WAV on `AudioEnd`, and the clip lives only in the one request's scope. [INFERENCE] 9.6 MB is inside the inline-audio request limit; T300 confirms and, if not, the clip cap drops to what fits.

## D3 Models [DECIDED]

#2931's `models_for_mode` already filters by capability. Add `FLAGSHIPS` entries for Dictation (`gemini-transcribe-1`) and Replies (`gemini-3.8-flash-tts`); they apply only if the API list contains them, else the first listed model. T300 checks both against a real `models.list` page shape (fixture) and that `gemini-transcribe-1` lists `generateContent` (otherwise the Dictation filter in `models.rs` needs a method rule; the issue says verify before wiring defaults).

## D4 Wire shapes [INFERENCE until T300]

- **TTS request**: `POST /v1beta/models/{model}:generateContent`, `contents` with the sentence, `generationConfig.responseModalities: ["AUDIO"]`, `generationConfig.speechConfig.voiceConfig` selecting the voice (prebuilt name or custom `voice_...` ID in the field the voice replication guide names). Response: `candidates[0].content.parts[0].inlineData { mimeType, data }` base64; the 3.8 models return a WAV, older ones L16 PCM at 24 kHz with the rate in the MIME type. The decoder handles both and rejects anything else.
- **Transcription request**: `generateContent` with an instruction part and an `inlineData` audio/wav part; text in `candidates[0].content.parts[*].text`.
- **Usage**: `usageMetadata { promptTokenCount, candidatesTokenCount, totalTokenCount }`, each optional.
- **Voices**: `GET /v1beta/voices?filter=type=prebuilt` (name, display name and a description field, pagination like `models.list`) and `GET /v1beta/voices/{id}` (404 for unknown). The key stays in `x-goog-api-key` only, as in #2931; redirects are never followed.
- **Custom voice refused on a low tier**: the status and body are recorded in T300 to define `gemini_custom_voice_unavailable`; until then it is the only part of the error map without a ground-truth shape.

## D5 Request cancellation

Each reply holds a generation counter and a `CancellationToken`-style abort handle (the existing `tokio` stack, no new crate). Stop increments the counter and aborts in-flight requests; a late response checks the counter before touching the sidecar. Tests drive this with a fake `SpeechTransport` that completes on a gate.

## D6 Ordering

A small reorder buffer keyed by sentence index holds finished audio until its predecessors have been sent, then flushes in order. At most two requests are in flight; a third waits. [INFERENCE] two is enough to hide latency without tripping per-minute rate limits; it is one constant.

## D7 Usage recording

No recorder on `origin/main`. Decided (Director, 2026-12-16): #2933 owns the recorder API in `src-tauri/src/usage/voice_recorder.rs`, and spec 156 adds no recorder interface, stub, no-op call or usage type. Reconciled 2026-12-16: each speech or transcription result carries the model, audio seconds and the raw `usageMetadata` value, which the wiring feeds to #2933's `parse_usage_metadata` and `VoiceUsageRecorder::record`; a failed call records `EndReason::Error`. The wiring is pairwise with #2933: whichever merges second wires the Gemini Dictation and Spoken-reply calls (T329), and #2932 never wires Live.

## D8 Where the settings live

New child module `store/voice_gemini_voices.rs` (`voiceGeminiCustomVoices`; it also hosts the one-shot `voiceRepliesGeminiVoice` migration into `voiceLiveVoice` and `voiceLiveFallbackVoice` since 2026-12-21, #3046), registered with one line in `voice.rs` `owns()` and one in `Settings`, so the shared files change additively beside the Live and Usage lanes.

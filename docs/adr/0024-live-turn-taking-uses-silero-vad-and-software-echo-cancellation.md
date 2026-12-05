# Live turn-taking uses Silero VAD, a silence timer and software echo cancellation

Status: Accepted. Date: 2026-12-05. Decider: Stuart (issue #2503 grill, 2026-12-01); the choice follows from the measurements below and was made without Stuart present (see Gaps). Measurements: issue #2503.

Epic #2505 adds a live conversation mode for the Personal Agent: the user speaks, Refract detects the end of the turn, the agent replies aloud, and the user can interrupt (barge in). This ADR picks the turn detector, the echo-cancellation route and the barge-in rule for the live-mode slice. It builds on [ADR 0022](0022-voice-runs-in-a-sidecar.md) (the `refract-voice` sidecar, sherpa-onnx, `cpal`, two threads, below-normal priority) and [ADR 0023](0023-spoken-replies-use-pockettts.md) (PocketTTS through sherpa-onnx).

**Context:**

- The sidecar already captures the microphone with `cpal` and transcribes with Parakeet, which runs per speech segment, not as a stream (real-time factor 0.56 to 0.81 in ADR 0022). The turn detector must therefore run beside Parakeet and add little CPU and memory.
- While PocketTTS plays, the microphone hears the speakers. Without echo cancellation, a voice activity detector (VAD) would take the agent's own voice for a user interruption.
- The issue named Kyutai (a model with a built-in semantic VAD) as the alternative to a plain VAD.

**Decision:**

- **Turn detector: Silero VAD through sherpa-onnx**, in the existing sidecar. The sidecar ends a turn when Silero reports no speech for a configurable silence timer. The default is 0.8 s and the Settings range is 0.5 s to 2.0 s. The VAD model is 644 KB and the sidecar bundles it, because it is small enough to ship with the sidecar. Download it with the speech model if the build process prefers, and pin it by SHA-256 either way.
- **TEN VAD is rejected.** It held a "speech" state through silence under white noise (see the table), so it is less safe than Silero.
- **A semantic end-of-turn gate is not in the first live-mode slice.** Pipecat Smart Turn v3.2 is the candidate (see the measurements). It stays a later option because it adds a second model, a Rust port of its feature extractor and about 160 ms per decision, and it was measured on one clip only.
- **Kyutai STT is rejected for live mode.** Its semantic VAD only exists inside `kyutai/stt-1b-en_fr`, a roughly 1B-parameter speech-to-text model. Adopting it would replace Parakeet (ADR 0022), not sit beside it. Its weights are about 2 GB, and its published throughput figures are for GPU or Apple silicon, not CPU.
- **Echo cancellation: software AEC3 inside the sidecar, with a render reference.** Use the `sonora` crate (a pure-Rust port of WebRTC AEC3, BSD-3-Clause). The sidecar owns both the microphone stream and the PocketTTS playback stream, so it feeds the audio it plays to the canceller as the reference signal. Run the canceller only while PocketTTS plays.
- **Speakers and headphones:** the Settings page offers "Headphones" and "Speakers". With headphones the sidecar skips echo cancellation and the barge-in grace window. The default is "Speakers", because it is the safe choice.
- **WASAPI communications mode is not used in the first slice.** The effect chain depends on the PC's driver, and `cpal` does not expose the stream category (see Echo cancellation options). It stays a possible extra.
- **Barge-in rule:** while the agent speaks, the sidecar treats a Silero speech segment on the echo-cancelled signal that lasts at least 0.3 s as an interruption. Then it:
  1. returns 0 from the sherpa-onnx generation callback, which stops generation;
  2. flushes the `cpal` playback buffer, so sound stops within one buffer;
  3. starts a normal turn from that speech;
  4. tells the app which sentences were fully played, so the app commits only the text the user heard.
- **No minimum-word gate in the first slice.** An earlier plan was to confirm an interruption with Parakeet. Parakeet is not a streaming recognizer here, so it cannot confirm within 0.3 s. Slice authors may add a word-count gate if a streaming recognizer joins the sidecar.
- **Fallback if AEC3 fails the speaker test:** half-duplex. The sidecar ignores the microphone while PocketTTS plays, and the user interrupts with the push-to-talk key (issue #2500).
- **Accessibility:** the app shows listening, thinking and speaking states visually and announces each change in a polite live region. A state never appears only as sound.
- **IPC:** add `turn` (`start`, `end`, `silenceMs`) and `interrupted` (`spokenSentences`) messages from sidecar to app, and a `mode` command (`headphones` or `speakers`, `silenceMs`) from app to sidecar, with a contract version bump per ADR 0022.

**Measurements** (Core Ultra 5 235U, 12 cores, 15.4 GB RAM, Windows 11; sherpa-onnx 2.0.3 and onnxruntime 1.32 Python wheels; one thread for the VAD, two for Smart Turn; no cargo; the machine was busy with other work, so treat times as pessimistic).

Clip: Alba MacKenna `casual.wav` from the Kinder World set (CC BY 4.0), 9.98 s, the same stand-in clip as ADR 0023. A small streaming recognizer read it as short phrases ("how can I help", "need anything", "not right now", "sorry I can't", "maybe later", "I'm afraid not", "I couldn't", "I can't"). Its natural gaps are 0.28 s to 0.34 s. The "pauses" variant inserts extra silence at four gaps (+0.4, +0.7, +1.0 and +1.5 s), which gives gaps of 0.28, 0.32, 0.32, 0.34, 0.62, 0.94, 1.16 and 1.74 s and a clip of 17.08 s. Noise variants add white noise at 20 dB and 10 dB, or brown noise at 10 dB, to the "pauses" clip. The clip has no ground-truth turn labels, so a "false cut-off" below means a split at a gap in this clip.

End-of-turn latency is the delay from the last speech to the turn-end event. Silero's latency is the silence timer plus 28 ms to 196 ms.

| Clip | Silence timer (s) | Silero segments | Silero false cut-offs | Silero latency (s) | TEN segments | TEN false cut-offs | TEN latency (s) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Natural | 0.2 | 10 | 9 | 0.25 | 4 | 3 | 0.22 |
| Natural | 0.3 | 3 | 2 | 0.35 | 1 | 0 | 0.32 |
| Natural | 0.5 | 1 | 0 | 0.54 | 1 | 0 | 0.52 |
| Natural | 0.8 | 1 | 0 | 0.83 | 1 | 0 | 0.81 |
| Natural | 1.0 | 1 | 0 | 1.05 | 1 | 0 | 1.02 |
| Natural | 2.0 | 1 | 0 | 2.04 | 1 | 0 | 2.01 |
| Pauses | 0.2 | 10 | 9 | 0.40 | 8 | 7 | 0.24 |
| Pauses | 0.5 | 5 | 4 | 0.68 | 4 | 3 | 0.54 |
| Pauses | 0.8 | 4 | 3 | 0.97 | 3 | 2 | 0.83 |
| Pauses | 1.0 | 3 | 2 | 1.20 | 3 | 2 | 1.04 |
| Pauses | 1.5 | 2 | 1 | 1.68 | 2 | 1 | 1.53 |
| Pauses | 2.0 | 1 | 0 | 2.19 | 1 | 0 | 2.03 |

- **Pauses clip, noise:** with white noise at 20 dB, Silero gave the same cut-offs as the clean clip from 0.5 s up, and 7 against 9 (0.2 s) and 7 against 6 (0.3 s) below that. At 10 dB white noise, Silero gave 6 false cut-offs at 0.2 to 0.5 s and 3 at 0.8 s. TEN VAD stayed in the "speech" state through silences under white noise: its end-of-turn latency came out negative (for example -3.46 s at a 1.0 s timer, 10 dB) or missing (`None` at 2.0 s, 10 dB), which means the event fired before the last speech ended or never fired. Brown noise at 10 dB gave no more than one cut-off more than the clean clip for either model.
- **Cost (VAD):** about 0.1 ms to 0.8 ms per 32 ms chunk (p50) and 0.4 ms to 8 ms (p99). CPU time was 0.09 s to 0.42 s for a 13.5 s or 17.1 s clip, which is under 2.5% of one core on average. Peak working set was about 138 MB to 151 MB, against a 116 MB baseline for Python plus sherpa-onnx. The Silero model file is 644 KB and the TEN VAD file is 332 KB.
- **Smart Turn v3.2** (Pipecat, BSD-2-Clause, Whisper-Tiny encoder, int8 ONNX, 8.7 MB): the ONNX call took about 78 ms (p50) and 98 ms (p99) on two threads. The Hugging Face feature extractor added about 84 ms, so about 160 ms per decision. The Python process peaked at about 205 MB. The score is the probability that the turn is complete after the given silence:

| Gap in clip (s) | Silence heard (s) | p(turn complete) |
| --- | --- | --- |
| 0.62 | 0.2 | 0.91 |
| 0.62 | 0.5 | 0.98 |
| 0.94 | 0.2 | 0.74 |
| 0.94 | 0.5 | 0.89 |
| 1.16 | 0.5 | 0.94 |
| 1.74 | 0.5 | 0.91 |
| 0.28 | 0.2 | 0.58 |
| 0.32 | 0.2 | 0.16 |
| 0.34 | 0.2 | 0.48 |
| 0.32 (last natural gap) | 0.2 | 0.07 |
| End of clip | 0.2, 0.5, 1.0 | 0.007 to 0.01 |

  The score separated the longer gaps (0.89 to 0.98 at 0.5 s) from the short ones (0.07 to 0.58 at 0.2 s) better than a bare timer, with one exception: the score at the end of the clip was near zero. The clip stops at exactly 10 s, so the last "I can't" may be cut off; I did not verify that. My own first feature implementation was wrong (about 2 off the Hugging Face extractor), so use the reference extractor when porting.

**Echo cancellation options** (primary sources; I did not run any of them):

- **WASAPI communications mode** [VERIFIED]: an app opts in with `IAudioClient2::SetClientProperties` and `AudioCategory_Communications`. The effects are defined by the OEM driver per signal-processing mode ([Microsoft Learn](https://learn.microsoft.com/en-us/windows-hardware/drivers/audio/audio-signal-processing-modes)), and raw capture must carry no echo control. So a PC may or may not apply echo cancellation [INFERENCE]. On Windows 11 build 22621 and later, `IAcousticEchoCancellationControl::SetEchoCancellationRenderEndpoint` names the render device used as the reference; Chromium uses it ([source](https://chromium.googlesource.com/chromium/src/+/master/media/audio/win/audio_low_latency_input_win.cc)). `cpal` 0.19.0's WASAPI backend uses `IAudioClient` and its source files contain no `SetClientProperties` or `AudioCategory` [VERIFIED by search], so using this route needs the `windows` crate directly.
- **`sonora` 0.3.0** ([crates.io](https://crates.io/crates/sonora), published 2026-11-07): a pure-Rust port of WebRTC AEC3, noise suppression and AGC2 from WebRTC M145, with a `karaoke` microphone-loopback example. It needs no C++ build. It is new (about 1.7 million downloads recorded on crates.io), and I did not run it.
- **`webrtc-audio-processing` 2.1.0** ([crates.io](https://crates.io/crates/webrtc-audio-processing)): wraps the C++ library, so the build needs a C++ toolchain on Windows [INFERENCE].
- **`speexdsp` 0.1.2** ([crates.io](https://crates.io/crates/speexdsp)): bindings to the Speex echo canceller, last published 2022-04-28. It is a lower-quality fallback only [INFERENCE].
- **Barge-in handling in other stacks:** Pipecat stops the bot's audio and cancels in-flight work when the user speaks ([docs](https://docs.pipecat.ai/pipecat/fundamentals/interruptions)). LiveKit has an adaptive interruption model that tells backchannels ("uh-huh") from real interruptions ([docs](https://docs.livekit.io/agents/logic/turns/adaptive-interruption-handling/)). The sherpa-onnx C API stops TTS generation when the callback returns 0 ([`c-api.h`](https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/master/sherpa-onnx/c-api/c-api.h)) [VERIFIED].

**Considered options:**

- **Kyutai STT semantic VAD.** Rejected: see the decision. A CPU run was not possible within the 1 GB download budget.
- **TEN VAD.** Rejected: unstable under white noise.
- **Smart Turn v3.2 now.** Deferred: promising on one clip, but it needs a Rust feature port and more measurement.
- **WASAPI communications mode as the primary AEC.** Rejected: driver-dependent, and not reachable through `cpal`.
- **Half-duplex only (no barge-in except the key).** Kept as the fallback, not the first choice, because the issue asks for spoken interruption.

**Consequences:**

- A 0.8 s timer adds about 0.83 s to every reply, on top of transcription (5.6 s to 8.1 s for a 10 s turn in ADR 0022) and PocketTTS first audio (about 0.65 s in ADR 0023). Live mode will feel slow until transcription is faster [INFERENCE]. Slice authors should transcribe the segment while the timer runs, and discard it if speech resumes.
- A talker who pauses longer than the timer gets cut off. The user setting, up to 2.0 s, is the remedy until a semantic gate exists.
- The sidecar gains one more model (Silero) and the `sonora` crate. Slice 2 of live mode must confirm that `sonora` builds and signs with the existing sidecar pipeline.

**Gaps** (not measured, and for the live-mode slice to check):

- Only one 10 s clip and one synthetic pauses variant were used, with no human ground truth and no talker who really hesitates. Test with a real microphone and a pause-heavy talker before tuning the default timer.
- `sonora` was not run. Test it with speakers and a microphone on a laptop: echo leak into the VAD, the delay between the playback buffer and the reference signal, and CPU cost while PocketTTS plays.
- Smart Turn was measured with the Python feature extractor. The Rust port, its CPU time and its behaviour at the true end of a turn are unmeasured.
- Kyutai was not run, so no CPU latency or memory figure exists for it.
- Barge-in latency (speech start to silence) was not measured; it depends on the `cpal` buffer size.
- The decision was made without Stuart present, as ADR 0023 was. Stuart should confirm the default timer (0.8 s) and the "Speakers" default.
- The evidence scripts and raw tables were kept in a temporary folder, `%TEMP%\scratch\spike2503\evidence`, which Windows can clear. The tables above hold the numbers a reader needs.

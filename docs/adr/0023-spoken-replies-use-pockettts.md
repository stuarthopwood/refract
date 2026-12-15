# Spoken replies use PocketTTS through sherpa-onnx

Status: Accepted. Superseded in part by [ADR 0028](0028-gemini-is-a-cloud-voice-provider-with-the-key-held-in-rust.md): the local-only scope no longer holds for users who set a Gemini API key; the PocketTTS decision stands for the no-key path. Date: 2026-12-05. Decider: Stuart (issue #2501 grill, 2026-12-01); the choice follows from the measurements below and was made without Stuart present (see Gaps). Measurements: issue #2501.

Epic #2505 adds spoken replies for the Personal Agent. The grill fixed the candidates as PocketTTS and Phonon 31m, to be judged with the user's own reference clip. Phonon 40m is excluded because its weights are CC BY-NC 4.0. This ADR picks the model for the spoken-replies slice (#2502) and records what the spike did not settle.

**Context:**

- [ADR 0022](0022-voice-runs-in-a-sidecar.md) runs speech in a `refract-voice` sidecar on sherpa-onnx, with two threads, below-normal priority and idle exit. It left the text-to-speech runtime open.
- The user's own voice is the point of the bake-off, so the model must clone a voice from a short reference clip on the user's machine. Refract never bundles or ships the clip.

**Decision:**

- **Model: PocketTTS** (Kyutai, int8 ONNX export from the sherpa-onnx `tts-models` release `sherpa-onnx-pocket-tts-int8-2026-01-26`).
- **Engine: sherpa-onnx**, in the same `refract-voice` sidecar. sherpa-onnx has a native PocketTTS model type with streaming callbacks and a reference-audio field, so the sidecar needs no second engine.
- **Voice cloning:** the user picks a reference clip in the Personal Agent companion Settings. The sidecar encodes up to 10 seconds of it locally. The clip never leaves the machine and is not copied into the repository or the installer.
- **Why not Phonon 31m:** it is faster and smaller, but the released checkpoint has no speaker encoder, so it cannot clone a voice locally. Its cloning route uploads the clip to the Gradium cloud API and needs an API key. That breaks the local-first rule and the "user's own reference clip" requirement. It also has no sherpa-onnx support, so it would add a second engine to the sidecar.
- **Run settings:** `--num-threads=2` and 2 sampling steps. More threads and more steps were slower on this machine (see the table).
- **Streaming:** play audio chunks as the sherpa-onnx callback delivers them. Split the reply into sentences so the first sentence starts before the rest is generated.
- **Download on first enable, never bundled.** Pin the model by SHA-256, as ADR 0022 does for speech-to-text.

**Measured numbers** (Core Ultra 5 235U, 12 cores, 15.4 GB RAM, Windows 11; sherpa-onnx 2.0.3 Python wheel for PocketTTS, `ptts` 0.8.1 for Phonon 31m; 5 runs per text, medians; the machine was busy at 27% to 83% CPU, so treat times as pessimistic). The 2-sentence reply was 114 characters and the 6-sentence reply 328 characters. PocketTTS cloned the stand-in clip described below; Phonon used its bundled default voice.

| Model | Threads | Steps | First audio, 2 sentences (s) | First audio, 6 sentences (s) | RTF, 2 sentences | RTF, 6 sentences | Load (s) | Peak working set | Peak private |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PocketTTS | 2 | 2 | 0.65 | 0.71 | 0.50 | 0.53 | 1.0 | 622 MB | 1,055 MB |
| PocketTTS | 4 | 2 | 0.96 | 0.87 | 0.68 | 0.73 | 3.0 | 622 MB | 1,056 MB |
| PocketTTS | 2 | 5 | 0.98 | 0.83 | 0.68 | 0.68 | 2.0 | 620 MB | 1,054 MB |
| Phonon 31m | 2 | n/a | 0.06 | 0.08 | 0.25 | 0.25 | 0.13 | 290 MB | 704 MB |
| Phonon 31m | 4 | n/a | 0.04 | 0.06 | 0.18 | 0.21 | 0.11 | 358 MB | 775 MB |

- RTF is generation time divided by audio length, so lower is better. Both models run faster than real time on two threads, so a spoken reply never stalls once playback starts.
- PocketTTS first audio of about 0.65 to 0.7 seconds on two threads includes encoding the 10-second reference clip on every call, because the sherpa-onnx API does not cache the voice [INFERENCE from the API]. An exported voice embedding would remove that cost; it was not tested.
- Working set after load: 337 MB for PocketTTS and 143 MB for Phonon 31m. Both figures include about 30 to 40 MB of Python.
- PocketTTS speaks faster for the same text: 4.2 s of audio for the 2-sentence reply against 6.5 s for Phonon, so RTF is relative to each model's own pace.
- Together with ADR 0022's speech-to-text figures (852 MB working set), a loaded PocketTTS adds about 340 MB resident. [INFERENCE] The sidecar should load text-to-speech only when spoken replies are on, and unload both models on the idle timer.

**Candidate facts:**

| | PocketTTS | Phonon 31m |
| --- | --- | --- |
| Weights licence | CC BY 4.0 (Kyutai); ONNX export code Apache-2.0 | Apache 2.0; runtime MIT OR Apache-2.0 |
| Size on disk | 198 MB of models (98 MB download) | 64.5 MB q8 weights plus 0.5 MB voice and tokenizer |
| Streams audio | Yes, through the callback | Yes |
| Local voice cloning | Yes, from up to 10 s of audio | No; cloud API only |
| Runs on sherpa-onnx | Yes | No (no Phonon model type found) |

**Model download plan:**

- **Source:** `https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2`, 98,337,865 bytes, SHA-256 `f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293`. The release asset is a tarball, so the app needs a bzip2 and tar extractor, or slice #2502 should mirror the files individually.
- **Files after extraction** (198.3 MB):

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `lm_main.int8.onnx` | 76,341,079 | `bfc0c7e7e3d72864fa3bb2ee499f62f21ddc1474b885f5f3ca570f8be73e787e` |
| `encoder.onnx` | 72,713,165 | `e8f2f6d301ffb96e398b138a7dc6d3038622d236044636b73d920bab85890260` |
| `decoder.int8.onnx` | 22,693,618 | `12b0857402d31aead94df19d6783b4350d1f740e811f3a3202c70ad89ae11eea` |
| `text_conditioner.onnx` | 16,388,343 | `0b84e837d7bfaf2c896627b03e3f080320309f37f4fc7df7698c644f7ba5e6b1` |
| `lm_flow.int8.onnx` | 9,962,530 | `8d627d235c44a597da908e1085ebe241cbbe358964c502c5a5063d18851a5529` |
| `token_scores.json` | 123,616 | `5be2f278caf9b9800741f0fd82bff677f4943ec764c356f907213434b622d958` |
| `vocab.json` | 69,478 | `6fb646346cf931016f70c4921aab0900ce7a304b893cb02135c74e294abfea01` |
| `LICENSE` | 18,655 | `fe7b4ce83b8381cc5b216bbb4af73c570688d1b819c73bbaed8ca401f4677cd6` |

- **Credit:** About shows "PocketTTS by Kyutai, CC BY 4.0", with a link to the licence and a note that the weights were converted to ONNX. The app keeps the archive's `LICENSE` and `README.md` next to the weights.
- **Procedure and location:** the same as ADR 0022: manifest of path, size and SHA-256, `.part` files, atomic rename, app data folder. Check free space for about 300 MB.

**IPC contract:** if text-to-speech runs in `refract-voice`, bump the contract to version 2 and add `speak` (`text`, `voiceClip`), `speakStop`, `audio` (PCM chunk, sample rate) and `speakDone`. Slice #2502 designs the exact messages. The PocketTTS sample rate is read from the generated audio, not assumed.

**Considered options:**

- **Phonon 31m.** Rejected: no local voice cloning and no sherpa-onnx support, as above. Revisit if Gradium releases a speaker encoder; the model is about 2 times faster and half the memory, with first audio under 0.1 second.
- **Phonon 40m.** Not evaluated: CC BY-NC 4.0 forbids commercial use.
- **The `pocket-tts` Python or Rust binary.** Not used: it would add a second runtime beside sherpa-onnx for no gain.

**Consequences:**

- The Personal Agent companion Settings needs a reference-clip picker. Refract never bundles a voice in the installer. Cloning a person's voice needs that person's consent; the picker explains this.
- Default voice (decided 2026-12-06, Stuart): users with no clip hear Alba MacKenna's `casual.wav` from `kyutai/tts-voices` (CC BY 4.0, the stand-in clip below). It is a download, not a bundle: it is fetched with the model on first enable into the app data folder, pinned to commit `323332d33f997de8394f24a193e1a76df720e01a` and checked against its SHA-256. A user clip wins. About credits it beside PocketTTS.
- First audio under one second on two threads is within a natural pause for a chat reply, but RTF 0.5 to 0.7 on a busy machine leaves little headroom while speech-to-text is also running.

**Gaps:**

- **Voice quality is not judged.** Stuart's own reference clip was not available, and the stand-in clip was Alba MacKenna's `casual.wav` (Kinder World, CC BY 4.0, from `huggingface.co/kyutai/tts-voices`, SHA-256 `46264e83cb99115c3d210260e029117566d9c64f20266d10daa78107759ede3e`). Phonon could not be compared on a cloned voice at all. Stuart must listen to PocketTTS output cloned from his own clip before slice #2502 relies on this choice. The spike stored the WAVs in scratch only.
- Measured with the sherpa-onnx 2.0.3 Python wheel, not the C API from the sidecar. The C API header on master has the PocketTTS config and the generation-config reference-audio fields [VERIFIED]; the 2.0.3 DLL's behaviour through the C API is not tested.
- Update 2026-12-06: Stuart waived the own-clip audition; the slice ships with the stand-in clip as the default voice (see Consequences).
- Not measured: cold-disk load, a quiet machine, an exported voice embedding, voice quality at 2 versus 5 steps, long replies over 6 sentences, running speech-to-text and text-to-speech at the same time, and playback routing (`cpal` output in the sidecar versus the WebView).
- The 4-thread and 5-step rows were measured under heavier background load than the 2-thread row, so their gap is partly noise. The ranking of Phonon over PocketTTS on speed and memory holds in every run.

# Local speech-to-text runs in a sidecar that captures the microphone itself

Status: Accepted. Date: 2026-12-05. Decider: Stuart (issue #2499 grill, 2026-12-01). Measurements: issue #2499.

Epic #2505 adds push-to-talk speech input to every **Session** composer. This ADR picks the runtime, the microphone capture route and the model download plan for the first slice, and fixes the IPC contract that later slices use.

**Context:**

- The speech-to-text model is Fluid Speech Pro (Parakeet TDT 0.6B, int8, CC BY 4.0). The int8 set is about 801 MB on disk.
- `src-tauri/tauri.conf.json` has no `media-src` in the CSP, no `externalBin`, and nothing in the app calls `getUserMedia`. Constitution Principle V requires a restrictive CSP and minimal capabilities.
- On a 10-second clip, the model loads in 2.6 to 3.6 seconds and then holds about 852 MB of working set. A fault in that code must not take down the Tauri backend, which also owns every agent PTY.

**Decision:**

- **Sidecar, not in-process.** A separate executable, `refract-voice`, runs the model. Tauri bundles it through `bundle.externalBin`. The Rust backend spawns it with `std::process::Command`, so the renderer gets no plugin API and no new capability.
- **Engine: sherpa-onnx.** The sidecar loads the sherpa-onnx C API (`sherpa-onnx-c-api.dll` and its `onnxruntime.dll`) from its own directory, and decodes with `model_type = nemo_transducer`. This is the only engine measured in the spike, and it avoids a hand-written TDT decoder. Choose the `ort` crate instead only if slice 2 cannot sign or size the sherpa-onnx build.
- **Capture in the sidecar with `cpal`.** `cpal` 0.18.2 uses WASAPI shared mode with `AUTOCONVERTPCM`, so Windows converts the stream to the requested format. The WebView never sees the microphone. Audio does not cross the IPC: the sidecar records, transcribes and returns text.
- **Run quietly.** Spawn with `BELOW_NORMAL_PRIORITY_CLASS` (`creation_flags(0x0000_4000)`) and `--num-threads=2`.
- **Unload when idle.** The app sends `shutdown` after 120 seconds with no recording, and respawns the sidecar on the next key-down. Loading overlaps with the user speaking, so the 2.6 to 3.6 second load is mostly hidden. The sidecar also exits when its stdin closes, so it never outlives the app.
- **CSP: no change.** Nothing needs `media-src` or `getUserMedia`. If a later slice plays spoken replies through `<audio src="blob:">` in the WebView, that slice adds `media-src 'self' blob:`. Playing audio from the sidecar needs no CSP change.
- **Download on first enable, never bundled.** The model downloads from Hugging Face when the developer first turns on voice input.

**Measured numbers** (Core Ultra 5 235U, 12 cores, 15.4 GB RAM, Windows 11, sherpa-onnx v2.0.3 CLI, 10.035-second clip, correct transcript on every run; the machine was busy with other work, so treat the times as pessimistic):

| Threads | Priority | Load (s) | Inference (s) | Real-time factor | Peak working set | Peak private | CPU seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | normal | 3.56 | 8.12 | 0.81 | 851 MB | 236 MB | 11.5 |
| 2 | normal | 3.07 | 6.34 | 0.63 | 851 MB | 236 MB | 18.8 |
| 4 | normal | 2.57 | 7.72 | 0.77 | 852 MB | 237 MB | 33.2 |
| 4 | below normal | 3.50 | 5.91 | 0.59 | 852 MB | 236 MB | 32.8 |
| 6 | normal | 3.30 | 5.61 | 0.56 | 853 MB | 238 MB | 45.3 |

- Two threads give nearly the latency of six for about 40% of the CPU time, so the sidecar defaults to two.
- Below-normal priority showed no measurable slowdown.
- About 615 MB of the working set is the memory-mapped model, which Windows can reclaim. Private memory is about 237 MB.
- `onnxruntime.dll` is 17.1 MB.
- A real-time factor of 0.56 to 0.81 means a 10-second dictation waits 5.6 to 8.1 seconds after release. Slice 2 must measure on a quiet machine and, if a 10-second clip still takes more than 5 seconds, transcribe finished speech segments while the key is held so that only the last segment waits.

**Model download plan:**

- **Source:** `https://huggingface.co/FluidVoice-Labs/fluid-speech-pro-onnx/resolve/fa588e9f87f1b9ad0ca2e2d8f7eaf84dc3803581/<file>`. Pin the commit, never `main`.
- **Files and SHA-256** (int8 set, 800.9 MB in total; `Accept-Ranges: bytes` is present, so downloads can resume):

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `encoder-model.int8.onnx.data` | 745,971,712 | `d2f8bfbb1fa399f207cde85aa3fabee0d67f6730cb31cbf31832c10de69f9c3c` |
| `decoder.int8.onnx.data` | 47,251,456 | `632c3cbf59d3e52d2f7f4dda3bf8e28c045f7a3bb3dbef0f44529ba63926efaa` |
| `joiner.int8.onnx.data` | 6,564,352 | `7473427ab99417fae8cf7025ba11507cb5dcc223194bae2f79064dde0936d0af` |
| `encoder-model.int8.onnx` | 955,592 | `07ad77459bd3bb165c2c53e978ed1dfd64c6e129b18af2ec5ee38343be1d4451` |
| `decoder.int8.onnx` | 4,797 | `0bd3e225124a8a90373e500f62516270fd85fdf42237aa569489b232d21cac08` |
| `joiner.int8.onnx` | 2,754 | `c0e995b659ed5e15fc0c38408ee56cd9a03e6d3329f304c32b9d5017c8cdd381` |
| `vocab.txt` | 93,939 | `d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d` |
| `config.json` | 98 | `21565538716b1cb134a096e3df9fa3f27f0470bc09c596d9faa578dc27d945d5` |

- **Procedure:** the repository holds a manifest of path, size and SHA-256. The app checks for at least 1 GB of free space, downloads each file to `<name>.part` with a `Range` header, verifies the SHA-256, then renames atomically. A mismatch deletes the file and reports `model_corrupt`.
- **Where:** the app data folder, outside the install directory.
- **Credit:** About shows the NOTICE text: "Fluid Speech Pro by FluidVoice. Built on NVIDIA Parakeet TDT 0.6B v3 and Moondream Parakeet Ultra." The app keeps the model's `LICENSE` and `NOTICE` files next to the weights.

**IPC contract (version 1):** newline-delimited UTF-8 JSON on the sidecar's stdin and stdout. Logs go to stderr. Every command carries `v` and a numeric `id`.

| Direction | Message | Fields |
| --- | --- | --- |
| App to sidecar | `load` | `modelDir`, `threads` |
| App to sidecar | `start` | `deviceId` (optional) |
| App to sidecar | `stop` | none; ends capture and transcribes |
| App to sidecar | `cancel` | none; discards the capture |
| App to sidecar | `devices` | none |
| App to sidecar | `shutdown` | none |
| Sidecar to app | `ready` | `loadMs` |
| Sidecar to app | `level` | `rms`, about 10 per second while recording |
| Sidecar to app | `transcript` | `id`, `text`, `audioMs`, `inferMs` |
| Sidecar to app | `devices` | `list` |
| Sidecar to app | `error` | `id` (optional), `code`, `message` |

The `error` codes are `model_missing`, `model_corrupt`, `mic_unavailable`, `mic_disconnected`, `mic_silent`, `busy` and `internal`. The renderer shows each state in a polite live region.

**Considered options:**

- In-process `ort` or sherpa-onnx in the Tauri backend. Rejected: an out-of-memory error or access violation in the 750 MB encoder would kill the backend and every agent PTY, and the pyke prebuilt binaries need an x86-64-v3 CPU.
- Microphone through WebView2 `getUserMedia`. Rejected as the primary route: it needs the permission handler and a secure context. wry 0.57.0 shows WebView2's own prompt unless the app handles the request, and a stored "deny" in the WebView2 profile fails with no prompt (Hermes-CN-Desktop issue #630). Keep it only as a fallback.
- Bundle the model. Rejected: it adds about 801 MB to every installer.

**Consequences:**

- The release build signs the sidecar and its DLLs through the existing `signCommand` overlay, because the Tauri bundler signs `externalBin` and resource `.exe` and `.dll` files. The updater still pins only the setup executable's signer. Slice 2 confirms the signature with `Get-AuthenticodeSignature` on an installed build.
- With the Windows setting "Let desktop apps access your microphone" off, a `cpal` WASAPI stream may open and deliver silence; this is untested. A WebView2 permission check cannot detect that setting either (Firefox bug 2079282 shows the same gap in WebRTC). The sidecar reports `mic_silent` when a recording holds only zero samples for one second. The `cpal` WASAPI backend has no `PermissionDenied` mapping, so an access error arrives as a generic "Failed to initialize audio client" message.
- Not measured, and for slice 2 to check:
  - the 60-second clip, a cold-disk model load and idle memory of a loaded model;
  - the `cpal` toggle-off behaviour on a clean profile, device unplug, and 16 kHz capture;
  - the x86-64-v3 floor of the sherpa-onnx `onnxruntime.dll`, and whether the sidecar installs next to the main executable;
  - download resume after a kill mid-file, and proxy behaviour;
  - whether `Builder::on_permission_request` needs Tauri's `unstable` feature, and whether `getUserMedia` works on `http://tauri.localhost`.
- The text-to-speech runtime is a separate decision from the PocketTTS and Phonon 31m bake-off. If it runs in this sidecar, add the commands to the contract with a version bump.

# Implementation Plan: Voice: push-to-talk speech input in the composer (#2500)

**Branch**: `feat/2500-push-to-talk` | **Date**: 2026-12-05 | **Spec**: [spec.md](./spec.md)
**Input**: spec 148 (clarified), [ADR 0022](../../docs/adr/0022-voice-runs-in-a-sidecar.md). Citations are as read in this worktree (`origin/main` at `c87592a24`); "new" means not yet existing; **INFERENCE** marks anything not read; **GAP** marks an unknown a named task settles.

## Summary

A `refract-voice` sidecar (Rust crate, sherpa-onnx C API loaded at run time, `cpal` capture, two threads, below-normal priority) speaks the ADR 0022 IPC v1 over stdin and stdout. The Tauri backend gains a `voice` module (manifest, resumable verified downloader, sidecar client, recording manager, settings, IPC). The renderer gains a push-to-talk hook, a composer mic button with a listening state, a polite live region, transcript delivery, and a Settings > Voice section. The CSP and capabilities do not change.

Work splits into three lanes that can run separately (see [tasks.md](./tasks.md)): **A** the sidecar crate, **B** backend and packaging, **C** renderer. Lane C starts as soon as [contracts/voice-ipc.md](./contracts/voice-ipc.md) is agreed (it is, here) and tests against a fake bridge; lane B starts after lane A's T002 (protocol types).

## Verified facts (read in this worktree)

- No voice code exists. `src-tauri/tauri.conf.json` has no `externalBin` and the CSP has no `media-src` (ADR 0022 context, **VERIFIED** by the ADR author on the same commit).
- `src-tauri/Cargo.toml`: package `refract-tauri` 0.77.0, lib `refract_tauri_lib`, `tauri-build = 2.7.2` in `[build-dependencies]`, Windows crate features include `Win32_*`. Whether a `[workspace]` table exists is **GAP** (T001 reads it; the sidecar crate is added to a workspace if one exists, else a two-member workspace is introduced).
- `tauri-build` 2.7.2 `copy_binaries` (`lib.rs:140-185`): each `externalBin` entry `binaries/refract-voice` resolves to `binaries/refract-voice-<target triple>.exe` and is copied beside the app binary with the triple stripped; it errors if a sidecar shares the Cargo package name (`refract-tauri`; no clash). A missing file fails the build, so every dev and CI build must produce the binary first (T017, T018).
- Spawn precedent: `creation_flags(CREATE_NO_WINDOW)` with `kill_on_drop(true)` at `github/cli.rs:411`, `git/git.rs:154`, `updates/dependency_install_http.rs:219` (an existing HTTP download helper to reuse, **INFERENCE** as to its API; T011 reads it). `shell/alarm_toast.rs:16` resolves a file next to `current_exe()`.
- IPC pattern: request names in `src/shared/ipc.ts` (`SETTINGS_SET_*: 'settings.setX'` at `:410-452`), modules in `src-tauri/src/ipc/mod.rs:18-68`, bridge `src/renderer/tauri-bridge/index.ts`, setting group `store/settings/<name>.rs` with `KEY`, `parse`, `write` (`store/settings.rs:131-134,180-188,286-287,367-368,418-419,525-527` for `idle_stop`).
- Settings sections: flat `SETTINGS_SECTIONS` array in `src/renderer/features/settings/SettingsNav.tsx` with `{ id, label, icon }` (lucide icons), ids typed by `SettingsSectionId` in `../../state/view-store`.
- Composer: `MessageInput.tsx` handles Escape at `:517`, `:559` and `:571` (draft clear via `composerEscapeClear.ts`, which skips when `event.defaultPrevented`); `useReadoutCard.ts:100-106` is the precedent for a capture-phase window Escape listener that calls `stopPropagation`. Drafts live in `useDraftStore` keyed by session id (`MessageInput.tsx:161`).
- Chords: `chordMatches(event, chord)` and `chordText` in `features/palette/actionRegistry.ts`; `PaletteAction` has `chord`, `when()`, `run()`; `KeyboardShortcutsDialog.tsx:35` lists chords by group. `useChordDispatcher.test.ts` shows dispatcher tests.
- Live regions: `<div aria-live="polite" className="sr-only">` in `App.tsx:173,178` and `ProgressStrip.tsx:149`; `announceAttachment` is the composer's announce port.
- Test style: colocated `*.test.ts(x)` run by vitest; React components asserted through server-rendered HTML (`AskFormFooter.test.ts`); pure functions get table tests.
- Size caps: AGENTS.md "Testing" and `check:file-size` (600 lines per file). `MessageInput.tsx` is large, so all new composer logic lives in new files and `MessageInput.tsx` gains only a mount and a callback (**INFERENCE**: current line count not read; T023 reads it).

## Design

1. **Crate layout.** `src-tauri/refract-voice/` is a package with `src/lib.rs` (the IPC v1 protocol types and codec, no heavy deps) and `src/main.rs` (the sidecar). The backend depends on the library by path, so both ends share one set of types and the codec has one test suite. Binary name `refract-voice`; installed as `refract-voice.exe` next to the app.
2. **Engine.** sherpa-onnx is loaded through `libloading` with a hand-written minimal binding (`SherpaOnnxCreateOfflineRecognizer`, create stream, accept waveform, decode, get result, destroy) from `sherpa-onnx-c-api.dll` in the sidecar's own directory, `model_type = nemo_transducer`, `num_threads` from `--num-threads` (default 2) (ADR 0022). The recogniser sits behind a `Recognizer` trait so every other module tests against a fake. Runtime load keeps the sidecar buildable and testable without the DLLs. Switch to the `ort` crate only if T007 finds the build cannot be signed or sized (ADR 0022).
3. **Capture.** `cpal` default input device, shared mode, converted to mono f32 at 16 kHz in a pure resampler. Audio is buffered in memory in the sidecar and never crosses the IPC. A `start` that arrives before `ready` is accepted; the buffer waits and is transcribed after load. A one-second all-zero window raises `mic_silent`; a stream error raises `mic_disconnected`; a device open failure raises `mic_unavailable`.
4. **Sidecar loop.** One command at a time: `load`, `start`, `stop`, `cancel`, `devices`, `shutdown`; `busy` for `start` during a recording; exit when stdin closes. Every reply echoes `id`. `level` is emitted about ten times a second while recording and ignored by the app in this slice.
5. **Segmenting (conditional).** If T007's quiet-machine measurement of a 10-second clip is over 5 s, T006 adds a pause-based segmenter (RMS under a threshold for 600 ms closes a segment) that transcribes closed segments while recording, so `stop` only waits for the last. Otherwise T006 is closed as "not needed, number recorded on #2500".
6. **Backend client.** `voice/sidecar.rs` is generic over async reader and writer (tests use in-memory duplex pipes and a scripted fake), correlates by `id`, maps `error` codes to a `VoiceError` enum, and turns EOF into `internal`. A thin spawner wraps `tokio::process::Command` with `BELOW_NORMAL_PRIORITY_CLASS | CREATE_NO_WINDOW` (`0x0000_4000 | 0x0800_0000`), `kill_on_drop(true)`, `--num-threads=2`.
7. **Recording manager.** `voice/manager.rs` owns one `Option<ActiveRecording { session_id, started_at }>`, spawns the sidecar lazily on `startRecording`, sends `load` then `start` back to back, enforces the 120 s cap and the 300 ms minimum (a stop under 300 ms returns a `too-short` outcome and sends `cancel`), emits events, and runs a 120 s idle timer that sends `shutdown` (reset on every start). Time uses `tokio::time` so tests pause the clock. `std::process` exit hook or Tauri `RunEvent::Exit` closes stdin.
8. **Downloader.** `voice/manifest.json` (compiled in with `include_str!`) lists relative path, bytes and SHA-256 for the ADR files and the pinned base URL (commit `fa588e9f87f1b9ad0ca2e2d8f7eaf84dc3803581`). `voice/download.rs`: free-space check (1 GB), per-file `.part` with `Range` resume, streaming SHA-256, rename on match, delete on mismatch (`model_corrupt`), cancel flag, progress events no faster than twice a second. Destination `<app data>/voice/fluid-speech-pro/`. LICENSE and NOTICE: **GAP**, T010 checks whether the pinned commit holds them; if so they join the manifest, if not the app writes the NOTICE text from an embedded constant next to the weights and links the licence URL.
9. **Settings.** `store/voice.rs` (`voiceInputEnabled`, `voicePushToTalkKey`, `voiceSendOnRelease`, defaults false, `"Ctrl+Shift+Space"`, false) following `idle_stop`. The chord validator (Rust) requires at least one of Ctrl, Alt, Shift or Meta plus one non-modifier key and rejects Escape, Enter, Tab, Space alone.
10. **Renderer.** `voice-store` holds backend status and events. `usePushToTalk` (mounted once in the app shell, so the chord works in every Session) turns key and pointer events into `startRecording(sessionId)` and `stopRecording`/`cancelRecording`; the focused Session is read from the existing view store. `ComposerVoice` renders the mic button and the listening, transcribing and error states beside the composer. `deliverTranscript` writes to the originating Session's draft through `insertAtCaret` and, when "Send on release" is on, calls the same send function Enter uses.
11. **Escape.** While `recording` is true, `usePushToTalk` registers a capture-phase window `keydown` for Escape that calls `preventDefault` and `stopPropagation`, cancels, and unregisters when the recording ends. Idle Escape never reaches it.
12. **Accessibility.** Mic button is an `IconButton` (label = tooltip = `aria-label` "Dictate", `Kbd` with the chord, at least 24 px, `aria-pressed` while recording). Listening state is text plus icon; the pulse stops under `prefers-reduced-motion` and the Reduce motion setting (`settings.setReduceMotion` exists). One `role="status"` polite region per composer announces state changes; elapsed time is announced only on entry. Errors sit beside the mic button, focus stays put.
13. **Packaging.** `tauri.conf.json` `bundle.externalBin = ["binaries/refract-voice"]` and the sherpa-onnx DLLs as resources placed beside the executable (**GAP**: the resource target layout that lands next to the installed exe; T017 proves it on an installer build, ADR 0022 lists this as unmeasured). `scripts/fetch-voice-binaries.mjs` downloads the sherpa-onnx v2.0.3 DLLs by pinned URL and SHA-256 (hashes taken from the downloaded files in T018, recorded in the script), `pnpm voice:build` builds the sidecar and places it under `src-tauri/binaries/`. CI (`ci-local.yml`, `release.yml`) runs it before the Tauri build; the existing `signCommand` overlay signs the sidecar and DLLs.

## Constitution check

- **I OMP is the engine**: not touched.
- **V Tauri security baseline**: no CSP change, no new capability or plugin, no WebView media permission; the sidecar is spawned by the Rust backend with `std`/`tokio` `Command`, not a plugin scope. A test pins this (T017). PASS.
- **Testing and size gates**: every task names its tests; new files stay under 600 lines. PASS.
- **Design checklist** (UI, items 1-6): one primary button per section (Download is primary in the model panel, Remove is destructive and last); icon-only mic button uses `IconButton`; Voice section header via `ScreenHeader`/`PanelHeader` pattern of sibling sections; 4/8 grid; semantic tokens, contrast in every preset (listening state uses text plus icon). PASS, re-checked in T023 and T026.

## Risks

- **Latency**: RTF 0.56-0.81 measured on a busy machine; FR-016 and T006 cover it.
- **sherpa-onnx DLL signing, size and CPU floor (x86-64-v3)**: ADR 0022 lists these as unmeasured; T007 and T017 settle them before the lanes merge. If unsignable, fall back to `ort` (a new ADR amendment, not part of this plan).
- **Windows privacy setting**: `cpal` may open and deliver silence (ADR 0022); handled by `mic_silent` and the message.
- **Shared cargo cache**: lanes A and B run cargo; run one cargo lane at a time. Lane C never needs cargo.
- **`MessageInput.tsx` size**: mitigated by new files (design 10).
- **Download size**: 801 MB on first enable; resume and cancel mandatory, never auto-start.

## Project structure

### Documentation (this feature)

```text
specs/148-voice-push-to-talk-2500/
├── spec.md
├── plan.md
├── tasks.md
├── analysis.md
└── contracts/voice-ipc.md
```

### Source code (new unless noted)

```text
src-tauri/
├── Cargo.toml                         # workspace member added (T001)
├── tauri.conf.json                    # externalBin, DLL resources (T017); CSP unchanged
├── binaries/                          # build output, git-ignored
├── refract-voice/
│   ├── Cargo.toml
│   └── src/{lib.rs, protocol.rs, main.rs, engine.rs, capture.rs, resample.rs, silence.rs, session.rs, segment.rs}
└── src/
    ├── voice/{mod.rs, manifest.rs, manifest.json, download.rs, sidecar.rs, manager.rs, error.rs}
    ├── store/voice.rs                 # + store/settings.rs wiring
    └── ipc/{voice.rs, settings_voice.rs}   # + ipc/mod.rs registration
src/
├── shared/ipc.ts                      # voice request names, events, wire types
└── renderer/
    ├── tauri-bridge/index.ts          # window.refract.voice
    ├── state/voice-store.ts
    └── features/
        ├── voice/{usePushToTalk.ts, pushToTalkMachine.ts, cleanTranscript.ts, insertAtCaret.ts,
        │          deliverTranscript.ts, voiceMessages.ts, ComposerVoice.tsx, MicButton.tsx, ListeningStatus.tsx}
        ├── settings/{VoiceSection.tsx, VoiceModelPanel.tsx, ChordField.tsx}   # + SettingsNav.tsx
        └── chat/MessageInput.tsx      # mount ComposerVoice only
scripts/fetch-voice-binaries.mjs
.github/workflows/{ci-local.yml, release.yml}   # build and fetch steps
```

**Structure Decision**: a library+binary sidecar package inside `src-tauri` so the protocol is shared, a `voice` backend module beside existing modules, and one `features/voice` folder in the renderer.

## Complexity

No constitution violation. Two additions need a reviewer's eye: a second Cargo package (the sidecar, required by ADR 0022) and one new native dependency family (`cpal`, `libloading`, and the sherpa-onnx DLLs fetched at build time, not vendored).

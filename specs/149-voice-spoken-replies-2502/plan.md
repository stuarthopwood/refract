# Implementation Plan: Voice: spoken replies for the Personal Agent (#2502)

**Branch**: `feat/2502-spoken-replies` | **Date**: 2026-12-05 | **Spec**: [spec.md](./spec.md)
**Input**: spec 149 (clarified), [contracts/voice-ipc-v2.md](./contracts/voice-ipc-v2.md), [ADR 0022](../../docs/adr/0022-voice-runs-in-a-sidecar.md), [ADR 0023](../../docs/adr/0023-spoken-replies-use-pockettts.md), [ADR 0024](../../docs/adr/0024-live-turn-taking-uses-silero-vad-and-software-echo-cancellation.md) (barge-in boundary only). Citations are as read in this worktree (`origin/main` at `3c7a64b29`). **"New" means not yet existing; "148" means the code spec 148 adds, which is not on `origin/main` yet (its branches are `feat/2500-*`); INFERENCE marks anything not read; GAP marks an unknown a named task settles.**

## Summary

Spoken replies extend the spec 148 voice stack; they add no second sidecar, downloader or settings pattern. The `refract-voice` sidecar (148, lane A) gains a text-to-speech engine (sherpa-onnx PocketTTS through the same dynamically loaded C API), a `cpal` output stream and protocol v2 (`loadTts`, `speak`, `speakStop`). The Tauri backend (148, lane B) gains a TTS manifest, a tarball downloader, a clip store, a `voice.speak` family of requests and two settings. The renderer gains a pure `toSpeakable` and sentence splitter, a hook that watches the Personal Agent's transcript, a Speaking status with a Stop button beside the Personal Agent's composer, a palette action, and a "Spoken replies" group in Settings > Personal Agent. The CSP and capabilities do not change.

## Technical Context

- **Language**: Rust (sidecar, backend), TypeScript and React (renderer), as 148.
- **Reply source** [VERIFIED]: `TranscriptItem` `{ kind: 'assistant-text'; id; text; streaming }` (`src/shared/model.ts:411`); `useTranscriptStore.bySession[sessionId].items` with a `generation` that increments on `reset` (`state/transcript-store.ts:14-51`); the Personal Agent Session is found by `usePersonalAgentSession` and `kind === 'personal'` (`features/personal-agent/useAgentOrb.ts:22-39`).
- **Settings precedent** [VERIFIED]: the Personal Agent orb settings in `store/settings_personal_agent_orb.rs`, `ipc/settings_personal_agent_orb.rs` and `features/settings/PersonalAgentSection.tsx`; 148's `store/voice.rs` extends the `idle_stop` pattern. New settings go beside 148's.
- **Composer mount** [VERIFIED]: `features/chat/MessageInput.tsx:793` mounts `ComposerStatusLine`; 148 adds `ComposerVoice` there. The Speaking status renders inside `ComposerVoice` so `MessageInput.tsx` changes by nothing (file-size cap).
- **Palette precedent** [VERIFIED]: `palette/builtinActions.ts` entries with `id`, `label`, `group`, `when()`, `run()`; the `stop` entry at line 43 is the model. 148's T027 adds "Dictate"; this spec adds "Stop speaking" beside it.
- **Escape** [VERIFIED]: `MessageInput.tsx:571-577` clears the draft on Escape, so Escape is not bound to Stop speaking.
- **Server-side Personal Agent check** [VERIFIED]: `SessionKind::Personal` and `is_personal()` in `store/session_kind.rs:29`.
- **Testing**: renderer tests by `*.test.ts(x)` colocated, pure helpers and server-render HTML per `AskFormFooter.test.ts` (148 T023 pattern); Rust tests in `#[cfg(test)]`; the loopback server pattern of 148 T011.
- **Constraints**: 600-line cap; one cargo job at a time on the shared cache; no CSP or capability change (Constitution Principle V); no text or clip content in logs.

## Constitution Check

Principle V (Tauri security baseline): no `media-src`, no new capability, no change to the CSP (the tarball is fetched by the Rust backend, as 148 fetches its model, so no WebView network origin is added [INFERENCE: standard Tauri behaviour, not read in `tauri.conf.json`; 148 T017's CSP test, reused by T131, would catch a change]). The reference clip and reply text stay on the machine. PASS. No other principle is touched.

## Phases and lanes

Work splits into three code lanes plus a join, and each lane names its tests (see [tasks.md](./tasks.md)). Lane numbering starts at T101 so it never collides with spec 148's T0xx ids.

| Lane | Scope | Depends on |
| --- | --- | --- |
| **A** Sidecar (Rust, `src-tauri/refract-voice/`) | protocol v2, PocketTTS engine, playback, speak loop, measurement | 148 lane A merged (sidecar crate, protocol types, session loop) |
| **B** Backend (Rust, `src-tauri/src/voice/`, `ipc/`, `store/`) | TTS manifest, tarball downloader, clip store, speak manager, IPC, settings | A's protocol types (T101) and 148 lane B merged |
| **C** Renderer | `toSpeakable`, splitter, `useSpokenReplies`, Speaking status, errors, settings group, palette, About | contract only, against a fake bridge; 148 lane C for the `voice-store`, `ComposerVoice` and model panel |
| **D** Join | live check, gates, **Stuart's audition (human)** | A, B, C merged |

If 148 has not merged when a 149 lane starts, the lane stacks its PR on the 148 PR for the same lane (`gh stack`), never copies 148 code.

## Design

### Sidecar (lane A)

- `engine_tts.rs`: `Synthesizer` trait (`load(dir, clip_path, threads) -> LoadInfo{sample_rate}`, `synthesize(text, on_chunk: FnMut(&[f32]) -> bool)`, the bool stopping generation) and `SherpaPocketTts` (libloading binding to the same `sherpa-onnx-c-api.dll`; the C API's PocketTTS config and generation-config reference-audio fields, which ADR 0023 says exist in the header on master but whose 2.0.3 DLL behaviour is [GAP, T102 proves it]).
- `playback.rs`: `Output` trait (`open(sample_rate)`, `push(&[f32])`, `clear()`, `drain()`), `CpalOutput` (default output device, linear resampler from model rate to device rate, a ring buffer of one second so the next sentence is generating well before playback drains; `clear()` discards the ring so stop does not wait for it), `FakeOutput` for tests.
- `speak.rs`: a queue of `(replyId, index, text)`, one generation thread, `speakStop` clears the queue, flips the abort flag read by the chunk callback, calls `clear()` on the output, and answers `speakDone{reason:"stopped"}`.
- Memory: `loadTts` is lazy (the host sends it on the first `speak`), the recogniser is not touched; both models drop on `shutdown`.
- First-audio cost: the sherpa API re-encodes the clip on every call [ADR 0023 INFERENCE]. T105 measures; T106 (conditional) caches an exported voice embedding only if first audio exceeds 1.0 s on a quiet machine.

### Backend (lane B)

- `voice/manifest_tts.rs` + `manifest_tts.json`: archive URL, 98,337,865 bytes, archive SHA-256, and the eight files of ADR 0023 with bytes and SHA-256, copied from the ADR.
- `voice/download_tts.rs`: reuse 148's `Downloader` for the archive (`Range` resume, streaming SHA-256, `.part`); new `extract.rs` streams bzip2 to tar (`bzip2`, `tar` crates [GAP: confirm neither is already a dependency; T112 reads `Cargo.toml`/`Cargo.lock` first]), rejects absolute, parent, drive-letter and link entries, writes only manifest files into a `.tmp` folder, verifies each file's SHA-256, renames the folder atomically, deletes the archive. The 300 MB free-space gate is checked before download.
- `voice/clip.rs`: validates a WAV (RIFF header, PCM or float, 1 s minimum from the header's data length, 20 MB cap), copies to `<app data>/voice/reference/voice.wav`, reports name and bytes; removal deletes that one file.
- `voice/speak.rs`: `SpeakManager` shares 148's `VoiceManager` sidecar handle (lazy spawn, 120 s idle `shutdown`, never during speech). It checks `not-personal-agent` through the session row, drops later sentences of a failed or stopped `replyId`, sends `loadTts` before the first `speak` and after a clip change, maps sidecar errors to `voice:speakError` once per reply, and sends `speakStop` plus awaits `speakDone` before 148's `start`.
- Settings `voiceRepliesEnabled` and `voiceReplyClip` in `store/voice.rs`; `settings.setVoiceRepliesEnabled` in `ipc/settings_voice.rs`; requests in `ipc/voice.rs` (new `ipc/voice_speak.rs` if the file would pass 600 lines).

### Renderer (lane C)

- `features/voice/toSpeakable.ts` (pure): markdown to speakable text, rules of clarification 4. It handles partial markdown while streaming by only emitting text up to the last completed sentence, so an open code fence holds back everything after it until it closes.
- `features/voice/sentences.ts` (pure): `takeSentences(buffer) -> { sentences, rest }`, splitting at `.`, `!`, `?` followed by whitespace or end, not after common abbreviations, digits-then-digit, file extensions or ellipses.
- `features/voice/replySpeech.ts` (pure reducer): per `replyId` state `{ spokenChars, sentenceIndex, stopped, capped, errored }`; events `textGrew`, `finished`, `stop`, `error`; emits `speak` effects. 1,500-character cap lives here.
- `features/voice/useSpokenReplies.ts`: mounted once with 148's `usePushToTalk`; subscribes to the Personal Agent's transcript, ignores items present at toggle-on and at any `generation` change (history), and calls `window.refract.voice.speak`. It stops speech on the triggers of FR-008 by watching the Session status, the user-message item and the settings.
- `features/voice/SpeakingStatus.tsx`: "Speaking" with an icon, a Stop speaking button, an inline error with its action, the polite live region from 148 (generalised by props, FR-016); mounted inside 148's `ComposerVoice` only when the Session is the Personal Agent.
- `features/settings/SpokenRepliesGroup.tsx` inside `PersonalAgentSection.tsx`: toggle, `VoiceModelPanel` (148, props for the TTS model), `ReplyClipPicker.tsx`. Reuse 148's `VoiceModelPanel`, progress bar and `IconButton`/`Kbd`; no copies.
- `palette/builtinActions.ts`: "Stop speaking", `when()` true only while speaking.
- About credit with the CC BY 4.0 link.

### Data

`voiceRepliesEnabled: boolean` (false), `voiceReplyClip: string | null` (display name); files under `<app data>/voice/pockettts/` and `<app data>/voice/reference/voice.wav`. No migration: unknown settings keys are preserved (148 T012 test).

## Risks

| # | Risk | Mitigation |
| --- | --- | --- |
| 1 | The 2.0.3 DLL may not accept PocketTTS reference audio through the C API (ADR 0023 header read, not run) [GAP] | T102 proves it with the real model before anything else in lane A; if it fails, the decision (newer DLL or an `ort`-based synthesiser) is a `Decided:` comment and the plan is revised before B and C proceed |
| 2 | Memory: STT 852 MB + TTS 340 MB resident | lazy loads, recogniser untouched by speech, idle shutdown; T105 records working set |
| 3 | A sentence splitter that cuts at abbreviations sounds wrong | table-driven tests (T121) with real reply samples |
| 4 | Streaming markdown speaks half a code fence | `toSpeakable` holds text after an unclosed fence (T120) |
| 5 | Renderer speaks history on Session switch | `generation` and the toggle-on watermark (T122 tests) |
| 6 | Voice quality unjudged (stand-in clip, ADR 0023) | T132: Stuart auditions with his own clip before ship; FR-020 |
| 7 | Tarball extraction is a traversal risk | extractor writes only manifest names, rejects links and absolute or parent paths, tested with crafted tarballs (T112) |
| 8 | `cpal` output on a machine with no device | `audio_output_unavailable`, tested with `FakeOutput` failure and live-checked |

## Project Structure

```
specs/149-voice-spoken-replies-2502/{spec.md, plan.md, tasks.md, analysis.md, contracts/voice-ipc-v2.md}
src-tauri/refract-voice/src/{protocol.rs (v2), engine_tts.rs, playback.rs, speak.rs, resample_out.rs}   # new files, 148 crate
src-tauri/src/voice/{manifest_tts.rs, manifest_tts.json, download_tts.rs, extract.rs, clip.rs, speak.rs}  # new
src-tauri/src/ipc/{voice.rs, voice_speak.rs, settings_voice.rs}   # extended / new
src-tauri/src/store/voice.rs                                      # two settings added
src/shared/ipc.ts                                                 # v2 names and types
src/renderer/
+-- state/voice-store.ts                      # tts status, speak actions (148 file extended)
+-- features/voice/{toSpeakable.ts, sentences.ts, replySpeech.ts, useSpokenReplies.ts, SpeakingStatus.tsx, speakMessages.ts}
+-- features/settings/{SpokenRepliesGroup.tsx, ReplyClipPicker.tsx}   # + PersonalAgentSection.tsx
+-- features/palette/builtinActions.ts        # "Stop speaking"
```

**Structure Decision**: all voice code stays in 148's folders; no new package or folder.

## Complexity

No constitution violation. New dependencies: `bzip2` and `tar` (extractor, host only) [GAP confirm]; nothing else beyond 148's `cpal` family, which already covers output.

# Contract: voice IPC (renderer to backend) and sidecar protocol

Version 1. The sidecar protocol is [ADR 0022](../../../docs/adr/0022-voice-runs-in-a-sidecar.md) verbatim and is not repeated here. This file fixes the renderer-facing shapes so lanes B and C can build in parallel.

## Requests (`src/shared/ipc.ts`, names follow `domain.verb`)

| Name | Args | Result | Errors |
| --- | --- | --- | --- |
| `voice.getStatus` | none | `VoiceStatus` | none |
| `voice.download` | none | `VoiceStatus` once verified | `insufficient-space`, `model_corrupt`, `network`, `cancelled` |
| `voice.cancelDownload` | none | `void` | none |
| `voice.removeModel` | none | `VoiceStatus` | `recording-active` |
| `voice.startRecording` | `{ sessionId: string }` | `void` | `voice-disabled`, `model_missing`, `busy`, `mic_unavailable`, `internal` |
| `voice.stopRecording` | none | `void` (the transcript arrives as an event) | none |
| `voice.cancelRecording` | none | `void` | none |
| `settings.setVoiceInputEnabled` | `{ enabled: boolean }` | settings | `model_missing` when enabling without a verified model |
| `settings.setVoicePushToTalkKey` | `{ chord: string }` | settings | `invalid-argument` |
| `settings.setVoiceSendOnRelease` | `{ enabled: boolean }` | settings | none |
| `settings.setVoiceRecordingStyle` | `{ style: 'click' \| 'hold' }` | settings (issue #3023, spec 001 FR-980) | `invalid-argument` for any other value |

`chord` text is `Ctrl+Shift+Space` form: modifiers in the order Ctrl, Alt, Shift, Meta, then one key (`KeyboardEvent.code`-style names such as `Space`, `KeyD`, `F9`).

## Types

```ts
type ModelState = 'missing' | 'downloading' | 'ready' | 'corrupt'
type VoiceErrorCode =
  | 'model_missing' | 'model_corrupt' | 'mic_unavailable' | 'mic_disconnected'
  | 'mic_silent' | 'busy' | 'internal' | 'voice-disabled' | 'insufficient-space' | 'network'

interface VoiceStatus {
  model: ModelState
  downloadedBytes: number
  totalBytes: number            // 800_844_700 for manifest v1
  freeBytes: number             // free space on the app data drive
  recording: null | { sessionId: string; startedAt: number; phase: 'listening' | 'transcribing' }
}
```

`recording.startedAt` is epoch milliseconds (the backend's wall clock at the start of capture), so the renderer shows elapsed time as `Date.now() - startedAt`.

## Events (backend to renderer)

| Event | Payload |
| --- | --- |
| `voice:state` | `VoiceStatus` |
| `voice:downloadProgress` | `{ file: string; fileBytes: number; fileTotal: number; downloadedBytes: number; totalBytes: number }` |
| `voice:transcript` | `{ sessionId: string; text: string; audioMs: number; inferMs: number }` |
| `voice:outcome` | `{ sessionId: string; kind: 'cancelled' \| 'too-short' \| 'empty' }` |
| `voice:error` | `{ sessionId: string \| null; code: VoiceErrorCode; message: string }` |

## Behaviour the renderer may rely on

- `startRecording` resolves once the backend accepted the start (the sidecar may still be loading); `voice:state` then reports `listening`.
- The backend enforces the 300 ms minimum (`voice:outcome` `too-short`) and the 120 s cap (it stops and transcribes as if released).
- Exactly one terminal event per recording: `voice:transcript`, `voice:outcome` or `voice:error`.
- `voice.getStatus` is cheap and never spawns the sidecar.

# Contract: avatar IPC (renderer and Rust)

The only coupling between lane A (renderer) and lane B (Rust). Names follow the existing `IPC_REQUESTS` dispatcher pattern (`src/shared/ipc.ts`, `src-tauri/src/ipc/`); events follow `session:status` in `src-tauri/src/events.rs`. Field names are camelCase on the wire. The kit's `avatar:state` payload is kept byte for byte, with two deliberate omissions listed in [../plan.md](../plan.md#changes-from-the-kit).

## Event `avatar:state`

Emitted by Rust to the webview, only for a Personal Agent Session (`SessionKind::Personal`); never for a Project Session.

```ts
type RestEmotion = 'idle' | 'listening' | 'thinking' | 'working' | 'waiting' | 'concerned' | 'sleepy'
type ReactionEmotion = 'happy' | 'excited' | 'amused' | 'smug' | 'confused' | 'sad' | 'surprised'
type FrameKey = 'idle' | 'working' | 'thinking' | 'excited' | 'surprised' | 'concerned'
interface AvatarStateEvent {
  agentId: string          // the Session id (kit: agent or subagent lane id)
  emotion: RestEmotion | ReactionEmotion   // what to draw now
  restEmotion: RestEmotion // what it returns to after a reaction
  frameKey: FrameKey       // Rust's choice from the manifest's emotionToFrame
  ttlMs?: number           // only while emotion is a reaction; v1 never sets it
  seq: number              // monotonic per agentId, starts at 1
  reason?: string          // kit field; v1 never sets it (FR-020)
}
```

Rules:

- The renderer drops an event whose `seq` is not greater than the last applied for that `agentId`, and an event with an emotion or frame key outside the unions above (logged without the body).
- A reaction carries `ttlMs`; Rust emits the return-to-rest snapshot itself when it expires (the renderer keeps no timer). v1 emits no reaction.
- Rust emits on every rest change, and once when a Session first becomes known, so a late subscriber also reads the current state through `avatar.getState`.
- The renderer ignores `agentId` values that are not the Session its pane shows.
- Rate: at most one event per rest change; nothing is emitted for a repeated identical rest emotion.

## Requests

| Request | Arguments | Returns | Errors |
| --- | --- | --- | --- |
| `avatar.getManifest` | none | `Result<AvatarManifestView>` | none expected (the manifest is bundled and tested) |
| `avatar.getState` | `sessionId: string` | `Result<AvatarStateEvent \| null>` (the last snapshot; `null` for a Project Session or an unknown id) | `invalid-argument` for an empty id |
| `avatar.userActive` | `sessionId: string, active: boolean` | `Result<null>` | `invalid-argument` for an empty id; `not-personal-agent` for a Project Session |

`AvatarManifestView` is the validated manifest the renderer needs, camelCase:

```ts
interface AvatarManifestView {
  schemaVersion: '1.0.0'
  id: string
  name: string
  shortName: string
  canvasResolution: 512
  accentHex: string            // '#rrggbb'
  chatCrop: { scale: number; focusY: number }
  landmarks: AvatarLandmarks   // kit types.ts, every UV in [0, 1]
  frames: Record<FrameKey, string>        // bare file name, for example 'idle.png'
  emotionToFrame: Record<AvatarEmotion, FrameKey>   // all 14
}
```

The renderer maps `frames[key]` to its bundled asset URL (a static table of the six files); a name it does not know is a validation failure and the character does not render.

## Settings

- `settings.setPersonalAgentCharacter(enabled: boolean)` returns `Result<Settings>`; `Settings.personalAgentCharacter?: boolean` (absent reads as `true`). It is the **Chat corner** switch.
- `settings.setPersonalAgentCharacterPlacement(placement: 'row' | 'footer', enabled: boolean)` returns `Result<Settings>`; any other placement or a non-boolean `enabled` returns `invalid-argument`. `Settings.personalAgentCharacterRow?: boolean` and `Settings.personalAgentCharacterFooter?: boolean` (absent reads as `false`).
- `settings.setPersonalAgentCharacterSize(placement: 'corner' | 'row' | 'footer', size: 'small' | 'medium' | 'large')` returns `Result<Settings>`; any other argument returns `invalid-argument`. `Settings.personalAgentCharacterCornerSize?`, `personalAgentCharacterRowSize?` and `personalAgentCharacterFooterSize?` are `'small' | 'medium' | 'large'` meaning 64, 128 and 256 CSS px; absent, a wrong type or an unknown string reads as `'medium'`, without an error and without rewriting the file on open.
- `settings.setPersonalAgentOrb(placement, enabled)` accepts `'composer' | 'row'` only; `'chat'` returns `invalid-argument`. `Settings.personalAgentOrbChat` is removed.

## Composer activity (`avatar.userActive`)

The renderer calls it on transitions only: the Session's draft goes empty to non-empty (`active: true`), and non-empty to empty, sent, or the composer blurred for 3 s (`active: false`). It never sends keystrokes or text. Rust maps `true` to the kit's `UserTypingOrSpeaking` (rest `listening`) and `false` back to the Session-derived rest emotion.

## Session-derived rest emotion (Rust)

See [../plan.md](../plan.md#state-mapping). Priority, highest first: `listening` (user active and Session not working), then the status mapping, then `sleepy` after 300 s of silence.

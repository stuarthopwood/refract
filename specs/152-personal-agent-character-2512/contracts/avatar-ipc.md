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

## User character packs (#2514, spec FR-056 to FR-077)

A user pack is `<data dir>/characters/<id>/manifest.json` plus the six frames. Rust scans on every call and keeps no cache (FR-062). Added and changed requests:

```ts
type CharacterSource = 'bundled' | 'user'
interface AvatarCharacterSummary { id: string; name: string; shortName: string; source: CharacterSource }
interface RejectedCharacterPack { folder: string; file: string | null; reason: string }   // reason names a rule, never file contents
interface AvatarCharactersView {
  defaultCharacterId: string
  characters: AvatarCharacterSummary[]      // bundled in catalogue order, then user packs by folder name
  rejected: RejectedCharacterPack[]         // folder order; at most one extra row for the folders after the 50th (folder "", file null, reason "<N> more character folders were not read; the limit is 50"); it names no folder
}
// AvatarManifestView gains: source: CharacterSource
```

| Request | Arguments | Returns | Errors |
| --- | --- | --- | --- |
| `avatar.getCharacters` | none | `Result<AvatarCharactersView>` | none expected (a bad pack is a `rejected` row, not an error) |
| `avatar.getManifest` | none | `Result<AvatarManifestView>` of the stored character; a stored id that is not bundled and not a valid pack resolves to the default, the stored value is untouched (FR-065) | none expected |
| `avatar.getFrame` | `characterId: string, frameKey: FrameKey` | `Result<{ dataUrl: string }>`: `data:image/png;base64,...` of that frame of a user pack | `invalid-argument` (non-string argument, frame key outside the six, id failing the id rule, or a bundled id); `character-not-found`; `character-invalid` (the message is the rejection reason) |
| `avatar.showCharactersFolder` | none | `Result<null>`; creates `<data dir>/characters` when missing, then opens it; refuses a characters folder that is a link | `unsupported` (fixed message "could not open the characters folder"; the OS detail is logged, not returned) |
| `settings.setPersonalAgentCharacterId` | `id: string` | `Result<Settings>`; accepts a bundled id or the id of a pack that scans valid now | `invalid-argument` for anything else |

Errors keep the existing wire shape `{ code: string, message: string }`. The stored id read keeps any string that passes the id rule (1 to 40 of `a-z`, `0-9`, `-`, starting with a letter or digit); only `avatar.getManifest` resolves it.

Pack rules (limits measured on 2026-12-21, see clarification 17): manifest at most 64 KiB, frame at most 2 MiB and a PNG header of 512 by 512; `manifest.id` equals the folder name and is not a bundled id; the manifest has the bundled schema and `frames` names the bundled six files; no symlink or junction at the characters folder, the pack folder, the manifest or a frame (a linked characters folder gives no packs and one row with folder "" and the reason "the characters folder is a link and was not read"); at most 50 packs read; more than 1000 directory entries gives no packs and one row with folder "" and the reason "the characters folder has too many entries (the limit is 1000)", never a partial catalogue, because directory order is not fixed (`load` and `avatar.getFrame` refuse it with `character-invalid`); one bad file rejects the whole pack and the `rejected` row names that file.

A row's text is `folder: file: reason` when `file` is set and `folder: reason` otherwise; a row with an empty `folder` is its reason alone. Rust reasons never contain the file name. Internally `load(data_dir, bundled_ids, id)` validates only that one folder and answers not-found for an id outside the first 50 sorted folder names; `avatar.getManifest`, `settings.setPersonalAgentCharacterId` and `avatar.getFrame` use it, so a 51st pack is not selectable or servable. `AvatarManifestView.source` is the two-value enum `"bundled" | "user"`.

## Character polish (#3009, spec FR-084 to FR-101)

| Request | Arguments | Returns | Errors |
| --- | --- | --- | --- |
| `avatar.importPack` | `kind: 'folder' \| 'zip'`; no path | `Result<AvatarCharacterSummary \| null>`: the single imported pack in the summary shape of `avatar.getCharacters`, or `null` when the user cancels the dialog Rust opens itself | `invalid-argument` for any other `kind`; `character-import-invalid`; `character-import-exists-builtin`, `character-import-exists-installed`, `character-import-exists-rejected` (each with the message equal to the bare pack id); `character-import-limit`; `character-import-folder-full`; `character-import-too-large`; `character-import-unsupported`; `character-import-not-a-pack`; `character-import-unreadable` |

- Trust boundary: Rust shows the `tauri-plugin-dialog` picker (`blocking_pick_folder`, or `blocking_pick_file` with the "Character pack" `zip` filter) on `spawn_blocking`; no `dialog:*` or `fs:*` capability is added; the channel is registered as a string literal for `check:parity`.
- Error messages name the rule and Refract's fixed file name only, never archive-supplied text or file contents; OS detail is logged with `log::warn!`.
- Limits: at most 8 zip entries, archive at most 20 MiB, per-entry caps as for a folder pack, at most 50 folders already in `characters/`, reserved ids `con`, `prn`, `aux`, `nul`, `com0` to `com9`, `lpt0` to `lpt9` refused.
- Staging: `<data dir>/character-import-<uuid v4>`, a sibling of `characters/`; one import at a time process-wide; rename into place; an id that is already taken is one of the three `character-import-exists-*` codes.
- `AvatarManifestView` gains `motion: { idle: 'none' \| 'breathe' \| 'float' \| 'sway', blink: boolean }` (defaults float and blink when the manifest omits it). `settings.setPersonalAgentCharacterSize` accepts `'xlarge'` for `placement: 'corner'`; for `'row'` and `'footer'` a stored `xlarge` reads as `large`.

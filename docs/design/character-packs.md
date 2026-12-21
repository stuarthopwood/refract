# Character packs

A character pack is a folder that adds your own character to the Refract personal agent. A pack holds one manifest file and six PNG frames. Refract lists each valid pack in Settings, after the bundled characters, with the label "Yours".

## Find the folder

Packs live in `<data dir>/characters/<id>/`, where `<data dir>` is Refract's data folder and `<id>` is the pack's id.

To open the parent folder, select **Show characters folder** below the character picker in Settings. Refract creates the `characters` folder if it doesn't exist, then opens it.

## Required files

Each pack folder holds exactly these seven files:

- `manifest.json`
- `idle.png`
- `working.png`
- `thinking.png`
- `excited.png`
- `surprised.png`
- `concerned.png`

Every frame must be a PNG image that is exactly 512 by 512 pixels.

## Write the manifest

`manifest.json` describes one character. It uses the same schema as the bundled characters, except that it holds a single character object, not a catalogue. Copy a bundled entry as a starting point, then change `id`, `name`, `shortName`, and the landmarks to match your art.

```json
{
  "schemaVersion": "1.0.0",
  "id": "rivet",
  "name": "Rivet character",
  "shortName": "Rivet",
  "isTransparent": true,
  "canvasResolution": 512,
  "accentHex": "#59cfc0",
  "chatCrop": { "scale": 1.32, "focusY": 0.49 },
  "landmarks": {
    "origin": "bottom-left-uv",
    "leftEyeUV": [0.434, 0.582],
    "rightEyeUV": [0.654, 0.584],
    "eyeRadiusUV": [0.046, 0.024],
    "mouthUV": [0.549, 0.525],
    "mouthRadiusUV": [0.034, 0.012],
    "lidColorLinear": [0.22, 0.24, 0.28]
  },
  "frames": {
    "idle": "idle.png",
    "working": "working.png",
    "thinking": "thinking.png",
    "excited": "excited.png",
    "surprised": "surprised.png",
    "concerned": "concerned.png"
  },
  "emotionToFrame": {
    "idle": "idle",
    "happy": "idle",
    "listening": "idle",
    "working": "working",
    "thinking": "thinking",
    "waiting": "thinking",
    "smug": "thinking",
    "excited": "excited",
    "amused": "excited",
    "surprised": "surprised",
    "confused": "surprised",
    "concerned": "concerned",
    "sad": "concerned",
    "sleepy": "idle"
  }
}
```

Keep these rules in mind:

- `emotionToFrame` must map all 14 emotions to one of the six frame names.
- `frames` must name the six bundled frame files, with the names shown above.
- Unknown fields are rejected.

## Choose an id

The `id` in `manifest.json` must match the folder name. An id:

- Uses only lowercase letters (`a-z`), digits (`0-9`), and hyphens (`-`).
- Starts with a letter or digit.
- Is 1 to 40 characters long.

An id can't match a bundled character, such as `bot-1` or `holo-1`. A pack never replaces a bundled character.

## Stay within the limits

| Item | Limit |
| --- | --- |
| Each frame | 2 MiB (2,097,152 bytes) |
| `manifest.json` | 64 KiB (65,536 bytes) |
| Frame size | 512 by 512 pixels, PNG |
| Packs | 50 |

Refract reads packs in folder-name order and ignores any folders after the first 50. One row in Settings tells you when that happens.

## Why a pack is rejected

A pack is all or nothing. One bad frame or a bad manifest rejects the whole pack, and the pack doesn't appear in the picker. A rejected pack can't be selected.

Refract rejects a pack when:

- A frame or the manifest is missing.
- A frame is larger than 2 MiB or the manifest is larger than 64 KiB.
- A frame isn't a PNG or isn't 512 by 512 pixels.
- The manifest has an unknown field or an invalid value.
- The manifest `id` doesn't match the folder name, or matches a bundled id.
- The pack folder, `manifest.json`, or a frame is a symlink or a Windows junction. Refract never follows these.

Refract never reads a rejected pack's contents beyond what it needs to check these rules.

## Read the errors in Settings

Each rejected pack shows one error row below the picker. The row names the folder and the file that failed:

```text
rivet: excited.png: larger than 2 MiB
rivet: concerned.png: missing
rivet: manifest.json: unknown field "mood"
```

Rows appear in folder-name order. There's no dismiss button. Fix the folder, then return to the Refract window to clear the row.

## Pick up changes

Refract scans the folder each time the Refract window regains focus. You don't need to restart. Add, edit, or delete a pack, then switch back to Refract to see the result.

## When a selected pack disappears

If you select a pack and then delete, rename, or break it, Refract shows the default character instead. The picker shows the note "Your character pack <id> is missing, so the default is shown." until you pick a character.

Refract doesn't change your stored choice. If you restore the folder, the pack is selected again.

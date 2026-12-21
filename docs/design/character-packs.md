# Character packs

A character pack is a folder that adds your own character to the Refract personal agent. A pack holds one manifest file and six PNG frames. Refract lists each valid pack in Settings, after the bundled characters. The tile has no visible label; screen readers announce it as "Yours".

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

Refract reads packs in folder-name order and ignores any folders after the first 50. The list of problems then ends with a row such as "3 more character folders were not read; the limit is 50" (singular for one: "1 more character folder was not read; the limit is 50").

Two limits apply to the `characters` folder itself, and no packs load in either case:

- "the characters folder is a link and was not read": the folder is a symlink or junction.
- "the characters folder has too many entries (the limit is 1000)".

## Why a pack is rejected

A pack is all or nothing. One bad frame or a bad manifest rejects the whole pack, and the pack doesn't appear in the picker. A rejected pack can't be selected.

Refract rejects a pack when:

- A frame or the manifest is missing ("missing").
- A frame is larger than 2 MiB or the manifest is larger than 64 KiB ("larger than 2 MiB", "larger than 64 KiB").
- A frame isn't a PNG or isn't 512 by 512 pixels ("not a PNG image", "not 512 by 512 pixels").
- The manifest can't be read ("cannot be read"), isn't UTF-8 text ("is not UTF-8 text"), stops too soon ("ends too early (line N, column M)"), isn't valid JSON ("is not valid JSON (line N, column M)"), or has an unknown field or an invalid value ("has an unknown field or an invalid value (line N, column M)"). A frame that can't be read is also "cannot be read".
- A manifest that parses but breaks a field rule gives a row such as ``rivet: manifest.json: manifest field `schemaVersion` must be 1.0.0``. The field and rule are one of:
  - `schemaVersion` must be 1.0.0
  - `id` or `shortName` must be 1 to 64 characters
  - `canvasResolution` must be 512
  - `accentHex` must be #rrggbb
  - `landmarks.leftEyeUV`, `landmarks.rightEyeUV`, `landmarks.eyeRadiusUV`, `landmarks.mouthUV` or `landmarks.mouthRadiusUV` must be within 0 to 1
  - `frames` must hold exactly the six frame keys
  - `frames.<key>` must be a bare .png file name
  - `emotionToFrame` must map all 14 emotions
- The folder name isn't a valid id ("the folder name must be 1 to 40 lowercase letters, digits or dashes, starting with a letter or digit").
- The folder name is already used by a bundled character ("the id is already used by a bundled character").
- The manifest `id` doesn't match the folder name ("the id must equal the folder name").
- A frame in `frames` has the wrong file name ("frame `idle` must be named idle.png").
- The pack folder is a symlink or a Windows junction ("the folder is a link, which Refract never follows"), or `manifest.json` or a frame is ("is a link, which Refract never follows"). Refract never follows these.
- The pack folder isn't a folder ("not a folder"), or a frame isn't a regular file ("is not a regular file").

Refract never reads a rejected pack's contents beyond what it needs to check these rules.

## Read the errors in Settings

When any pack is rejected, Settings shows one error below the picker: "<N> character packs could not load". Under it is a plain list of up to five rejected packs in folder-name order, then "and <M> more" when there are more than five. To see the rest, fix or remove the packs shown; the next ones then appear. Refract reads only the first 50 folders in name order. The status rows sit under the **Show characters folder** button and the guide link.

Each row names the folder, then the file when the rule is about one file, then the reason:

```text
rivet: excited.png: larger than 2 MiB
rivet: concerned.png: missing
rivet: manifest.json: has an unknown field or an invalid value (line 3, column 9)
rivet: manifest.json: the id must equal the folder name
rivet: manifest.json: frame `idle` must be named idle.png
```

Rows appear in folder-name order. A row about the `characters` folder itself, or about folders beyond the 50-pack limit ("<N> more character folders were not read; the limit is 50"), has no folder name and shows only its reason. There's no dismiss button. Fix the folder, then return to the Refract window to clear the list.

## Pick up changes

Refract scans the folder each time the Refract window regains focus. You don't need to restart. Add or delete a pack, or fix a rejected one, then switch back to Refract to see the result. If you change the art of a pack that is already in the picker, close and reopen Settings to see the new picture on its tile.

## When a selected pack disappears

If you select a pack and then delete, rename, or break it, Refract shows the default character instead. The picker shows the note "Your character pack <id> is missing, so the default is shown." until you pick a character.

Refract doesn't change your stored choice. If you restore the folder, the pack is selected again.

## Motion

*(Added with #3009.)* A manifest may add an optional `motion` block: `"motion": { "idle": "float", "blink": true }`. `idle` is one of `none`, `breathe`, `float` or `sway`, and `blink` is `true` or `false`. Without it, the character floats and blinks. With reduced motion on, nothing moves.

## Sizes

*(Added with #3009.)* The character corner offers four sizes: Small, Medium, Large and Extra large (384 px). Every pack uses its 512 pixel frames for all of them, so a pack needs no extra art for Extra large. List placements still stop at Large.

## Add a pack from Settings

Select **Add avatar** in the character picker, then **Import folder…** or **Import zip…**. Refract opens its own file dialog, so you never type a path. A zip holds `manifest.json` and the six frames, either at the top or inside one folder, and is at most 20 MiB. Refract adds the pack, selects it and says "Added <name>". If you cancel the dialog, nothing happens.

Refract refuses a pack when its id is a built-in character, is already installed, or matches a folder already in the characters folder. Rename your pack, or use **Show characters folder** to remove the old one. It also refuses a pack when the characters folder already holds 50 folders, and the ids `con`, `prn`, `aux`, `nul`, `com0` to `com9` and `lpt0` to `lpt9`.

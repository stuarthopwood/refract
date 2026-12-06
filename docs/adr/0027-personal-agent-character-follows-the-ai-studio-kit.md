# The Personal Agent character follows the AI Studio kit: PNG frames, a canvas animator and a Rust state machine

Status: Accepted. Date: 2026-12-06. Decider: Stuart (kit supplied; decision on #2515 and #2512, recorded by Skippy under delegation). Supersedes [ADR 0020](0020-personal-agent-character-uses-rive.md).

Epic #2515 gives the **Personal Agent** an animated **Character** in the bottom-right of its chat pane. ADR 0020 chose Rive with a WASM CSP; on 2026-12-02 the plan moved to an inline SVG rig. On 2026-12-06 Stuart supplied a finished kit built in Google AI Studio (`skippy-avatar-ts-rust-kit.zip`): six transparent RGBA PNG frames, a React Canvas2D strip-warp animator, an emotion-to-frame manifest and a Rust state machine with an `avatar:state` wire shape. He asked for it to be followed.

**Context:**
- The CSP in `src-tauri/tauri.conf.json` allows `img-src 'self' data:` and `script-src 'self'`. PNG frames from `'self'` and a 2D canvas need no change; Rive's WASM needed `'wasm-unsafe-eval'` (ADR 0020).
- Constitution Principle V (Tauri security baseline) still applies: nothing loads from the network and the CSP stays as tight as it is.
- Principle I (OMP owns history): the character only reads Session lifecycle signals and never writes to a transcript.
- The kit's frames are 1024 px; its animator already draws into a 512 px offscreen buffer.

**Decision:**
- **Renderer.** The kit's strip-warp animator (`SkippyAvatar.tsx`, `presets.ts`, `useAvatarAgentState.ts`) is ported into `src/renderer/features/character/` as a shared component under the 600-line cap (split into pure drawing, loop and hook files). No new dependency and no CSP, capability or `tauri.conf.json` change.
- **Assets.** The six frames are downscaled from 1024 px to 512 px, keeping alpha, with a committed PowerShell script using `System.Drawing` (no new dependency), and bundled as renderer assets. This takes the installer cost from about 6 MB to under 2 MB.
- **Rust.** The kit's `emotion.rs`, `state_machine.rs`, `manifest.rs` and `ipc.rs` are ported into `src-tauri/src/avatar/` (a module, not a separate crate), with `#[serde(deny_unknown_fields)]` and validation added to the manifest. Refract's Session lifecycle drives the machine and Rust emits `avatar:state` with the kit's payload; the renderer draws what it is told.
- **Scope.** v1 (#2512) uses the seven rest poses only. Reactions stay in the ported machine and wire for #2513, which triggers them. User packs (#2514) become six PNG frames plus a manifest JSON on the `store/theme_files.rs` pattern (size caps, PNG only, unknown fields rejected) instead of sanitised SVG.
- **Neutral names.** The bundled art is the kit's "Skippy Hybrid" character, as Stuart's decision says; code identifiers, the manifest `id` and `name`, component names and accessible names stay neutral (`default`, `Character`) so Refract carries no persona-specific code.
- **Voice.** The ONNX emotion classifier of the old plan is dropped; #2513 drives reactions from the kit's lifecycle events with TTL decay.

**Alternatives considered:**
- Rive with a WASM CSP (ADR 0020). Superseded: needs `'wasm-unsafe-eval'`, a runtime and `.riv` authoring.
- A React inline SVG rig with CSS transforms (the 2026-12-02 plan, and the #2511 grid spike). Superseded: the finished kit exists, and it needs no art pipeline; the spike's generated avatars are no longer needed (the spike stays a record in `docs/spike/2511-avatar/`).
- WebGL or three.js for the strip warp. Rejected: the kit's Canvas2D version is lighter, has no context-loss risk and needs no dependency.
- Keeping the 1024 px frames. Rejected: the animator never draws above 512 px, and the size triples the installer cost.
- A separate `skippy-avatar-core` crate. Rejected: one module is enough, the crate adds a build target, and a crate name carries the persona.

**Consequences:**
- Raster frames cannot take theme colours, so a character looks the same on every theme; forced-colours mode shows the static idle frame with a system-colour outline.
- Several emotions share a frame (the kit maps 14 emotions onto six frames); the animator's motion and dimming tell them apart, never colour alone.
- A pack for #2514 is raster: the Rust checks (PNG header, dimensions, size caps, no paths in names) are the defence, and the PNG decoder runs in the webview's own image path.
- The bundled art's licence and About credit remain Stuart's to confirm (open on #2512).
- Revisit this ADR if the idle cost in a focused pane exceeds the target measured in T330, or if packs need theme colouring.

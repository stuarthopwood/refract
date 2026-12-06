# The Personal Agent character renders with Rive and a WASM-enabled CSP

Status: Superseded by [ADR 0027](0027-personal-agent-character-follows-the-ai-studio-kit.md) (2026-12-06): the AI Studio kit (PNG frames, Canvas2D animator, Rust state machine) replaces Rive; before that, 2026-12-02 dropped Rive for an inline SVG rig. The CSP is unchanged. Date: 2026-12-01. Decider: Stuart (epic #2515 grill).

Epic #2515 gives the **Personal Agent** an animated **Character** in the bottom-right of its chat pane, showing one of 14 emotions. The renderer decides the shape of the CSP, the pack format and the security review, so this record is written before the spike (#2511) starts.

**Context:**

- The CSP in `src-tauri/tauri.conf.json` (line 14) sets `script-src 'self'`. It allows neither `'unsafe-eval'` nor `'wasm-unsafe-eval'`, so WebAssembly cannot compile today.
- Constitution Principle V (Tauri security baseline) applies: the webview loads nothing from the network and keeps the tightest CSP the app can run on.
- The ui-architect-v3 panel recommended an inline SVG rig driven by CSS transforms, because it needs no CSP change and takes theme colours.
- The developer wants expressive motion and, later, packs of their own (#2514).

**Decision:**

- **Rive, from a locally bundled WASM runtime.** The **Character** renders with Rive. The runtime and its `.wasm` file ship inside the app bundle and load from `'self'`; nothing loads from the network, at build time or run time.
- **One CSP change.** `script-src` gains `'wasm-unsafe-eval'`. No other directive changes, and `'unsafe-eval'` is not added.
- **An accepted departure from Principle V.** This is the first loosening of the baseline CSP. It is confined to that one directive. Any further CSP change for the **Character** needs a new decision.
- **Packs are local files.** A **Character pack** is a folder with `character.json` and `character.riv`. Bundled packs live in `src-tauri/resources/characters/`; the developer adds their own under `<data dir>/characters/`. Refract never downloads a pack.
- **Rust validates every pack** before the renderer sees it: the manifest is parsed with unknown fields rejected, the `.riv` file is capped at 2 MB, and the file must start with the RIVE header. The `.riv` file then runs inside Rive's WASM sandbox.
- **The spike records the cost.** #2511 measures the runtime size and the idle cost, and confirms the licence of the default pack, before #2512 builds on it.

**Considered options:**

- Inline SVG rig with CSS transforms (the ui-architect-v3 recommendation). Rejected: it needs no CSP change and is themeable, but it is not expressive enough.
- Lottie. Rejected: authoring needs After Effects, and colours are baked into the file, so a pack cannot follow the theme.
- WebGL or three.js. Rejected: it adds a new dependency and a render loop that runs all day.
- Sprite sheets. Rejected: colours are baked in, so a pack breaks on light themes.

**Consequences:**

- A `.riv` file cannot be sanitised the way an SVG can. The Rust checks and Rive's WASM sandbox reduce the risk but do not make an untrusted pack safe, which is why packs are local files the developer adds and not a download.
- `'wasm-unsafe-eval'` lets any WebAssembly module served from `'self'` compile, not just Rive's. The app bundle is the only source of such files.
- The **Character** replaces the per-reply **Agent orb** in the chat once #2512 lands; the **Session** row keeps the orb.
- Revisit this ADR if the spike shows an idle cost the developer would notice, if Rive's licence blocks a bundled default, or if the webview offers a way to run WebAssembly without a CSP change.

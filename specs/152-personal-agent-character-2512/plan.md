# Implementation Plan: Personal Agent character from the AI Studio kit (#2512)

**Branch**: `docs/2512-avatar-spec` (docs); implementation lanes branch from `origin/main` | **Date**: 2026-12-06 | **Spec**: [spec.md](./spec.md)
**Input**: spec 152 (clarified), [contracts/avatar-ipc.md](./contracts/avatar-ipc.md), [ADR 0027](../../docs/adr/0027-personal-agent-character-follows-the-ai-studio-kit.md) (supersedes [ADR 0020](../../docs/adr/0020-personal-agent-character-uses-rive.md)), and Stuart's kit `skippy-avatar-ts-rust-kit.zip` (read member by member: README, manifest, `typescript/*`, `rust/src/*`). Citations are as read in this worktree (`origin/main` at `eada10b54`). **VERIFIED** = read; **INFERENCE** = not read; **GAP** = unknown a named task settles.

## Summary

Port the kit, not a rewrite. The renderer gets a `features/character/` folder holding the kit's Canvas2D strip-warp animator, split so no file nears 600 lines, plus six 512 px PNG frames. Rust gets an `avatar/` module holding the kit's emotion enums, state machine and manifest with validation, driven by a small tap on the Personal Agent Session's lifecycle, emitting `avatar:state`. The chat pane mounts the character in its bottom-right corner; the per-reply orb is retired. No dependency, CSP or capability changes.

## Technical Context

- **Kit** [VERIFIED]: `SkippyAvatar.tsx` (14.4 KB) draws into a 512 px offscreen buffer, 32 strips (fewer at small sizes), damped springs (`damp`), frame cross-fade by `blend`, `popAge`, blink, glow, `dimFactor`; reads `prefers-reduced-motion` itself; props `emotion, frames, size, tightFaceCrop, landmarks, paused, ariaLabel`. `useAvatarAgentState.ts` subscribes to `avatar:state` through an injectable transport, drops stale `seq`, and decays reactions. Rust: `emotion.rs` (`RestEmotion`, `ReactionEmotion`, `AvatarEmotion`, `AvatarFrameKey`, `default_ttl_ms`), `state_machine.rs` (`AgentLifecycleEvent`, `AvatarStateMachine`, `apply_at`, `poll_expiry_at`), `manifest.rs` (serde with `rename_all`, no `deny_unknown_fields`, no validation), `ipc.rs` (`AvatarStateEvent`, `NdjsonSink`, `TauriAvatarSink`), `chroma_key.rs` and a CLI (not ported).
- **Session status** [VERIFIED]: `SessionStatus { Idle, Working, NeedsYou, Stopped }` in `src-tauri/src/session/agent/types.rs:8`; `AgentState` writes it under a lock and emits `session:status` from `emit_status` (`session/agent/mod.rs:297`); `status_tx: watch::Sender<SessionStatus>` (`mod.rs:143`, sends at `:329` and `:362`) lets a task `subscribe()` (as `chat.rs:264` does) without touching the write path.
- **Transcript signals** [VERIFIED]: `TranscriptItem::Thinking { streaming }`, `Tool`, and `TurnError` exist in `omp/transcript.rs` (`:198-215`, `:842`, `:872`) with `turn_error.rs` building the error row (`current_turn_has_error`). [GAP] the Rust-side hook point where a settled item is known is chosen by T325.
- **Personal Agent** [VERIFIED]: `SessionKind::Personal`, `is_personal()` in `ipc/personal_agent.rs`; renderer `usePersonalAgentSession` in `features/personal-agent/useAgentOrb.ts`.
- **Orb** [VERIFIED]: the per-reply orb is `features/chat/AssistantMessageOrb.tsx`, mounted at `TranscriptRow.tsx:125`; its switch is `personalAgentOrbChat` (`store/personal_agent_orb.rs`, `settings.rs:109,305,422`, `model.ts:141`, `settings-store.ts:96`, `PersonalAgentSection`); `agentOrbState.ts` stays for the composer and row orbs. `settings.setPersonalAgentOrb` takes a `Placement` of `chat`, `composer` or `row`.
- **Reduced motion** [VERIFIED]: `src/renderer/lib/reducedMotion.ts` exports `osPrefersReducedMotion`, `appReducesMotion` (reads `document.documentElement.dataset.reduceMotion === 'on'`), `isMotionReduced`, `subscribeOsReducedMotion`. The app switch has no subscribe helper: [GAP] T304 observes the `data-reduce-motion` attribute with a `MutationObserver`.
- **Draft** [VERIFIED]: `useDraftStore.bySession` in `state/draft-store.ts`; T308 subscribes to it from the character folder so `MessageInput.tsx` (baselined at 1209 lines) is untouched.
- **File-size caps** [VERIFIED]: `scripts/file-size-baseline.json` lists `ChatPane.tsx` (1264) and `MessageInput.tsx` (1209); `session/agent/mod.rs` is 600 lines and `events.rs` 597, so any addition there must be offset or put in a new file (T325, T326). ChatPane may not grow.
- **Assets** [VERIFIED]: `src/renderer/assets/` holds `brand` and `fonts`; the CSP is `img-src 'self' data:`, which covers a Vite-emitted PNG and a Vite-inlined data URI alike.
- **Testing**: renderer tests co-located (`*.test.ts(x)`, server-render HTML and pure helpers, canvas stubbed by a recording 2D context); Rust tests in `#[cfg(test)]`.
- **Constraints**: 600-line cap; `check:comment-density`; no cargo in the docs PR; one cargo job at a time; no transcript, prompt or approval text in events or logs (FR-020).

## Constitution Check

- Principle V (Tauri security baseline): raster frames from `'self'` and a 2D canvas; no CSP, capability, dependency or network change (SC-006). PASS.
- Principle I (OMP owns history): the tap reads status and item kinds only; it writes nothing to a transcript and forwards no text. PASS.
- Principle III or similar rules on tests: every task names its tests. PASS.
- No other principle is touched. Departure from ADR 0020's `'wasm-unsafe-eval'` is a removal of risk, recorded in ADR 0027.

## Phases and lanes

| Lane | Scope | Needs cargo | Depends on |
| --- | --- | --- | --- |
| **A** Renderer | assets, types and presets, drawing, loop gate, state hook, bridge, corner mount, composer activity, orb retirement, Settings | no | contract only; fake bridge |
| **B** Rust | `avatar/` module (emotion, event, state machine, manifest), Session tap, `avatar:state` emit, IPC, settings key | yes (one cargo job at a time) | contract only; fake event sink |
| **C** Join | live check, idle-cost measurement, diff proof, `ci:local`, human art and licence confirmation | yes | A and B merged |

A and B touch disjoint files except the settings model (B owns the Rust field and wire, A owns `model.ts`, the store and the Settings row, both against [the contract](./contracts/avatar-ipc.md#settings)). PR stack order: B and A are independent; C last. Lanes are opened with `gh stack`.

## Design

### Renderer (lane A), `src/renderer/features/character/`

- `types.ts`, `presets.ts`: the kit's, ported (landmarks type, `EMOTION_TO_FRAME_KEY`, `sampleEmotionKinematics`, crop constants). The emotion-to-frame table in the renderer is the kit's; Rust's manifest carries the same table and a test pins that they agree (T302 and T323 share one fixture JSON).
- `drawCharacter.ts`: pure drawing from the kit's `SkippyAvatar.tsx`: the strip warp, eye and mouth distortion, glow, blink. Takes a `CanvasRenderingContext2D`-like object, the offscreen buffer, the animation state and `dt`.
- `CharacterCanvas.tsx`: the component: canvas element, image cache and preload, the rAF loop (cancelled when gated), cross-fade, `role="img"` with the name, DPR-sized buffer.
- `useCharacterLoopGate.ts`: one boolean `shouldAnimate` from `document.visibilityState`, window focus, an `IntersectionObserver`, reduced motion (OS and app switch) and forced colours (`matchMedia('(forced-colors: active)')`); plus a 30 fps cap helper.
- `useCharacterState.ts`: the kit's hook, rewritten against `window.refract.avatar`: initial `getState`, subscribe to `avatar:state`, `seq` and agent filtering, validation.
- `PersonalAgentCharacter.tsx` (the corner): resolves the focused Personal Agent Session and the persisted Show setting (`useCharacterAvailable`), renders canvas and Hide button; Hide calls `setPersonalAgentCharacter(false)` and moves focus to the composer (amended 2026-12-10, FR-030); `useComposerActivity.ts` reports activity.
- `assets/`: the six 512 px PNGs and `frames.ts` (static name to URL table).
- ChatPane mounts the corner through one import and a single JSX line replacing an existing line (net lines 0); the transcript's right gutter is a class on the scroll container [GAP: T309 finds the container; no line growth allowed].
- Forced colours: CSS in the character's own stylesheet (`@media (forced-colors: active)`), outline `CanvasText`.

### Rust (lane B), `src-tauri/src/avatar/`

- `emotion.rs`: ported (enums, `frame_key`, `as_str`, `default_ttl_ms`). Keep what #2513 needs; delete nothing the wire names.
- `event.rs`: `AvatarStateEvent` (camelCase, `skip_serializing_if`); no sink trait: `events::emit_avatar_state` calls the existing emitter (T326, in `events/avatar.rs` because `events.rs` is at 597 lines).
- `state_machine.rs`: ported with injected `Instant`; adds the sleepy deadline handling (`poll_expiry_at` already returns the reaction expiry; sleepy is an event from the driver, not machine time).
- `manifest.rs` + `resources/character/manifest.json` (`include_str!`): `deny_unknown_fields`, `validate()` per FR-009, `AvatarManifestView`. The bundled manifest is the kit's with `id: "default"`, `name: "Default character"`, `shortName: "Default"`, `canvasResolution: 512`, frames `idle.png`..`concerned.png`.
- `driver.rs`: `AvatarDriver` keeps one machine per Personal Agent Session id, takes `StatusChanged`, `ToolRunning`, `Thinking`, `TurnError`, `UserActive` and `Tick`, applies the mapping below and emits when the snapshot changes. Time and the emitter are injected, so tests use a virtual clock and a recording sink.
- `avatar_tap.rs` in `session/agent/`: subscribes to `status_tx`, forwards status and item signals to the driver for Personal Sessions only; spawned once per Session where `status_tx` is created; mod.rs net lines 0 or less (T325 moves code out if needed).
- `ipc/avatar.rs`: `avatar.getManifest`, `avatar.getState`, `avatar.userActive`.
- `store/personal_agent_orb.rs`: `Placement::Chat` and `CHAT_KEY` removed; `personalAgentCharacter` added in `store/personal_agent_character.rs` (same parse and write pattern; missing key reads on).
- `store/personal_agent_character_placements.rs` (#2874, FR-039): the five new keys (`personalAgentCharacterRow`, `personalAgentCharacterFooter`, `personalAgentCharacter{Corner,Row,Footer}Size`), their parse and write, and the setters behind `settings.setPersonalAgentCharacterPlacement` and `settings.setPersonalAgentCharacterSize`. `settings.rs` is 598 lines and may not grow net: its new fields, parse call, write call and `KNOWN_FIELDS` entries are offset by moving existing lines out. Settings key note: `personalAgentCharacter` is the **Chat corner** switch (label renamed from "Show character"; same key, so existing choices survive); the two Session list switches default off, every size defaults `medium`.

### State mapping

| Session signal | Kit event | Rest emotion | Notes |
| --- | --- | --- | --- |
| status `idle` | `SessionIdle` | idle | |
| status `stopped` | `SessionIdle` | idle | |
| status `working` (turn starts) | `ReasoningStarted` | thinking | clears a previous `concerned` |
| a tool call running | `ToolExecutionStarted` | working | `tool_name` is never forwarded (no `reason`) |
| thinking streaming again | `ReasoningStarted` | thinking | |
| status `needs-you` | `WaitingForUserApproval` | waiting | the prompt text is never forwarded |
| turn ended in error | `ManualRest { concerned }` | concerned | stays until the next `working` |
| composer active, Session not working | `UserTypingOrSpeaking` | listening | back to the Session-derived rest on inactive |
| 300 s with no signal | `InactivityTimeout` | sleepy | any signal wakes it |

### Assets (T301)

*(Amended 2026-12-09, see "Assets: six-character catalog".)* `scripts/downscale-character-frames.ps1` (committed) read the six 1024 px kit frames and wrote 512 px PNGs. That step produced the first set only; the Skippy-likeness frames are removed (FR-029).

### Assets: six-character catalog (convergence, T332 onward)

- Renderer: `src/renderer/features/character/assets/<character-id>/<frame>.png`, six characters (`bot-1` Bolt default, `bot-2` Cog, `bot-3` Pixel, `bot-4` Rivet, `girl-1` Juno, `holo-1` Halo) by six frames, 512 px RGBA PNG, 5,320,910 bytes total (under the 6 MB cap, so no WebP). `frames.ts` maps character id and frame key to a lazy loader (`import()` or a per-character glob), so the startup chunk holds no frame.
- Rust: `resources/character/manifest.json` is a catalog: `defaultCharacterId: "bot-1"` plus six characters, each carrying the FR-009 manifest fields. `avatar/manifest.rs` adds `AvatarCatalog`, `bundled_catalog()` and `resolve(id)`, which maps an unknown id to `bot-1`.
- Setting: `personalAgentCharacterId` (`store/personal_agent_character_id.rs`: `parse_id`, `set_personal_agent_character_id`; missing key reads `bot-1`).
- IPC: `settings.setPersonalAgentCharacterId(id)` (`invalid-argument` on an unknown id); `avatar.getCharacters` returns `{ defaultCharacterId, characters[] }`; `avatar.getManifest` returns the selected character's manifest.
- UI: `CharacterPicker` in `PersonalAgentSection` over the shared `RadioGroup` `tile` variant, disabled while no character placement is on (FR-040, amended 2026-12-10, #2874); the About credit "Character art by Stuart Hopwood".

## Changes from the kit

| # | Kit | Here | Reason |
| --- | --- | --- | --- |
| 1 | Frames 1024 px at `assets/skippy_hybrid_*_alpha.png`; manifest `canvasResolution: 1024` | *(Amended 2026-12-09)* six characters of 512 px frames at `<character-id>/<frame>.png`, `canvasResolution: 512` | The animator draws into a 512 px buffer; the art is Stuart's own (FR-021). |
| 2 | Manifest id and name "Skippy Hybrid" | *(Amended 2026-12-09)* ids `bot-1`..`holo-1` with display names Bolt, Cog, Pixel, Rivet, Juno, Halo; the Skippy frames are removed | Refract carries no persona-specific code; the Skippy source is the personal pack (#2514). |
| 3 | Separate crate `skippy-avatar-core` with a library, CLI and `NdjsonSink` | Module `src-tauri/src/avatar/`; no sink trait; no CLI or `chroma_key` | Decided on #2515; one crate target less; the Tauri event emitter already exists. |
| 4 | Manifest parsed with plain serde | `deny_unknown_fields` plus `validate()` | Repo rule: Rust validates what the renderer trusts (`store/theme_files.rs` pattern). |
| 5 | `reason` filled with tool names, prompts, summaries, errors | never set | Transcript, prompt and tool text must not enter events (FR-020). |
| 6 | `BuildOrTestsFailed` gives rest `concerned` plus a `sad` reaction | `concerned` only (v1 sends no reaction) | Reactions are #2513. |
| 7 | rAF loop at display rate; own `matchMedia` reduced-motion check; pauses only on a `paused` prop | 30 fps cap; gated by visibility, focus, intersection, reduced motion (OS and app switch) and forced colours; static frame when gated | WCAG 2.2.2 and the issue's pause-when-hidden rules; Refract has an app-level Reduce motion switch. |
| 8 | Canvas sized to `size` in CSS px | Placement size Small 64, Medium 128 (default), Large 256 CSS px; backing store a whole divisor of 512 (never `size x DPR`), smoothing off | Crisp, no fractional resample, bounded cost (amended 2026-12-10, #2874, FR-014, FR-032, FR-033). |
| 9 | `aria-label` prop, optional | always "Personal Agent character, <emotion>", `role="img"`, not live | Decided comment on #2512 (accessible name); emotions are not announced. |
| 10 | Image cache is a module-level `Map` of `Image` | same, plus decode check; a frame that has not loaded keeps the previous frame | Avoid an empty flash on first draw. |
| 11 | `useAvatarAgentState` takes a generic transport and offers `setRestEmotion` and `triggerReaction` | takes `window.refract.avatar`; no local setters | Rust is the single source of the state; reactions arrive from #2513 over the same event. |
| 12 | Hook decays reactions locally with a timer | decays only on the return-to-rest event Rust sends | One clock only; the renderer keeps no timer for state. |
| 13 | No `listening` source beyond `UserTypingOrSpeaking` | renderer reports a boolean on transitions through `avatar.userActive` | The kit has the event but nothing to raise it; keystrokes are never sent. |
| 14 | `sleepy` through `InactivityTimeout`, raised by the harness | Rust raises it after 300 s | The issue's sleepy rule; the harness is Refract. |

## Risks and unknowns

1. **Where Rust sees a settled tool, thinking or error item** (GAP, T325). Fallback: derive `working` from status alone and keep `concerned` from the turn-error row; spec scenario 4 and the tool pose then need the second signal, so T325 reports before lane B closes.
2. **`mod.rs` at 600 lines.** T325 puts the tap in `avatar_tap.rs` and a one-line spawn; if the cap blocks it, a function moves to a sibling file first (net lines 0).
3. **ChatPane may not grow** (baseline 1264). The mount and gutter must replace existing lines or live in `PersonalAgentCharacter.tsx`.
4. **Art licence** (open for Stuart, clarification 6): frames are bundled in a public repo; the credit wording belongs in the About window (not in scope of lanes A or B).
5. **Idle cost** (T330): 32 strips at 30 fps is a few hundred thousand pixel copies a second; target at most 2% of one core in a focused pane (INFERENCE). If missed, drop to 20 fps for `idle` and `sleepy` (kinematics are `dt`-based).
6. **Vite asset URLs in vitest.** The renderer tests use the static table and never import the PNG (T302 note).
7. **Character polish (#3009, T396 to T427).** Three file-disjoint slices share only the `avatar.importPack` contract: Rust (import, motion, `xlarge` store), TS-core (bridge, validator, idle motion, size, CSS) and Picker-UI (Add tile, feedback, collision copy). The `zip` crate (pinned, `by_index` only) is the one new dependency; `Complexity Tracking` below is amended accordingly. The import never lets the renderer name a path (FR-089).

## Complexity Tracking

No constitution violation. New dependencies: none until #3009, which adds the `zip` crate (FR-090) with no capability or CSP change.

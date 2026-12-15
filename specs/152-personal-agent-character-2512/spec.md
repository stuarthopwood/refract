# Feature Specification: Personal Agent character from the AI Studio kit (#2512)

**Feature Branch**: `feat/2512-personal-agent-character`
**Created**: 2026-12-06
**Status**: Draft (clarified; see [Clarifications](#clarifications))
**Input**: Issue #2512 (grilled 2026-12-01, amended 2026-12-02), epic #2515, and the `Decided (Skippy, delegated by Stuart 2026-12-06)` comments on #2512 and [#2515](https://github.com/stuarthopwood/refract/issues/2515#issuecomment-7466304050): Stuart's Google AI Studio kit `skippy-avatar-ts-rust-kit.zip` (PNG frames, Canvas2D strip-warp animator, Rust state machine) replaces the inline SVG rig. [ADR 0027](../../docs/adr/0027-personal-agent-character-follows-the-ai-studio-kit.md) records the switch and supersedes [ADR 0020](../../docs/adr/0020-personal-agent-character-uses-rive.md). Tags: **[VERIFIED]** read in this worktree (`origin/main` at `eada10b54`) or in the kit; **[INFERENCE]** not read; **[GAP]** unknown, settled by the named task. Skippy-Brain note relied on: "Stuart requires Refract to stay free of personal and Skippy specific code" (see clarification 6).

## Summary

The Personal Agent's chat pane shows a small animated character in its bottom-right corner, just above the composer. It is one of six transparent RGBA PNG frames (idle, working, thinking, excited, surprised, concerned) chosen from the 14 emotions by the kit's `emotionToFrame` table and drawn on a canvas with the kit's strip-warp animator: bob, squash and stretch, hat bend, breathing, blinking, eye and mouth distortion. A Rust state machine (the kit's, ported into `src-tauri/src/avatar/`) turns the Personal Agent Session's lifecycle into a rest emotion and emits `avatar:state`; the renderer only draws what it is told. This slice (v1) ships the seven rest poses: idle, listening, thinking, working, waiting, concerned, sleepy. The seven reactions (happy, excited, amused, smug, confused, sad, surprised) are drawn by the animator and carried by the state machine, but nothing triggers them until #2513.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See the Personal Agent's state as a character (Priority: P1)

A developer opens the Personal Agent Session. A character sits in the bottom-right of the transcript, above the composer. It idles, then thinks, works, waits for them, and rests, in step with the Session.

**Why this priority**: It is the feature.

**Independent Test**: With the `avatar:state` event faked, a `working` rest emotion draws the `working` frame; `idle` draws `idle`; the canvas name reads "Personal Agent character, working".

**Acceptance Scenarios**:

1. **Given** the Personal Agent Session is open and "Show character" is on, **When** the pane renders, **Then** a 96 px canvas sits in the bottom-right corner of the transcript area above the composer, and the transcript has a right gutter so text never runs under it.
2. **Given** the Session goes `idle` to `working`, **Then** the rest emotion becomes `working` within one event round trip and the frame cross-fades to `working` over about 150 ms.
3. **Given** the Session needs the developer (`needs-you`), **Then** the character shows `waiting` (the kit's `thinking` frame).
4. **Given** the latest turn ended in an error, **Then** the character shows `concerned` until the next turn starts.
5. **Given** the Session is `stopped`, **Then** the character shows `idle`.
6. **Given** 5 minutes pass with no input and no status change, **Then** the character shows `sleepy` and wakes on the next event.
7. **Given** the developer starts typing in the composer, **Then** the character shows `listening` and returns to the Session-derived rest emotion when the draft is sent, cleared or abandoned.
8. **Given** a Project Session is focused, **Then** no character renders and no `avatar:state` is emitted for it.

### User Story 2 - It costs nothing when nobody is looking (Priority: P1)

**Acceptance Scenarios**:

1. **Given** the window is hidden, blurred or minimised, the pane is closed, the canvas is scrolled out of view, or the character is minimised, **Then** no animation frame is drawn and no timer runs for it.
2. **Given** two Personal Agent panes in the layout, **Then** only the focused one animates; the other draws one static frame.
3. **Given** a display with a device pixel ratio above 2, **Then** the canvas buffer uses 2 (capped); moving the window between displays re-evaluates it.
4. **Given** the idle character runs in a focused pane, **Then** the loop draws at most 30 frames a second.

### User Story 3 - It respects accessibility settings (Priority: P1)

**Acceptance Scenarios**:

1. **Given** the OS prefers reduced motion or the app's Reduce motion switch is on, **Then** the canvas shows one static frame per emotion with no bob, squash, blink, breathing or cross-fade, and no animation loop runs; changing the preference takes effect without a reload.
2. **Given** forced colours are active, **Then** the character shows the static `idle` frame with a `CanvasText` outline, whatever the emotion.
3. **Given** a screen reader, **Then** the canvas is `role="img"` named "Personal Agent character, <emotion>"; the name updates in place and is never a live region, so emotions are not announced; the status text elsewhere stays the source of state.
4. **Given** keyboard use, **Then** the only focusable control is the minimise button, named "Hide character", with a visible focus ring; the canvas is never focusable.
5. **Given** two emotions that share a frame (for example `idle` and `sleepy`), **Then** they differ by motion and dimming, never by colour alone; in reduced motion the difference is the dim factor of the static frame (1.4.1).

### User Story 4 - Hide it, show it, turn it off (Priority: P2)

**Acceptance Scenarios**:

1. **Given** the character, **When** the developer presses Hide character, **Then** it is removed from the corner (the gutter goes too), "Show character" in Settings > Personal Agent reads off, and focus moves to the composer. *(Amended 2026-12-10, see FR-030: Hide writes the persisted setting; there is no composer Show button and no per-pane choice.)*
2. **Given** Settings > Personal Agent, **Then** a "Show character" switch (default on, a missing key reads as on) hides the character everywhere when off, and turning it on again brings the character back in every Personal Agent pane, including one the developer hid with Hide character.
3. **Given** an older settings file with `personalAgentOrbChat`, **Then** it loads without error, the key is dropped at the next write, and no per-reply orb renders (it is retired).
4. **Given** the character is hidden, minimised or off, **Then** the composer orb and the Session-row orb behave as today.
5. **Given** the character was hidden with Hide character, **When** the developer turns Show character off and on in Settings, or only turns it on, **Then** the character is back in the corner and the gutter returns; there is no other control that restores it.

### Edge Cases

- **Out-of-order events**: a lower or equal `seq` for the same `agentId` is dropped. After the Session id changes the renderer's last `seq` resets.
- **A frame that has not loaded** draws the previous frame; nothing flashes empty.
- **Unknown emotion or frame key** in an event is dropped by the renderer's validation and logged without the event body.
- **Webview reload** asks Rust for the current state (`avatar.getState`) before the first draw, so the character never starts on a stale `idle`.
- **Manifest invalid** (cannot happen for the bundled one, which a test loads): the character does not render and the orb shows as today.
- **Hide then reload**: the character stays hidden after a reload and a restart, because Hide wrote the persisted setting; a settings file written before this change loads as before (a missing key still reads on).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The character renders in the bottom-right of the Personal Agent chat pane, above the composer, 96 CSS px, never covering the composer or the transcript text (right gutter). Only Personal Agent Sessions show it.
- **FR-002**: One animated instance app-wide: the focused Personal Agent pane.
- **FR-003**: *(Amended 2026-12-09, see FR-021 to FR-029.)* Each bundled character is six 512 px transparent RGBA PNG frames bundled as renderer assets and loaded from `'self'`. The 14 emotions map to the frames by the kit's `emotionToFrame` table, which every character shares. The CSP, capabilities and dependencies do not change.
- **FR-004**: The animator is the kit's strip-warp animator (`SkippyAvatar.tsx`, `presets.ts`): 32 strips (12 at 64 px or less), per-emotion kinematic targets, damped springs, frame cross-fade, pop on emotion change, eye and mouth distortion, blink and glow. Any difference is listed in [plan.md](./plan.md#changes-from-the-kit) with its reason.
- **FR-005**: A Rust state machine ported from the kit (`emotion.rs`, `state_machine.rs`, `manifest.rs`) lives in `src-tauri/src/avatar/`, not in a separate crate. It emits the kit's `avatar:state` payload `{ agentId, emotion, restEmotion, frameKey, ttlMs?, seq, reason? }` (camelCase); `seq` is monotonic per `agentId`.
- **FR-006**: The machine is driven from the Personal Agent Session's lifecycle (status, thinking, turn error, approval, inactivity, composer activity) by the mapping in [plan.md](./plan.md#state-mapping). `agentId` is the Session id.
- **FR-007**: After 300 s with no status change and no composer activity the rest emotion is `sleepy`; any event wakes it.
- **FR-008**: The renderer reports composer activity as a boolean through `avatar.userActive { sessionId, active }`, sent only on transitions (draft empty to non-empty, and non-empty to empty, sent, or blurred for 3 s). No keystroke or draft text is ever sent.
- **FR-009**: The manifest is parsed with `#[serde(deny_unknown_fields)]` and validated: schema version `1.0.0`, `id` and `shortName` non-empty and at most 64 characters, `canvasResolution` 512, `accentHex` a `#rrggbb` string, every landmark UV in `[0, 1]`, `frames` holding exactly the six frame keys with bare `*.png` file names (no path separator), and `emotionToFrame` holding all 14 emotions mapped to a frame key. A violation is a typed error naming the field, never a panic.
- **FR-010**: The canvas is `role="img"` with the accessible name "Personal Agent character, <emotion>" (not a live region). The minimise button has the accessible name "Hide character".
- **FR-011**: Reduced motion (OS preference or the app's Reduce motion switch, read through `src/renderer/lib/reducedMotion.ts`) draws a static frame per emotion with no loop; it reacts to changes live.
- **FR-012**: Forced colours draw the static `idle` frame with a `CanvasText` outline.
- **FR-013**: The loop is paused (cancelled, not spinning) while `document.hidden`, the window is blurred, the canvas is out of view (`IntersectionObserver`), the pane is closed or the character is hidden, and it is capped at 30 frames a second.
- **FR-014**: The canvas buffer is `size x min(devicePixelRatio, 2)` and follows DPR changes.
- **FR-015**: Settings > Personal Agent gains "Show character" (`personalAgentCharacter`, default on). `personalAgentOrbChat`, its Settings row, its Rust field and `AssistantMessageOrb` are removed. The Session-row and composer orbs and their switches stay.
- **FR-016**: *(Amended 2026-12-09, see FR-027 and SC-009.)* Frames are 512 px PNG with alpha kept, with no new runtime or build dependency. The original kit frames were 1024 px and were downscaled; the six-character set is Stuart's own 512 px art.
- **FR-017**: A new ADR records the switch and supersedes ADR 0020; ADR 0020 is marked superseded; `docs/PLAN.md` and `CONTEXT.md` follow.
- **FR-018**: Tests are required (AGENTS.md "Testing"): every task names the tests it adds, co-located with the code. Files stay under 600 lines (`check:file-size`); comments are why-only (`check:comment-density`).
- **FR-019**: The renderer lane needs no cargo and the Rust lane needs no renderer build; they meet only at [contracts/avatar-ipc.md](./contracts/avatar-ipc.md).
- **FR-020**: Nothing the character shows or sends carries transcript, prompt, tool or approval text: `reason` is never set in v1 and the renderer never displays it.
- **FR-021**: The bundle ships six characters, each with the same six frames (`idle`, `working`, `thinking`, `excited`, `surprised`, `concerned`). Character id to display name: `bot-1` Bolt (default), `bot-2` Cog, `bot-3` Pixel, `bot-4` Rivet, `girl-1` Juno, `holo-1` Halo. The art is Stuart's own.
- **FR-022**: Settings > Personal Agent gains a **Character** picker under **Show character**. It is the shared `RadioGroup` with a new `tile` variant, one tile per character showing its `idle` frame and display name. The selection is stored as `personalAgentCharacterId` and applies to every Personal Agent pane.
- **FR-023**: The picker is accessible: each option has an accessible name (the display name), a visible focus ring, and a selected state that survives forced colours (not colour alone). The whole picker is disabled while **Show character** is off.
- **FR-024**: `bot-1` (Bolt) is the default when the setting is missing.
- **FR-025**: An unknown or removed stored id resolves to `bot-1` in Rust (`resolve()`), without an error, a log of the stored value, or a settings rewrite. `settings.setPersonalAgentCharacterId` rejects an unknown id with `invalid-argument`.
- **FR-026**: Rust serves `avatar.getCharacters` returning `{ defaultCharacterId, characters[] }` (id, display name per character) and `avatar.getManifest` for the selected character. `resources/character/manifest.json` becomes a catalog (`defaultCharacterId` plus six characters) and keeps the FR-009 validation per character.
- **FR-027**: Character frames are loaded lazily, one character's six frames at a time, and are not part of the startup chunk. Total frame bytes across the six characters are at most 6 MB (actual 5,320,910 bytes), so the frames stay PNG and no WebP conversion is made.
- **FR-028**: The About window credits the art: "Character art by Stuart Hopwood".
- **FR-029**: The Skippy-likeness frames, their manifest entry and any preset or identifier naming them are removed from the bundle. The source survives only as the kit zip attached to [#2515 comment 7466304050](https://github.com/stuarthopwood/refract/issues/2515#issuecomment-7466304050), the source for Stuart's personal pack (#2514).
- **FR-030**: *(Added 2026-12-10, issue #2873.)* Hide character and the Settings "Show character" switch are one setting. Hide calls `settings.setPersonalAgentCharacter(false)` through the settings store, the switch is the only way back on, and focus after Hide moves to the composer. The per-Session in-memory hidden flag, the composer status line "Show character" button, its CSS rule and the control focus hand-off between Hide and Show are removed. FR-015 and US4 scenario 1 are amended in place. No Rust, IPC or contract change.

### Key Entities

- **Character**: the Personal Agent's animated figure (glossary in `CONTEXT.md`).
- **Rest emotion / reaction**: the kit's persistent and short-lived emotions (7 and 7).
- **Frame key**: one of `idle`, `working`, `thinking`, `excited`, `surprised`, `concerned`.
- **Avatar manifest**: landmarks, crop and emotion-to-frame map, validated in Rust and served as `avatar.getManifest`.

## Success Criteria *(mandatory)*

- **SC-001**: With a faked bridge, each of the 7 rest emotions draws the frame the kit's table names (unit test over all 14).
- **SC-002**: The Rust machine passes the kit's tests plus the tests in tasks.md; the manifest test rejects an unknown field, a missing emotion and a path in a frame name.
- **SC-003**: Reduced motion and forced colours each leave no `requestAnimationFrame` pending (renderer test with a spy).
- **SC-004**: A hidden document, a blurred window, an off-screen canvas and a hidden character each leave no `requestAnimationFrame` pending, and drawing resumes on return.
- **SC-005**: *(Amended 2026-12-09, see SC-009.)* Each character's six frames are 512 x 512 RGBA with a non-opaque corner pixel (a test reads the files).
- **SC-006**: `tauri.conf.json`, `capabilities/` and `package.json` dependencies are unchanged by the story (diff proof in the join task).
- **SC-007**: *(Amended 2026-12-10, see FR-030.)* Live check on a debug build: all seven rest poses are seen in the corner, Hide character removes it and turns the Settings switch off, turning the switch on brings it back, forced colours and reduced motion behave, and the idle main-thread cost in a focused pane is recorded (target at most 2% of one core, **[INFERENCE]** target, measured by T330).
- **SC-008**: `pnpm ci:local` is green with no skipped step.
- **SC-009**: The six characters' 36 frames total at most 6 MB (actual 5,320,910 bytes), asserted by a test that reads the files.
- **SC-010**: An unknown stored id resolves to `bot-1` and a settings file carrying one loads without error (Rust unit test); `settings.setPersonalAgentCharacterId` rejects it.
- **SC-011**: The Character picker has one named option per character, a visible focus ring, a selected state that is not colour alone and holds in forced colours, and is disabled while Show character is off (renderer tests; live check).
- **SC-012**: The startup chunk contains no character frame (build-output check); frames load on demand.
- **SC-013**: *(Added 2026-12-10.)* A renderer test proves that pressing Hide character calls the settings store's `setPersonalAgentCharacter(false)` and moves focus to the composer, that the corner renders only while that setting is on, and that no hidden-flag module, Show button or `.show-character-button` rule remains in the source (grep in the gate task).

## Assumptions

- The Session lifecycle signals Rust already has (status watch channel, transcript `Thinking` and `TurnError` items) are enough; [GAP] where the transcript signals are tapped is settled by T325.
- *(Amended 2026-12-09.)* The art is Stuart's own and ships under the credit in FR-028; the Skippy-likeness art is not bundled (FR-029).
- #2513 (reactions) and #2514 (user packs) build on this slice and are not part of it.

## Clarifications

Decided (Skippy, delegated by Stuart 2026-12-06), unattended; the grill outcomes of #2512 and the `Decided` comments are inputs, not re-asked.

1. **Kit over plan.** The kit's design is followed; every difference is a row in plan.md "Changes from the kit". Where the 2026-12-01/02 issue text and the 2026-12-06 `Decided` comment disagree, the comment wins (accessible name instead of `aria-hidden`; forced colours show the idle frame, not the orb).
2. **Spec folder.** `specs/152-personal-agent-character-2512/` (next free number on `origin/main`); ADR 0027 (next free). Task ids start at T301.
3. **Rest poses only in v1.** The full machine, enums and `avatar:state` payload (including reactions and `ttlMs`) are ported because #2513 consumes them unchanged; v1 sends no reaction. If clippy flags an unused item, the task removes that item (no `allow(dead_code)`) and notes it for #2513.
4. **Where `listening` comes from.** The kit has `UserTypingOrSpeaking`; the issue says "the user is typing". The renderer sends a boolean on transitions (FR-008) so Rust stays the one source of the rest emotion. Voice-driven `listening` arrives with spec 150.
5. **Hide and restore.** *(Superseded 2026-12-10 by clarification 14: Hide writes the persisted switch and the composer Show button is gone.)* The issue gives a minimise button and a composer orb but no way back. A per-pane, non-persisted Hide character button and a Show character button in the composer status line cover it; "Show character" in Settings is the persistent switch.
6. **Names and the licence.** Stuart's own note says Refract carries no Skippy-specific code or persona references, while the `Decided` comment ships the kit's "Skippy Hybrid" art as the bundled default. The art ships as the comment says; code identifiers, the manifest `id` (`default`), `name` ("Default character"), component names and the accessible name are neutral. **Open for Stuart**: confirm the art may ship in a public build and the About credit wording (the issue asks for a licence credit); not blocking the spec.
7. **Frame rate.** The kit loop runs at display rate all day; the loop is capped at 30 fps and paused whenever nobody sees it, because the animator's damping is `dt`-based and loses nothing.
8. **`reason` is unused.** The kit's `reason` carries prompts, summaries and tool names; v1 omits it to keep transcript content out of events (FR-020).
9. **Reload.** `avatar.getState(sessionId)` returns the last snapshot so a reload starts on the true state.
10. **Settings migration.** Removing `personalAgentOrbChat` follows the existing unknown-key rule of the settings store; [GAP] T328 reads how the store drops removed keys and adds the test.
11. **Lane split.** Renderer lane A (no cargo), Rust lane B (cargo, one cargo job at a time on the shared cache), join C. Settings is the only file family both touch: lane B owns the Rust field and wire, lane A owns the renderer model, both against the contract.
12. **Tooling for the downscale.** Windows PowerShell with `System.Drawing` (bicubic, 32-bit ARGB): present on the dev machine, adds no dependency, and the script is committed with the source hashes so the step is repeatable.
13. **Six-character catalog (converge, 2026-12-09).** Decided (Skippy, delegated by Stuart 2026-12-09) on #2512: the bundled Skippy-likeness frames are replaced by Stuart's six characters (FR-021); the picker is disabled while Show character is off (FR-023); frames stay PNG at 512 px because 5,320,910 bytes is under 6 MB (FR-027); an unknown id falls back to `bot-1` (FR-025). This supersedes clarification 6: the art-licence question closes with the About credit (FR-028) and the Skippy source moves to the personal pack (#2514, FR-029). Clarification 2's task ids continue at T332; FR-003, FR-016, SC-005 and the plan's "Changes from the kit" rows 1 and 2 are amended in place.
14. **Hide and the switch are one key (converge, 2026-12-10, Stuart, grill).** Decided (Stuart, grill-with-docs 2026-12-10) on #2873: the chat-corner Hide button turns off the persisted `personalAgentCharacter` the Settings switch writes, so there is one key and no second state; Settings is the only way back, so the composer Show character button goes with the in-memory hidden set (`characterHidden.ts`); focus after Hide goes to the composer; milestone v1, priority p2. This supersedes clarification 5 and amends FR-015, US4 scenarios 1 and 2, SC-007 (minimise and Show character: Hide and the switch) and the plan's `PersonalAgentCharacter.tsx` entry. Task ids continue at T344.

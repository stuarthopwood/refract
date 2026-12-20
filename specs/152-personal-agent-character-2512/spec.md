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

1. **Given** the Personal Agent Session is open and the **Chat corner** switch is on (the former "Show character", FR-031), **When** the pane renders, **Then** a canvas at the Chat corner size (Medium, 128 CSS px, unless the developer chose another; FR-032) sits in the bottom-right corner of the transcript area above the composer, and the transcript has a right gutter that follows that size so text never runs under it (FR-038). *(Amended 2026-12-10, issue #2874: the fixed 96 px is gone.)*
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
2. **Given** Settings > Personal Agent, **Then** a "Show character" switch (default on, a missing key reads as on) hides the character everywhere when off, and turning it on again brings the character back in every Personal Agent pane, including one the developer hid with Hide character. *(Amended 2026-12-10, issue #2874: the switch is labelled **Chat corner** and hides only the corner; the Session list placements have their own switches, FR-031.)*
3. **Given** an older settings file with `personalAgentOrbChat`, **Then** it loads without error, the key is dropped at the next write, and no per-reply orb renders (it is retired).
4. **Given** the character is hidden, minimised or off, **Then** the composer orb and the Session-row orb behave as today.
5. **Given** the character was hidden with Hide character, **When** the developer turns Show character off and on in Settings, or only turns it on, **Then** the character is back in the corner and the gutter returns; there is no other control that restores it.
### User Story 5 - Put the character where I want it, at the size I want (Priority: P2)

*(Added 2026-12-10, issue #2874, grilled with Stuart.)* The character is no longer one fixed 96 px figure in one place. It can sit in the chat corner, in the Personal Agent row of the Session list, and above **Add project**, each placement with its own switch and its own size, and it stays crisp at every size.

**Why this priority**: polish on a shipped feature (#2512, #2873); nothing changes for a developer who touches no setting.

**Independent Test**: with the settings store faked, turning **Session list row** on renders one canvas in the Personal Agent row at 128 CSS px with smoothing off and a 128 or 256 px backing store; choosing Large makes it 256 and the row taller.

**Acceptance Scenarios**:

1. **Given** Settings > Personal Agent > Character, **Then** it shows three switches, **Chat corner**, **Session list row** and **Above Add project**, each with a Small / Medium / Large size picker beside it that applies when its switch is on.
2. **Given** an older settings file with none of the new keys, **Then** it loads without error, **Chat corner** keeps its stored value (a missing `personalAgentCharacter` still reads on), **Session list row** and **Above Add project** read off, and every size reads Medium.
3. **Given** **Session list row** is on and the Personal Agent Session exists, **Then** the character renders in the Personal Agent row at its size, the row grows to fit it, and nothing is clipped.
4. **Given** **Above Add project** is on and the Personal Agent Session exists, **Then** the character renders in the Session list footer above the **Add project** button at its size.
5. **Given** the Personal Agent Session does not exist, **Then** neither Session list placement renders a character; the existing placeholder button and the row orb (`personalAgentOrbRow`) are unchanged.
6. **Given** a size of Small, Medium or Large, **Then** the canvas is 64, 128 or 256 CSS px, image smoothing is off, and the backing store is a whole divisor of 512 (never a fractional scale) at device pixel ratios 1, 1.25, 1.5 and 2.
7. **Given** the Session list is narrower than the chosen size, **Then** the character shows at the largest whole divisor of 512 that fits and grows back when the list widens (FR-037).
8. **Given** the pointer is over the Chat corner character, or keyboard focus is on its Hide button, **Then** a 24 px Hide button is visible; otherwise it is invisible but stays in the tab order; pressing it turns **Chat corner** off (FR-035).
9. **Given** the Chat corner size is Large, **Then** the transcript gutter widens to clear it (FR-038).
10. **Given** only a Session list placement is on, **Then** the **Character** picker is enabled (FR-040).
11. **Given** any placement (Chat corner, Session list row or Above Add project), **Then** its canvas is `role="img"` with the accessible name "Personal Agent character, <emotion>" and keeps the reduced-motion fallback; it is not `aria-hidden` (FR-010, FR-040).


### Edge Cases

- **Out-of-order events**: a lower or equal `seq` for the same `agentId` is dropped. After the Session id changes the renderer's last `seq` resets.
- **A frame that has not loaded** draws the previous frame; nothing flashes empty.
- **Unknown emotion or frame key** in an event is dropped by the renderer's validation and logged without the event body.
- **Webview reload** asks Rust for the current state (`avatar.getState`) before the first draw, so the character never starts on a stale `idle`.
- **Manifest invalid** (cannot happen for the bundled one, which a test loads): the character does not render and the orb shows as today.
- **Hide then reload**: the character stays hidden after a reload and a restart, because Hide wrote the persisted setting; a settings file written before this change loads as before (a missing key still reads on).
- **Narrow Session list** *(2026-12-10, #2874)*: the placement shows at the largest whole divisor of 512 (…, 32, 64, 128, 256) that does not exceed both the chosen size and the width the slot has, so Large in a 200 px slot draws at 128 and in a 100 px slot at 64. Dragging the list wider or narrower re-fits without a reload and never fractionally scales.
- **No Personal Agent Session**: with any Session list switch on, nothing renders (no empty box, no reserved height); the row keeps its normal height and the placeholder button stays.
- **Only the corner is off**: the corner and its gutter are gone, the other placements and the picker are unaffected.
- **Invalid stored size**: any value other than `small`, `medium` or `large` (wrong type, other string, `null`) reads as Medium without an error and without rewriting the file on open; a missing size key reads as Medium.
- **Several placements on at once**: all three show the same Session's state; each follows the loop gate on its own (FR-013), so a placement scrolled out of view or in a blurred window is static. This amends FR-002 for the Session list placements (see FR-036).
- **DPR change** (moving the window between displays): each placement recomputes its backing store through the FR-033 rule.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The character renders in the bottom-right of the Personal Agent chat pane, above the composer, at the **Chat corner** size (FR-032; Medium, 128 CSS px by default), never covering the composer or the transcript text (right gutter, FR-038). Only Personal Agent Sessions show it. *(Amended 2026-12-10, issue #2874: it was a fixed 96 CSS px.)*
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
- **FR-014**: *(Amended 2026-12-10, see FR-033.)* The canvas buffer is a whole divisor of 512 chosen from the placement size and `min(devicePixelRatio, 2)`, and follows DPR changes. It was `size x min(devicePixelRatio, 2)`, which is fractional (a 96 px canvas at DPR 1.25 is 120 px) and resamples the 512 px art at a non-integer scale.
- **FR-015**: Settings > Personal Agent gains **Chat corner** (`personalAgentCharacter`, default on; labelled "Show character" until #2874, see FR-031). `personalAgentOrbChat`, its Settings row, its Rust field and `AssistantMessageOrb` are removed. The Session-row and composer orbs and their switches stay.
- **FR-016**: *(Amended 2026-12-09, see FR-027 and SC-009.)* Frames are 512 px PNG with alpha kept, with no new runtime or build dependency. The original kit frames were 1024 px and were downscaled; the six-character set is Stuart's own 512 px art.
- **FR-017**: A new ADR records the switch and supersedes ADR 0020; ADR 0020 is marked superseded; `docs/PLAN.md` and `CONTEXT.md` follow.
- **FR-018**: Tests are required (AGENTS.md "Testing"): every task names the tests it adds, co-located with the code. Files stay under 600 lines (`check:file-size`); comments are why-only (`check:comment-density`).
- **FR-019**: The renderer lane needs no cargo and the Rust lane needs no renderer build; they meet only at [contracts/avatar-ipc.md](./contracts/avatar-ipc.md).
- **FR-020**: Nothing the character shows or sends carries transcript, prompt, tool or approval text: `reason` is never set in v1 and the renderer never displays it.
- **FR-021**: The bundle ships six characters, each with the same six frames (`idle`, `working`, `thinking`, `excited`, `surprised`, `concerned`). Character id to display name: `bot-1` Bolt (default), `bot-2` Cog, `bot-3` Pixel, `bot-4` Rivet, `girl-1` Juno, `holo-1` Halo. The art is Stuart's own.
- **FR-022**: Settings > Personal Agent gains a **Character** picker under **Show character**. It is the shared `RadioGroup` with a new `tile` variant, one tile per character showing its `idle` frame and display name. The selection is stored as `personalAgentCharacterId` and applies to every Personal Agent pane.
- **FR-023**: The picker is accessible: each option has an accessible name (the display name), a visible focus ring, and a selected state that survives forced colours (not colour alone). The whole picker is disabled while no placement is on (amended 2026-12-10, issue #2874; it read "while Show character is off").
- **FR-024**: `bot-1` (Bolt) is the default when the setting is missing.
- **FR-025**: An unknown or removed stored id resolves to `bot-1` in Rust (`resolve()`), without an error, a log of the stored value, or a settings rewrite. `settings.setPersonalAgentCharacterId` rejects an unknown id with `invalid-argument`.
- **FR-026**: Rust serves `avatar.getCharacters` returning `{ defaultCharacterId, characters[] }` (id, display name per character) and `avatar.getManifest` for the selected character. `resources/character/manifest.json` becomes a catalog (`defaultCharacterId` plus six characters) and keeps the FR-009 validation per character.
- **FR-027**: Character frames are loaded lazily, one character's six frames at a time, and are not part of the startup chunk. Total frame bytes across the six characters are at most 6 MB (actual 5,320,910 bytes), so the frames stay PNG and no WebP conversion is made.
- **FR-028**: The About window credits the art: "Character art by Stuart Hopwood".
- **FR-029**: The Skippy-likeness frames, their manifest entry and any preset or identifier naming them are removed from the bundle. The source survives only as the kit zip attached to [#2515 comment 7466304050](https://github.com/stuarthopwood/refract/issues/2515#issuecomment-7466304050), the source for Stuart's personal pack (#2514).
- **FR-030**: *(Added 2026-12-10, issue #2873.)* Hide character and the Settings "Show character" switch are one setting. Hide calls `settings.setPersonalAgentCharacter(false)` through the settings store, the switch is the only way back on, and focus after Hide moves to the composer. The per-Session in-memory hidden flag, the composer status line "Show character" button, its CSS rule and the control focus hand-off between Hide and Show are removed. FR-015 and US4 scenario 1 are amended in place. No Rust, IPC or contract change.
- **FR-031**: *(Added 2026-12-10, issue #2874.)* Settings > Personal Agent > Character shows three independent persisted switches, each following the per-placement pattern of the orb switches (`features/personal-agent/useAgentOrb.ts`): **Chat corner** (`personalAgentCharacter`, default on; this is the existing "Show character" key, so existing users keep their choice), **Session list row** (`personalAgentCharacterRow`, default off) and **Above Add project** (`personalAgentCharacterFooter`, default off). A missing or non-boolean key reads as its default, so an upgrade changes nothing for an existing user.
- **FR-032**: Each placement has its own size: `personalAgentCharacterCornerSize`, `personalAgentCharacterRowSize`, `personalAgentCharacterFooterSize`, each `'small' | 'medium' | 'large'` meaning 64, 128 and 256 CSS px, default `'medium'`. A missing key reads as `'medium'` and so does an invalid stored value (wrong type or unknown string), without an error. All three sizes divide the 512 px art by a whole number (8, 4, 2).
- **FR-033**: The character renders crisp at every size: `imageSmoothingEnabled = false` on the visible canvas and on the 512 px buffer, and the backing store is always a whole divisor of 512 (64, 128, 256 or 512), never a fractional scale. The backing size is the smallest of 64, 128, 256 and 512 that is at least `cssSize x min(devicePixelRatio, 2)` **[INFERENCE]**; the visual check of SC-018 on the real assets at Small, Medium and Large at DPR 1 and 2 confirms the rule or changes it (if aliasing shows, the buffer is pre-scaled by the whole factor with a box filter and smoothing stays off for the final blit). Both are pure functions with unit tests across DPR 1, 1.25, 1.5 and 2.
- **FR-034**: The Session list row grows to fit the chosen size while **Session list row** is on and the Personal Agent Session exists; the character is not clipped. **Above Add project** shows the character above the **Add project** button at its size. The character slot lives in the `PersonalAgentRow` file or a new component file, never in `SessionRow.tsx` (near its size baseline).
- **FR-035**: *(Amends FR-030's Hide button.)* The Hide button is the shared `IconButton` at `size="icon-xs"` (24 px, WCAG 2.2 SC 2.5.8) with the `size-9` override removed. It is visible on pointer hover over the character and on keyboard focus (`:focus-visible`), and otherwise invisible by opacity only (never `display: none` or `visibility: hidden`), so it stays in the tab order whenever the corner renders. Its `aria-label` equals its tooltip text, "Hide character". It turns off **Chat corner** only (the #2873 behaviour); it does not touch the Session list switches.
- **FR-036**: The Session list placements show only while the Personal Agent Session exists, by the same availability rule as the corner (`useCharacterAvailable`). The placeholder button and the row orb (`personalAgentOrbRow`) are unchanged. Amends FR-002 **[INFERENCE: the grill did not say how several visible placements animate]**: the focused Personal Agent pane's corner remains the only animated corner; each Session list placement animates while it passes the loop gate (FR-013) and otherwise draws one static frame; all placements read the one `avatar:state` stream. T330's idle-cost method is repeated with all three on.
- **FR-037**: If the Session list slot is narrower or shorter than the chosen size, the placement shows at the largest whole divisor of 512 that does not exceed the chosen size, the slot width and the slot's height budget (`fitSize`, pure, unit-tested), re-evaluated when the list resizes. The height budget is 25% of the Session list's height per slot, so the row and the footer together stay within half of it; nothing is drawn below 32 px, and the slot then holds no character. The backing store then follows FR-033 for the fitted size. The slot measurement (the row slot and the footer slot) is one `ResizeObserver` on the slot and its `nav`, and is settled against `docs/design/layout-rules.md` (R1-R10, narrow-pane blueprints). *(Amended 2026-12-15, issue #2874: height budget and 32 px floor added; the earlier floor was 8 px.)* Limitation: at a fractional DPR (1.25, 1.5) the browser resamples the whole-divisor backing store to the device pixel grid, so the figure is crisp at DPR 1 and 2 only.
- **FR-038**: The Chat corner's transcript gutter and its width threshold in `character.css` (7.5 rem above a 32 rem container) follow the **Chat corner** size, so a Large character never covers transcript text; with the corner off there is no gutter. This also covers the gutter part of #2846. *(Amended 2026-12-20, see FR-042: the gutter applies to the last transcript block only.)*
- **FR-039**: Settings contract: `settings.setPersonalAgentCharacterPlacement(placement: 'row' | 'footer', enabled: boolean)` and `settings.setPersonalAgentCharacterSize(placement: 'corner' | 'row' | 'footer', size: 'small' | 'medium' | 'large')` each return `Result<Settings>` and reject any other argument with `invalid-argument` (the corner switch keeps `settings.setPersonalAgentCharacter`). Rust types and parsing live in a new `src-tauri/src/store/personal_agent_character_placements.rs`; `settings.rs` (598 lines) may not grow net, so its new fields, parse call, write call and `KNOWN_FIELDS` entries are offset by moving existing lines out. TypeScript: channels in `src/shared/ipc-avatar.ts`, the bridge in `src/tauri-bridge/avatar.ts`, model fields in `src/shared/model.ts`, setters in `settings-store.ts`; `check:parity` covers the two new request names. See [contracts/avatar-ipc.md](./contracts/avatar-ipc.md#settings).
- **FR-040**: The **Character** picker (FR-022, FR-023) reads "any placement on" rather than `personalAgentCharacter`, so it is not disabled when only a Session list placement is on. Every placement keeps the canvas's `role="img"` and its accessible name (FR-010) and the reduced-motion fallback (#2512); the character is never `aria-hidden` (Stuart, 2026-12-15, clarification 15 decision 5). The forced-colours outline of `character.css` applies to every placement; the size pickers and switches are labelled, keyboard operable and show their state. Every placement is one shared component taking a size and a placement (`AgentCharacter`-style), built from shared `IconButton`, `SettingSwitchRow` and a shared select or segmented control, not three copies (AGENTS.md "Reusable UI components"). New and changed logic has co-located unit tests.
- **FR-041**: *(Added 2026-12-15, issue #2937.)* Removing a Personal Agent Session leaves its character untracked: the status tap tracks a Session once, in `avatar_tap::start` or, when the registry is contended, in its deferred task, and that deferred track happens only through `SessionManager::track_avatar_if_live`, which checks the agent is still registered under the `agents` lock `remove_agent` takes before it untracks. `avatar_tap::run` never tracks.
- **FR-042**: *(Added 2026-12-20, issue #2846, D1.)* The gutter of FR-038 is reserved only on the last transcript block, where the character sits, not on every message. If the transcript DOM makes a last-block selector unreliable (a virtualised list), the container threshold of `character.css` rises to 40 rem instead, and the change records which of the two shipped and why.
- **FR-043**: *(Added 2026-12-20, issue #2846, D2.)* The Settings character row description says, in plain words, that the character is hidden when the chat pane is narrow (below the container threshold of FR-042: 32 rem, or 40 rem if that fallback ships). It does not mention Show character.
- **FR-044**: *(Added 2026-12-20, issue #2846, D3.)* While the character catalogue loads, the Character picker renders a placeholder of the same height as the loaded picker, so the Settings page does not shift when the tiles arrive.
- **FR-045**: *(Added 2026-12-20, issue #2846, D4.)* The picker tile's ring backing follows the tile state: `group-hover/radio-item:bg-muted` on hover and `group-disabled/radio-item:bg-background` when disabled.
- **FR-046**: *(Added 2026-12-20, issue #2846, D5.)* When the catalogue load fails, the picker's note has `role="status"`, "Applies at once." is not shown, and a **Retry** button built from the shared `Button` component reloads the catalogue.
- **FR-047**: *(Added 2026-12-20, issue #2846, D6.)* The tile's image well is `aspect-square h-auto` and the tile has `pt-6`, so the 16 px selection ring does not clip the well's corner at 6 columns.
- **FR-048**: *(Added 2026-12-20, issue #2846, D7.)* The picker's disabled note variable is named `showDisabledNote` (it was `hiddenNote`, which reads as the opposite). `FLOATING_ICON_BUTTON_CLASS` moves out of `ui/message-scroller` into a shared module under `src/renderer/components/`, and every importer (`FloatingScrollButton.tsx`, `MessageStepButtons.tsx`, `PersonalAgentCharacter.tsx`, `message-scroller.tsx`) is updated, with no re-export left behind.
- **FR-049**: *(Added 2026-12-20, issue #2846, D8.)* The renderer keeps no second copy of the default character id: `DEFAULT_CHARACTER_ID` in `characterAssets.ts` is removed and the fallback uses the catalogue's `defaultCharacterId` (FR-026). `FRAME_REFERENCE` in `scripts/check-startup-chunk.mjs` is built from `AVATAR_FRAME_KEYS` instead of the hand-copied frame names.
- **FR-050**: *(Added 2026-12-20, issue #2846, D9.)* In `useCharacterState`, a failed newest refresh keeps the last good value rather than clearing it, and the hook carries no `react-hooks/exhaustive-deps` suppression.
- **FR-051**: *(Added 2026-12-20, issue #2846, D10.)* `avatar_tap.rs` skips the initial-status seed when the pose already has a snapshot, so a late seed cannot overwrite a newer state. `untrack` keeps no generation check, because Session ids are never reused; a one-line why comment says so.
- **FR-052**: *(Added 2026-12-20, issue #2846, D11.)* Tests: `CharacterCanvas` is proven to load through `loadCharacterImagesOrDefault`; the picker aborts its catalogue load on unmount; the swap-if-id-changed decision (`loaded?.characterId !== characterId` in `CharacterCanvas.tsx`) is a pure function with its own test; the sync-tracking assertion in `avatar_tap.test.rs` is strengthened to fail when tracking is skipped.
- **FR-053**: *(Added 2026-12-20, issue #2846, D12.)* `scripts/literal-colours-baseline.json` allows 2 literal colours in `drawCharacter.ts`; a one-line why comment at the computed canvas gradients there records the reason.
- **FR-054**: *(Added 2026-12-20, issue #2846, D14.)* `ManualReaction` stays inert in v1: no caller raises it. The character manifest is published on change (when the selected character changes), not once at start-up. This rule is confirmed on #2513 when reactions arrive.
- **FR-055**: *(Added 2026-12-20, issue #2846, D15.)* At 200% zoom the picker tile's visible label is the manifest `shortName`, wraps (`line-clamp-2`, no `truncate`) instead of cutting off, and the tile's `aria-label` stays the full `name`. The tile has no `title`, since the text no longer truncates.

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
- **SC-014**: *(Added 2026-12-10, issue #2874.)* Unit tests prove the defaults and an older settings file: **Chat corner** reads on, **Session list row** and **Above Add project** read off, every size reads Medium (renderer model and Rust store); an invalid stored size reads Medium; each switch and size round-trips through the store without touching the others; the unrecognised-keys bag never holds the five new keys.
- **SC-015**: `settings.setPersonalAgentCharacterPlacement` and `settings.setPersonalAgentCharacterSize` accept only their documented arguments and return `invalid-argument` for anything else (Rust tests per handler; `check:parity` passes).
- **SC-016**: Pure-function tests across DPR 1, 1.25, 1.5 and 2 for Small, Medium and Large prove the backing size is always one of 64, 128, 256, 512 and is at least `cssSize x min(DPR, 2)` capped at 512; a renderer test proves smoothing is off on the visible canvas and the buffer; `fitSize` tests cover chosen 256, 128 and 64 against slot widths 40, 64, 100, 200, 300.
- **SC-017**: A renderer test proves the Hide button is the shared `IconButton` at `icon-xs`, carries no `size-9`, is not `display: none` or `visibility: hidden` when unfocused, is the only focusable control in the corner, and calls `setPersonalAgentCharacter(false)` once; the corner's gutter style follows the corner size for all three sizes.
- **SC-018**: Live check on a debug build with evidence attached to the PR: the real assets at Small, Medium and Large at DPR 1 and 2 show no resample artifacts; the Session list row grows and clips nothing; **Above Add project** shows above the button; a narrow list shows the fitted size; both Session list placements are absent with no Personal Agent Session; the Large corner leaves transcript text clear.
- **SC-019**: Renderer tests prove each Session list placement renders only while the Personal Agent Session exists and its switch is on, the picker is enabled when only a Session list switch is on, and `SessionRow.tsx` and `ChatPane.tsx` do not grow (`check:file-size`).
- **SC-020**: *(Added 2026-12-15, issue #2937.)* Rust tests prove a deferred track that lands after `remove_agent` is dropped and leaves the character untracked, a live agent is still tracked by it, and `run` leaves an untracked Session untracked; the `removing_a_personal_agent_stops_tracking_its_character` test waits for the track instead of assuming it ran.
- **SC-021**: *(Added 2026-12-20, issue #2846.)* Co-located tests prove FR-042 to FR-052 and FR-055 (the last-block gutter or the 40 rem threshold, the Settings hint, the picker placeholder, ring classes, load-failure note and Retry, image well classes, label and `aria-label`, `showDisabledNote`, the shared `FLOATING_ICON_BUTTON_CLASS` importers, the catalogue default, `FRAME_REFERENCE` derived from `AVATAR_FRAME_KEYS`, the last-good refresh, the seed skip, and the D11 tests); each fails before its change and passes after.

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
6. **Names and the licence.** Stuart's own note says Refract carries no Skippy-specific code or persona references, while the `Decided` comment ships the kit's "Skippy Hybrid" art as the bundled default. The art ships as the comment says; code identifiers, the manifest `id` (`default`), `name` ("Default character"), component names and the accessible name are neutral. The art-licence and About-credit question is closed by clarification 13 (FR-028, FR-029).
7. **Frame rate.** The kit loop runs at display rate all day; the loop is capped at 30 fps and paused whenever nobody sees it, because the animator's damping is `dt`-based and loses nothing.
8. **`reason` is unused.** The kit's `reason` carries prompts, summaries and tool names; v1 omits it to keep transcript content out of events (FR-020).
9. **Reload.** `avatar.getState(sessionId)` returns the last snapshot so a reload starts on the true state.
10. **Settings migration.** Removing `personalAgentOrbChat` follows the existing unknown-key rule of the settings store; [GAP] T328 reads how the store drops removed keys and adds the test.
11. **Lane split.** Renderer lane A (no cargo), Rust lane B (cargo, one cargo job at a time on the shared cache), join C. Settings is the only file family both touch: lane B owns the Rust field and wire, lane A owns the renderer model, both against the contract.
12. **Tooling for the downscale.** Windows PowerShell with `System.Drawing` (bicubic, 32-bit ARGB): present on the dev machine, adds no dependency, and the script is committed with the source hashes so the step is repeatable.
13. **Six-character catalog (converge, 2026-12-09).** Decided (Skippy, delegated by Stuart 2026-12-09) on #2512: the bundled Skippy-likeness frames are replaced by Stuart's six characters (FR-021); the picker is disabled while Show character is off (FR-023); frames stay PNG at 512 px because 5,320,910 bytes is under 6 MB (FR-027); an unknown id falls back to `bot-1` (FR-025). This supersedes clarification 6: the art-licence question closes with the About credit (FR-028) and the Skippy source moves to the personal pack (#2514, FR-029). Clarification 2's task ids continue at T332; FR-003, FR-016, SC-005 and the plan's "Changes from the kit" rows 1 and 2 are amended in place.
14. **Hide and the switch are one key (converge, 2026-12-10, Stuart, grill).** Decided (Stuart, grill-with-docs 2026-12-10) on #2873: the chat-corner Hide button turns off the persisted `personalAgentCharacter` the Settings switch writes, so there is one key and no second state; Settings is the only way back, so the composer Show character button goes with the in-memory hidden set (`characterHidden.ts`); focus after Hide goes to the composer; milestone v1, priority p2. This supersedes clarification 5 and amends FR-015, US4 scenarios 1 and 2, SC-007 (minimise and Show character: Hide and the switch) and the plan's `PersonalAgentCharacter.tsx` entry. Task ids continue at T344.
15. **Three placements, sizes and a smaller Hide (converge, 2026-12-10, Stuart, grill).** Decided (Stuart, grill-with-docs 2026-12-10) on #2874, all resolved, none deferred; milestone v1, priority p2; depends on #2873 landing first (shared Hide and Settings key). Task ids continue at T349. The ten decisions:
    1. The single **Show character** switch is replaced by three independent persisted switches, **Chat corner**, **Session list row** and **Above Add project**, following the orb switches' per-placement pattern (FR-031).
    2. Each placement has its own size picker, Small 64, Medium 128, Large 256 CSS px, default Medium; all divide the 512 px art by a whole number, smoothing is off and the character renders at the integer scale, so it is crisp (FR-032, FR-033).
    3. The Session list row grows to fit the chosen size when its switch is on (FR-034).
    4. The Hide button is the shared `IconButton` at `icon-xs` (24 px, not 36 px), shown only on hover or keyboard focus, and turns off **Chat corner** (FR-035).
    5. Accessibility is unchanged and the character keeps the reduced-motion fallback from #2512 (FR-040). The issue words the first part as `aria-hidden`, while the shipped canvas is `role="img"` with the name "Personal Agent character, <emotion>" (FR-010, clarification 1). Decided (Stuart, 2026-12-15) on #2874: decision 5 means no change to accessibility; every placement (Chat corner, Session list row, Above Add project) keeps the canvas's `role="img"` and its accessible name, and the reduced-motion fallback; the character is not made `aria-hidden`.
    6. Depends on #2873 (Hide and the Settings switch share one key); milestone v1, priority p2.
    7. **Session list row** and **Above Add project** default off; **Chat corner** stays on (FR-031).
    8. The Session list placements show only while the Personal Agent Session exists (FR-036).
    9. The character falls back to the largest size that fits a narrow Session list (FR-037).
    10. The transcript gutter follows the **Chat corner** size (FR-038).

    This amends US1 AC1, US4 AC2, FR-001, FR-014, FR-015, FR-023 and the plan's "Changes from the kit" row 8 in place, and adds US5, FR-031 to FR-040 and SC-014 to SC-019. One reading the grill left open, recorded as **[INFERENCE]**: how several visible placements animate (FR-036).

16. **Polish follow-ups (converge, 2026-12-20).** Decided (Skippy, delegated by Stuart 2026-12-20) on #2846, the deferred Medium and Low items of the #2512 gate (PR #2754); none deferred again. The Hide button size and the Show character placement are owned by #2874 and #2873 and are not repeated here. Task ids continue at T364. Decisions: D1 last-block gutter, 40 rem threshold as the fallback (FR-042); D2 narrow-pane hint (FR-043); D3 picker placeholder (FR-044); D4 ring backing (FR-045); D5 load-failure note and Retry (FR-046); D6 image well (FR-047); D7 `showDisabledNote` and the shared `FLOATING_ICON_BUTTON_CLASS` (FR-048); D8 no duplicate default id or frame list (FR-049); D9 last good value (FR-050); D10 seed skip, no generation check on `untrack` (FR-051); D11 tests (FR-052); D12 colour baseline comment (FR-053); D13 task T337 is reworded in place: its arrow-key test is Radix's roving focus, not ours, so it asserts the variant render and the disabled state only; D14 `ManualReaction` inert in v1 and the manifest published on change (FR-054); D15 tile label (FR-055). Stuart's 200% zoom comment on #2846 is D15.

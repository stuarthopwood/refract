# Feature Specification: Curated OMP settings plumbing and feature toggles (#691)

**Feature Branch**: `docs/691-spec` (build lanes branch per task group) | **Created**: 2026-12-02 | **Status**: Clarified (answers taken from code, docs and the issue's Decided comments)
**Input**: GitHub issue #691 (epic #2228), its triage comment, `## Decided (Away Mode grill, Skippy, 2026-12-02)`, and #475's Decided comment (the advisor switch stacks on this row framework). Route: Specify (new spec).
**Provenance**: facts below carry a `file:line` read in this worktree (`origin/main` as of 2026-12-02). **INFERENCE** marks anything not read or run. Nothing here was probed live: the probe is task T001.

## Summary

Settings gets one place for the agent's own feature switches ("Agent" rows, per CONTEXT.md "Agent setting"): a curated list of OMP config keys, each shown as a row that reads the live effective value from `omp config list`, writes the global OMP config, says honestly when a change reaches a running Session, and shows when the open Project's `.omp/config.yml` overrides it. This spec delivers the plumbing and the row framework only. The individual feature switches (#475 advisor, #693 TTSR, #695 Prewalk and the rest) are rows added to the curated list, by their own stories, on top of it.

## Current state (verified by reading)

- **Generic config engine exists.** `get_config_with`, `list_config_with`, `set_config_with` run `omp config get|list|set` (`src-tauri/src/omp/config.rs:462`, `:485`, `:505`). Every call runs in a lazily created scratch cwd so omp does not load a project config (`config.rs:1-3`); `set` always writes the global `config.yml` (`config.rs:504`).
- **Key validation already allows dotted keys.** `validate_config_key` accepts `^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*$` (`config.rs:441-459`, #1184), and `config_tests.rs:15` asserts `composer.predictions` is accepted. The issue's old "regex rejects dotted keys" item is already fixed; only a stale **test name** is left: `config_tests.rs:10` is called `validate_config_key_accepts_plain_identifiers_and_rejects_flags_and_dotted_keys`, but dotted keys are accepted and only malformed dots (`a..b`, `a.`, `a.-b`) are rejected (`:16-18`). No test named `rejects_dotted_keys` exists (grep of `src-tauri/src`, no match); the stale one is the `config_tests.rs:10` name.
- **A list entry is `{ value?, type, description }`** (`config.rs:484`); `value` can be absent. Role keys are nested: `modelRoles.<role>` is read through `/modelRoles/value/<role>` (`token_guard/values.rs:226-231`).
- **omp has no unset.** "Writes Refract's default for one key (omp has no unset)" (`values.rs:397-405`); reset is `set` of a known default.
- **The token guard is a curated list already, for 24 keys.** `KEYS` (`values.rs:42-67`) holds each key and its kind; `is_key` (`values.rs:75`) is the test for "guarded"; TS mirrors it as `TOKEN_GUARD_KEYS` with label, group, description and `live` (`src/shared/tokenGuard.ts:154-171`, `:209`). Keys already in that list include `prewalk.enabled`, `plan.defaultOnStartup`, `advisor.reviewMode` and `todo.eager` (`values.rs:56`, `:62-64`). A key reaches a running Session only when `live` is true; the rest apply to new Sessions (`tokenGuard.ts:457`, `AdvancedRow.tsx:77`, label `AdvancedRow.tsx:106-110`).
- **Project overrides are read, not written.** `project_overrides(project_path)` reads `<project>/.omp/config.yml` (1 MiB cap, missing or unreadable file means none) and returns the dotted token guard keys it finds (`token_guard/triggers.rs:52-72`); `overrides_in` walks indentation and tests `is_key(&dotted)` (`:74-102`). The scalar after the colon is dropped (`:82`, `body.split_once(':')`). The Advanced row says "This Project's .omp/config.yml sets this too, so it wins here. Refract does not edit that file." (`AdvancedRow.tsx:111-115`).
- **IPC pattern.** `ipc/token_guard.rs` registers `tokenGuard.get|set|reset|resetAll|dismissThresholdsReset|handoff` (`:18-27`); writes go through `apply_change` (`:171-199`) and answer a full snapshot (`:132-145`); the repository path for the override read comes from the registry (`:112-130`). Channels live in `src/shared/ipc.ts:493-498` with a parity group in `scripts/check-parity.mjs:365-370`; the renderer bridge is `src/renderer/tauri-bridge/index.ts:477-478`; `pnpm check:parity` compares `ipc.ts` against `src-tauri/src` (`docs/rust-build.md:13`).
- **Renderer.** Settings sections are a closed list `SETTINGS_SECTION_IDS` (`src/renderer/state/view-store.ts:11`) rendered by `SettingsScreen.tsx:52-76` and listed in `SettingsNav.tsx` (also read by the palette, `paletteItems.ts:3`). A row is `SettingRow` (label, description, note, control; `src/renderer/components/settings/SettingRow.tsx`); the Advanced row `AdvancedRow.tsx` already composes switch, radio, count and save status with a Reset button and a per-key `KeySave` state (`token-guard-store.ts:11`).
- **Installed omp.** `omp --version` printed `omp/19.4.1` in the scratch profile used for this spec; `omp config list --json` there listed, among others: `advisor.*` (8 keys incl. `advisor.enabled` false), `prewalk.*` (5), `ttsr.enabled`, `lsp.enabled`, `goal.enabled`, `skills.enableSkillCommands`, `async.widgets`, `recap.enabled`, `recap.idleSeconds`, `composer.*` (`shape`, `tokenRate`, `providerIcon`, `predictions`) and `tui.*` (`reactions`, `maxInlineImageColumns`, `fullscreenMouse`, and more). Live effect over `rpc-ui` is unknown for all of them.

## User scenarios

### US1 (P1): See and change an agent feature from Settings
A user opens Settings, finds an "Agent" section, flips a switch (for example Prewalk on) and sees a Saved status. The value is what `omp config list` reports, so the terminal and Refract agree.
- Given a curated key that `omp config list` knows, when Settings loads, then its row shows the effective value, the OMP default and a Reset.
- Given the user changes it, then the global OMP config is written, the row shows Saving then Saved, and a failure shows the error on that row only.
- Given `omp config list` does not list the key (older omp), then no row for it appears.

### US2 (P1): Honest about when it applies
- Given a key not proven live by the probe, the row reads "Applies to new Sessions".
- Given a key the probe proves live, it reads "Applies now" (no note, as `live` rows today).
- Given a key the probe shows does nothing over `rpc-ui` (for example a TUI-only key), it is not in the list.

### US3 (P2): Project overrides are visible
- Given the open Project's `.omp/config.yml` sets a curated key to false, the row says "This Project sets it to Off" and Refract never edits that file.

### US4 (P2): Guarded keys stay consistent
- Given a curated key that is also in the token guard baseline, the row carries a "Guarded" tag and editing it updates that baseline, so Settings > Advanced and the Agent section never disagree.

### US5 (P1): Stackable for the feature switches
- #475 (advisor switch), #693, #695 each add a curated entry and, where needed, an adornment (a link or hint), with no change to the plumbing.

## Requirements

- **FR-001** Curated rows read their value from one `omp config list --json` call (`config.rs:485`), cached and patched on write like the token guard snapshot (`values.rs:273-288`).
- **FR-002** A row shows only when the list holds the key (Decided 7). `auth.*` and `providers.*` keys are never read, returned, or shown, and the catalogue rejects them.
- **FR-003** Writes go to the global OMP config through `set_config_with` (`config.rs:505`); Refract never writes a repository file.
- **FR-004** Reset writes the catalogue default for the key (omp has no unset, `values.rs:397`). Defaults are Refract's recorded OMP defaults, set by the probe (T001) and the row list (T014).
- **FR-005** Guarded keys (`values::is_key`, `values.rs:75`) are written through the token guard path so its baseline stays in step (Decided 6); the row shows a "Guarded" tag.
- **FR-006** The open Project's overrides are read from `.omp/config.yml` by generalising `project_overrides` (`triggers.rs:57`): same 1 MiB cap, missing file means none, but for any catalogue key and with the scalar value kept, so the row can say "This Project sets it to Off" (Decided 5). The token guard keeps calling it for its own keys unchanged.
- **FR-007** Each row says "Applies now" or "Applies to new Sessions"; the default is the latter until the probe records otherwise (Decided 1). The recorded liveness is a field of the catalogue entry.
- **FR-008** Keys the probe shows ignored over `rpc-ui` are dropped from the list, or Refract implements the behaviour itself (Decided 1); each such choice is made in its own feature story, not here.
- **FR-009** Rows use the shared components (`SettingRow`, `Switch`, `RadioSettingRow`, `SaveStatus`, `ImpactWarning`, `SettingsPage`, `SettingsGroup`), and a per-key save state like `KeySave` (`token-guard-store.ts:11`).
- **FR-010** The framework exposes, for #475 and later rows: a one-entry-per-key catalogue on both sides (TS row info, Rust kind and default); an optional `adornment` node on a row (for #475's link to `AdvisorModelRow`); and `useOmpSettingsStore().set/reset` for code outside the section.
- **FR-011** User text never says "OMP" or "the agent runtime" other than "the agent" (CONTEXT.md, Agent setting, #1551).
- **FR-012** Rename the stale test at `config_tests.rs:10` to say what it asserts.

## Success criteria

- **SC-001** On a scratch debug build (docs/rust-build.md), each shipped curated row writes to the global `config.yml` (checked with `omp config get <key> --json`) and the row shows it after reload.
- **SC-002** Every row's liveness label matches the probe finding recorded in `docs/spike/FINDINGS.md`.
- **SC-003** A key absent from `omp config list` renders no row; `auth.*` and `providers.*` never appear in any IPC response.
- **SC-004** A Project `.omp/config.yml` setting shows the override copy and the file is byte-identical after the check.
- **SC-005** `pnpm check:parity`, `pnpm typecheck`, `pnpm test`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `check:file-size` pass.

## Clarifications

Session 2026-12-02 (every answer taken from code, docs or the Decided comments; nothing asked).

1. **Q: Where does the curated list live?** A: A catalogue on each side, mirroring the token guard: Rust holds key, kind, default and allow-list (like `values.rs:42-67`); TS holds label, group, description, `appliesNow` (like `tokenGuard.ts:209`). Reason: Rust must validate every write; TS must own plain-English text. The duplicated key list is the existing pattern; a Rust test pins that every catalogue key passes `validate_config_key` and none starts with `auth.` or `providers.`.
2. **Q: Reuse the token guard IPC or add channels?** A: New channels `ompSettings.get|set|reset`. The token guard snapshot is a fixed key set with migration, trigger and warning fields (`ipc/token_guard.rs:132-145`) that curated rows do not need. For guarded keys the new `set` calls `values::set` so the baseline updates (FR-005).
3. **Q: How is reset defined for non-guarded keys?** A: Write the catalogue default (omp has no unset, `values.rs:397`). The default is the value `omp config list` reports for an unmodified profile on the version the probe ran (T001 records the version).
4. **Q: Which section?** A: A new section `agent`, label "Agent", added to `SETTINGS_SECTION_IDS` (`view-store.ts:11`) and `SettingsNav` (the palette reads `SETTINGS_SECTIONS`, `paletteItems.ts:3`, so it follows). Rows are grouped inside by `group`. Guarded rows also remain in Advanced; both read the same OMP values and Advanced reloads on mount (`AdvancedSection.tsx:35-37`).
5. **Q: Candidate keys?** A: The probe decides which ship. Candidates from #691's list and the live key list: `advisor.enabled` (#475), `prewalk.enabled` and `prewalk.auto` (#695; `prewalk.enabled` is guarded already), `ttsr.enabled` (#693), `async.widgets` (#691 2026-10-21 update), `recap.enabled`, `recap.idleSeconds`, `lsp.enabled`, `skills.enableSkillCommands` (FINDINGS item 57: skills are listed only when it is on), `goal.enabled`, and TUI-only candidates (`tui.reactions`, `composer.predictions`, `composer.shape`, `composer.tokenRate`, `composer.providerIcon`) to be dropped if the probe shows no effect. `goal.enabled` is already pinned by a launch overlay (`token_guard/overlay` comment: goal RPC needs `goal.enabled`), so the probe decides whether a row makes sense. #660 (Session notes) and #701 (todo pin) are Refract-owned settings, not OMP keys, and #846 is spec 145; none are in this list.
6. **Q: A Project sets a non-boolean value?** A: The row shows "This Project sets it to <value>" with the literal scalar from the file (booleans as On/Off). Structured values (lists, maps) show "This Project sets it" only.
7. **Q: Settings load cost?** A: `omp config list` takes about 2 s (`values.rs:273-275`). The first Agent section load reads once and every write patches the cache, as the token guard does.
8. **Q: What if the Project path is unknown?** A: No repositoryId means no overrides, as `ipc/token_guard.rs:112-119`.
9. **Q: Multi-process writes?** A: Out of scope; the token guard accepts an outside edit shows at the next load (`values.rs:273-275`), and so do curated rows.
10. **Q: Windows scratch cwd?** A: Unchanged; the engine already handles it (`config.rs:1-3`).

## Decided (Skippy, Away Mode, 2026-12-02)

1. **Liveness default.** Every curated row reads "Applies to new Sessions" until T001 records a key as live. Source: #691 Decided comment, bullet 1.
2. **Dropped item.** The dotted-key regex change is dropped (already merged, `config.rs:441-459`); only the stale test name is renamed (FR-012). Source: Decided comment.
3. **Guarded rows** carry the tag and write through the token guard (FR-005). Source: Decided comment.
4. **Project overrides** generalise `project_overrides`; copy "This Project sets it to Off"; no repo writes (FR-006). Source: Decided comment.
5. **Visibility** is `list_config`-driven; `auth.*`, `providers.*` never exposed (FR-002). Source: Decided comment.
6. **Build order**: row framework first; #475 stacks on it (US5, FR-010). Source: Decided comments on #691 and #475.
7. **Two catalogues, new `ompSettings.*` IPC, new "Agent" section, reset to recorded default** (Clarifications 1 to 4). Source: this spec, from code.
8. **#475's needs are listed** in plan.md "What #475 stacks on" so its worker can start without reading this spec's code trace.

## Out of scope

The feature rows themselves beyond the probe-selected starter set; #660, #693, #695, #701 behaviours; #846 (spec 145); `task.agentAdvisor`; writing any repo file; editing OMP's own config schema; the "OMP" wording already in `AdvancedSection.tsx:59`.

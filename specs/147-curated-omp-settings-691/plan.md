# Implementation Plan: Curated OMP settings plumbing and feature toggles (#691)

**Branch**: `docs/691-spec` (spec) | **Date**: 2026-12-02 | **Spec**: [spec.md](./spec.md)
**Input**: spec 147 (clarified). Citations are as read in this worktree; a path marked "new" does not exist yet; **INFERENCE** marks anything not read.

## Summary

Add three layers. (1) Rust: a catalogue-checked `ompSettings.get|set|reset` IPC over the existing config engine, a generalised project override reader, and routing of guarded keys through the token guard. (2) Shared contract: types, channels, bridge methods, parity entry. (3) Renderer: an "Agent" Settings section built from one `CuratedSettingRow` and a store. A first task probes live effect so the list and liveness labels are evidence, not guesses. No new dependency.

## Verified facts (read in this worktree)

See spec.md "Current state". The ones the design leans on: `list_config_with` `config.rs:485`; `set_config_with` `config.rs:505`; `validate_config_key` `config.rs:443`; token guard `KEYS` `values.rs:42-67`, `is_key` `values.rs:75`, `set`/`reset` `values.rs:380-405`, snapshot cache `values.rs:273-288`; `project_overrides` `triggers.rs:57`; IPC registration `ipc/token_guard.rs:18-27` and `ipc/mod.rs:94,245`; channels `src/shared/ipc.ts:493-498`; bridge `tauri-bridge/index.ts:477-478`; parity map `scripts/check-parity.mjs:365-370`; sections `view-store.ts:11`, `SettingsScreen.tsx:52-76`.

## Design

1. **Catalogue (Rust, `omp/curated/catalogue.rs`, new).** `pub const CURATED: &[CuratedKey]` with `{ key, kind (Bool | Int{min,max} | Enum(&[&str]) | Text), default }`. `fn is_curated(key)`, `fn kind_of(key)`, `fn validate(key, value)`. A test asserts every key passes `validate_config_key` and none starts with `auth.` or `providers.` (Decided 5). Kind and bounds mirror the `Kind` enum idea in `values.rs:18-25`; values are validated before any `omp` call, as `values::validate` does (`values.rs:193`).
2. **Read (`omp/curated/mod.rs`, new).** `snapshot(list, overrides) -> CuratedSnapshot`: for each catalogue key present in the `list_config_with` object, `{ value (effective, or catalogue default when `value` absent or invalid), default, guarded: values::is_key(key) }`; absent keys are omitted so the row does not render. Role-style nested keys are not needed (no `modelRoles.*` in the catalogue).
3. **Write.** `set(key, value)`: reject non-catalogue keys; if `values::is_key(key)` call `values::set` (`values.rs:380`, updates the token guard baseline, keeping its migrate check via `apply_change`, `ipc/token_guard.rs:171`); else `set_config_with` (`config.rs:505`) and patch the module's cached list. `reset(key)` sets the catalogue default. Both answer the full snapshot.
4. **Project overrides (`omp/project_config.rs`, new; `triggers.rs` calls it).** Move the file read and indentation walk out of `triggers.rs:52-102`; signature `project_overrides(path, is_key) -> Vec<(String, Option<String>)>` (dotted key, scalar text with quotes stripped, `None` for a non-scalar). `triggers::project_overrides` stays as the token guard's wrapper returning names only, so `token-guard-store.ts:21` and `ipc/token_guard.rs:127` are unchanged. The 1 MiB cap and "missing file means none" are kept (`triggers.rs:52-61`). The existing test `project_config_keys_are_found_by_dotted_path` (`triggers.rs:126`) moves with the code.
5. **IPC (`ipc/omp_settings.rs`, new).** `ompSettings.get({ repositoryId? })`, `ompSettings.set({ key, value, repositoryId? })`, `ompSettings.reset({ key, repositoryId? })`, registered next to `token_guard::register` (`ipc/mod.rs:245`). The repository path comes from the registry as in `ipc/token_guard.rs:112-130`. Errors are `invalid_argument` as there.
6. **Shared contract (`src/shared/ompSettings.ts`, new).** `OmpSettingValue = boolean | number | string`; `OmpSettingsSnapshot = { rows: Record<string, { value; default; guarded }>; projectOverrides: Record<string, string | null>; warnings: string[] }`; `OmpSettingInfo` (label, group, kind, description, options, unit, `appliesNow`, adornment id) and `appliesNow(key)` helper analogous to `appliesToNewSessionsOnly` (`tokenGuard.ts:457`). Channels `OMP_SETTINGS_GET|SET|RESET` in `ipc.ts`, a `check-parity.mjs` group entry (same group code as the token guard's, per its comment style), bridge methods `window.refract.ompSettings.*`.
7. **Renderer.** `src/renderer/state/omp-settings-store.ts` (new; same shape and `KeySave` as `token-guard-store.ts`), `features/settings/AgentSection.tsx` (new; `SettingsPage` + `SettingsGroup` per group), `features/settings/agent/CuratedSettingRow.tsx` (new). The row maps `kind` to `Switch` / `RadioSettingRow` / `NumberUnitField` inside `SettingRow`, adds the "Guarded" tag, liveness note, override note and Reset; it reuses `ImpactWarning` and `SaveStatus`. A row is hidden unless the snapshot holds the key. Section registration: `view-store.ts:11`, `SettingsNav.tsx`, `SettingsScreen.tsx:52-76` (`agent` before `advanced`).
8. **Curated rows (`src/shared/ompSettingsCatalogue.ts` new; `omp/curated/catalogue.rs`).** The starter set is exactly the keys the probe proves have an effect (spec Clarification 5), each with `appliesNow` from the probe.

## What #475 stacks on

After the framework lands, #475 adds: one TS entry `advisor.enabled` (kind `toggle`, group "Advisor", `appliesNow` per probe), one Rust entry (Bool, default false, `omp config list` shows `advisor.enabled` false in scratch), an `adornment` (a link to `AdvisorModelRow`, `src/renderer/features/settings/`, INFERENCE for the file name; Models > Advisor per `AdvancedSection.tsx:4`), and, only if the probe shows an explicit global `advisor.enabled=true` does not beat the RPC default (`omp://rpc.md:30`), a launch step in `session/advisor.rs` that sends `/advisor on`. It needs from #691: `ompSettings.set`, `useOmpSettingsStore`, `CuratedSettingRow`'s `adornment` prop, and the catalogue shape. No further plumbing change.

## Build groups (disjoint file ownership; see tasks.md)

P probe; A Rust plumbing; B shared contract and bridge; C renderer framework; D curated rows; E live check. A and B share one PR stack and `pnpm check:parity` runs at the top of it (the check compares both sides, `docs/rust-build.md:13`; **INFERENCE** that a channel with only one side fails).

## Risks

- A probe finding of "ignored" for most keys shrinks D to few rows; the plumbing still ships.
- Two editors for guarded keys (Advanced and Agent): both write via `values::set`; both reload on mount (`AdvancedSection.tsx:35-37`).
- `omp config list` about 2 s (`values.rs:273-275`): one read per Settings load, writes patch the cache.
- A project override scan reads user files: size-capped and read-only (`triggers.rs:52-61`).

## Complexity

No constitution violation. New files: `omp/curated/{mod,catalogue,tests}.rs`, `omp/project_config.rs`, `ipc/omp_settings.rs`, `src/shared/ompSettings.ts`, `src/shared/ompSettingsCatalogue.ts`, `src/renderer/state/omp-settings-store.ts`, `features/settings/AgentSection.tsx`, `features/settings/agent/CuratedSettingRow.tsx`, `docs/spike/omp-settings-probe.mjs`, `scripts/verify-tauri-691.mjs`.

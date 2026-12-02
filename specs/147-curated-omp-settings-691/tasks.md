# Tasks: Curated OMP settings plumbing and feature toggles (#691)

Each group is for one fresh worker of about 60 requests. Constraints for all: files under 600 lines (`check:file-size`); no new dependency; why-only comments; tests co-located in the group that owns the code (new tests only where they catch a consumer-visible bug); one heavy build at a time; no builds mid-task except the group's own named check. Paths are repo-relative; "new" means created by the task. Live checks follow `docs/rust-build.md` and `skill://refract-tauri-live-check-isolation` (scratch debug build, scratch data dir, never Stuart's real profile). Put the destructive-operations list from AGENTS.md in every brief.

## Order

P first (its result sets D). A and B in parallel after P, one stack, `pnpm check:parity` at the top. C after B's types exist (types can be agreed from plan.md Design 6). D after P, A, B, C. E last. #475 stacks on C.

## Group P: probe (one worker, docs and a script only)

- [x] T001 Write `docs/spike/omp-settings-probe.mjs` (new; same isolation posture as `docs/spike/config-watch-role-probe.mjs`: scratch profile and cwd under `os.tmpdir()`, scripted OpenAI-compatible provider, never the real profile). For each candidate key in spec Clarification 5, run `omp config set <key>` while an `rpc-ui` process is running and record the live effect over `rpc-ui`: **Applies now** (behaviour changes in the running Session), **Applies to new Sessions** (changes only a Session started afterwards), or **Ignored** (no observable effect over `rpc-ui`, for example TUI-only). Record the omp version, the default each key reports in an unmodified profile, and for `advisor.enabled` whether an explicit global `true` beats the RPC protocol default at launch (`omp://rpc.md:30`). A key the provider cannot drive is recorded "inconclusive". Append the result as the next numbered item in `docs/spike/FINDINGS.md` with the table key / default / effect / evidence. Files: `docs/spike/omp-settings-probe.mjs`, `docs/spike/FINDINGS.md` only. Done when two consecutive runs agree on every verdict.

## Group A: Rust plumbing (one worker)

Files owned: `src-tauri/src/omp/curated/mod.rs`, `src-tauri/src/omp/curated/catalogue.rs`, `src-tauri/src/omp/curated/tests.rs`, `src-tauri/src/omp/project_config.rs`, `src-tauri/src/omp/token_guard/triggers.rs`, `src-tauri/src/omp/mod.rs`, `src-tauri/src/ipc/omp_settings.rs`, `src-tauri/src/ipc/mod.rs`, `src-tauri/src/omp/config_tests.rs` (rename only).

- [x] T002 `omp/curated/catalogue.rs`: `CuratedKey { key, kind, default }`, `is_curated`, `validate`; this task ships the type and mechanism with a single entry used by tests; the real entry list is group D's edit (T014). Test: every catalogue key passes `validate_config_key`, none starts with `auth.` or `providers.`; `validate` rejects a wrong kind and an out-of-range number.
- [x] T003 `omp/project_config.rs`: move the file read and indentation walk out of `triggers.rs:52-102`, generalise to an `is_key` predicate returning `(dotted key, Option<scalar>)`; `triggers.rs` calls it and keeps `project_overrides(path) -> Vec<String>`. Move the test `project_config_keys_are_found_by_dotted_path` (`triggers.rs:126`) and add: scalar capture with quotes stripped, `false` kept as text, a list value gives `None`, a file over 1 MiB reads only its first 1 MiB.
- [x] T004 `omp/curated/mod.rs`: `snapshot(list, overrides)` per plan Design 2 (omit unlisted keys, default when `value` absent or invalid) and `set`/`reset` per Design 3 (guarded keys through `values::set`; others `set_config_with` and cache patch). Tests co-located: an unlisted key is omitted; a guarded key write updates the token guard value; an invalid value fails before any executor call (use `RecordingExecutor` as `config_tests.rs:95` does).
- [x] T005 `ipc/omp_settings.rs` and `ipc/mod.rs`: `ompSettings.get|set|reset` per Design 5, repository path via the registry (as `ipc/token_guard.rs:112-130`), register at `ipc/mod.rs:245` (add `pub mod omp_settings;` near `:94`).
- [x] T006 Rename the stale test at `src-tauri/src/omp/config_tests.rs:10` to `validate_config_key_accepts_plain_and_dotted_identifiers_and_rejects_flags_and_malformed_dots` (body unchanged). Check: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --manifest-path src-tauri/Cargo.toml omp::` (scoped).

## Group B: shared types, IPC contract, bridge (one worker, small)

Files owned: `src/shared/ompSettings.ts` (new), `src/shared/ipc.ts`, `scripts/check-parity.mjs`, `src/renderer/tauri-bridge/index.ts`.

- [x] T007 `src/shared/ompSettings.ts`: `OmpSettingValue`, `OmpSettingsSnapshot`, `OmpSettingInfo`, `appliesNow(info)` per plan Design 6; re-export types from `ipc.ts` as `tokenGuard` types are (`ipc.ts:9`, `:242`).
- [x] T008 `ipc.ts`: `OMP_SETTINGS_GET|SET|RESET` request channels (`ompSettings.get|set|reset`) beside `ipc.ts:493-498`; `check-parity.mjs` entries beside `:365-370` with the token guard's group code and a `#691` comment.
- [x] T009 `tauri-bridge/index.ts`: `ompSettings: { get(repositoryId?), set(key, value, repositoryId?), reset(key, repositoryId?) }` beside `:477-478`, and the matching `window.refract` type. Check: `pnpm check:parity`, `pnpm typecheck` (after A's channel registration is in the stack).

## Group C: renderer row framework (one worker)

Files owned: `src/renderer/state/omp-settings-store.ts` (new), `src/renderer/features/settings/agent/CuratedSettingRow.tsx` (new), `src/renderer/features/settings/AgentSection.tsx` (new), `src/renderer/state/view-store.ts`, `src/renderer/features/settings/SettingsNav.tsx`, `src/renderer/features/settings/SettingsScreen.tsx`, and co-located `*.test.ts(x)` for the store and the row.

- [x] T010 Store: `load(repositoryId)`, `set`, `reset`, per-key `KeySave` (reuse the type, `token-guard-store.ts:11`; do not copy its token guard fields), optimistic pending value, error stays on its row. Tests: a failed write leaves the stored value and shows the error on that key only; a second `load` replaces values.
- [x] T011 `CuratedSettingRow`: toggle / enum / count / text controls inside `SettingRow` with `SaveStatus`, Reset (disabled at default), "Applies to new Sessions" when `!appliesNow`, "Guarded" tag, "This Project sets it to <value>" (On/Off for booleans) with the id wired into `aria-describedby` as `AdvancedRow.tsx:79` does, an optional `adornment: ReactNode` (FR-010). Test: override copy and liveness note render; a hidden key renders nothing.
- [x] T012 `AgentSection`: `SettingsPage` title "Agent", one `SettingsGroup` per group over a catalogue prop (empty until D), loads on mount with `useDefaultRepositoryId` (`AdvancedSection.tsx:27`). Register `agent` in `SETTINGS_SECTION_IDS` (`view-store.ts:11`), `SettingsNav.tsx`, `SettingsScreen.tsx:52-76`. Update `view-store.test.ts` expectations that enumerate sections.
- [x] T013 Check: `pnpm typecheck`, scoped `vitest` for the touched tests, `pnpm check:ui-text` (no "OMP" in user text, FR-011), `pnpm check:file-size`.

## Group D: curated row list (one worker; needs P, A, B, C merged)

Files owned: `src/renderer/features/settings/ompSettingsCatalogue.ts` (new), `src/renderer/features/settings/ompSettingsCatalogue.test.ts` (new), `src-tauri/src/omp/curated/catalogue.rs` (entries), `src/renderer/features/settings/SettingsScreen.tsx` (pass the catalogue only).

- [x] T014 For every probe key marked Applies now or Applies to new Sessions, add the Rust entry (kind, bounds, default from the probe) and the TS entry (label, group, plain-English description in user words, `appliesNow` from the probe, `options` for enums). Keys marked Ignored are not added; record each one dropped on #691.
- [x] T015 Tests: the Rust catalogue test from T002 now runs on the real list. Add a TS test that pins `appliesNow` to `true` only for the keys the FINDINGS item records as Applies now (the live keys are hard-coded from that item), so a row never claims "Applies now" without evidence.
- [x] T016 Check: `pnpm typecheck`, `pnpm check:ui-text`, scoped `cargo test omp::curated`.

## Group E: live check on a scratch debug build (one worker)

Files owned: `scripts/verify-tauri-691.mjs` (new; pattern `scripts/verify-tauri-1767.mjs:170-171`), screenshots under `C:/Users/shopwood/AppData/Local/Temp/scratch/691/evidence/`.

- [x] T017 Build a debug Tauri with the isolated data dir and agent dir per `docs/rust-build.md` and the live-check skill. For each shipped row: flip it in the Agent section, assert `omp config get <key> --json` shows it, assert the row reads the value back after reload, assert an unlisted-key profile hides the row. Seed a Project `.omp/config.yml` with one curated key set to `false`; assert "This Project sets it to Off" and that the file hash is unchanged. Assert a guarded key (`prewalk.enabled`) updates both the Agent and Advanced rows. Screenshots of the section, one saving state, one error state, the override note.
  - Live on `0c613f67c` (debug build, scratch data dir, scratch omp agent dir). Five rows, groups, Tab reach, a `tui.reactions` flip written and read back, and the restore: Live691 `evidence/`. Project override note, unchanged file hash across a visit, a global `lsp.enabled` toggle and its restore, an unlisted key (`skills.enableSkillCommands`) hiding its row, and the row error on a failed write: Live691b `evidence/` (`f-*`).
  - N/A: guarded key on both rows. No guarded key ships in the release catalogue (`prewalk.enabled` is `#[cfg(test)]` only), so no live row exists to check.
- [x] T018 Record the results and the omp version on #691; mark SC-001 to SC-005. Run `pnpm ci:local` once.
  - `pnpm ci:local`: all 27 steps passed (Vitest 5514 tests, Rust 3681 tests, clippy, fmt, debug build). omp 19.4.1.

## Coverage

| Requirement | Task |
|---|---|
| FR-001, FR-002 | T002, T004, T005 |
| FR-003, FR-004 | T004, T014 |
| FR-005 | T004, T011, T017 |
| FR-006 | T003, T011, T017 |
| FR-007, FR-008 | T001, T014, T015 |
| FR-009, FR-010 | T010, T011, T012 |
| FR-011 | T013 |
| FR-012 | T006 |
| SC-001 to SC-004 | T017 |
| SC-005 | T013, T016, T018 |

## File map by group

P: T001. A: T002 to T006. B: T007 to T009. C: T010 to T013. D: T014 to T016. E: T017, T018. No file appears in two groups except `AgentSection.tsx` (C creates it; D only passes the catalogue prop, after C has merged). #475 adds one entry in each catalogue plus an adornment, after C.

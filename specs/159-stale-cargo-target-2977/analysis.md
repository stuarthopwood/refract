# Analysis: spec 159 (#2977)

Read-only consistency check of spec.md, plan.md, tasks.md, data-model.md, research.md and quickstart.md against the constitution and the issue's ten decisions, run 2026-12-16. Findings below were fixed in the same change.

## Findings

| ID | Severity | Where | Finding | Resolution |
| --- | --- | --- | --- | --- |
| A1 | HIGH | spec FR-008, tasks T004, plan | `planClean` was specified to return `marker missing` or `marker unreadable`, but it receives only `marker: null` and cannot tell them apart. | `planClean` returns `marker missing or unreadable` for a `null` marker; the orchestrator, which read the file, picks the wording for the log line (FR-011). T004, T009 and plan updated. |
| A2 | MEDIUM | plan call-site table and source tree | Plan said `ci-local.mjs` wraps `runStep` itself, but T017/T018 add `guardRustSteps` to `ci-local-run.mjs` with tests; the source tree omitted both files. | Plan call-site row and source tree now name `guardRustSteps`, `ci-local-run.mjs` and `ci-local-run.test.mjs`. |
| A3 | MEDIUM | quickstart step | The `node -e` command used `await` on a synchronous function. | Removed. |
| A4 | LOW | tasks T009-T012 | Marked `[P]`, but all four share `scripts/cargo-target-guard.test.mjs` with T001-T004, contradicting the `[P]` definition. | `[P]` removed; worker split notes the shared file and assigns T000 to the tests worker. |

## Coverage

- Every FR (001-016) maps to at least one task; FR-016 maps to T022, FR-015 to T023.
- Every success criterion maps to a test or verify task (SC-001-005 to T001-T012, SC-006/007 to T025, SC-008 to T022/T026).
- Every one of the ten clarify decisions appears in the spec's Clarifications section and in an FR.
- No constitution conflict: the work is script-only, adds no Tauri surface (Principle V untouched).

## Counts

CRITICAL 0, HIGH 1 (fixed), MEDIUM 2 (fixed), LOW 1 (fixed). Open: 0.

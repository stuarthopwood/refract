# Analysis: spec 156, Gemini Dictation and Spoken replies (#2932)

Cross-artifact consistency check of spec.md, plan.md, tasks.md, data-model.md, research.md and the IPC contract, run 2026-12-16 before any implementation.

## Coverage

- Every functional requirement in spec.md (FR-D1 to D7, FR-R1 to R5, FR-V1 to V6, FR-E1 to E5, FR-L1, FR-N1, FR-U1, FR-U2, FR-S1, FR-S2, FR-Q1) is named in tasks.md; checked by extracting both sets of IDs and diffing them (no gaps, no unknown IDs).
- Every issue acceptance criterion (nine) maps to FRs and to at least one test task and one implementation task: see the "Acceptance-to-test map" table at the end of tasks.md.
- Every task that writes code is preceded by a co-located test task; the Phase 4 live check (T363) covers the one criterion that cannot be a unit test (the example custom voice speaking on a paid key).

## Findings and resolution

| # | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| 1 | Medium | plan.md pointed the #2933 production wiring at T324; the wiring task is T329 (T324 is the narrow `UsageSink` interface). | plan.md corrected. |
| 2 | Low | FR-D5, FR-D7, FR-E2 and FR-E3 had no explicit task reference. | Added to T317, T327, T345, T321 and the acceptance map. |
| 3 | High (dependency) | `origin/main` (32b790073) has no recorder for voice usage; the existing `src-tauri/src/usage` module rolls up omp session messages and is not the #2933 recorder. Issue AC 8 is only half provable until #2933 lands. | Narrow `UsageSink` defined (T324) and tested with a fake; real wiring is T329, blocked on #2933 and stated in plan.md and tasks.md. A no-op sink is forbidden. |
| 4 | Medium | The audio path needs a sidecar protocol bump (v3). | Called out as Slice S, tests first, gated by `Ready` version (T307, FR-S1, FR-R3). |
| 5 | Medium (open until T300) | Live API shapes (TTS response MIME, `voices.get` 404 body, custom-voice refusal on low tiers, `models.list` ids) are [INFERENCE]. | T300 records fixtures and amends the contract before dependent tasks; research.md marks each one. |
| 6 | Low | "UI layout" section is a placeholder. | Intentional: the Manager merges the ui-architect-v3 ruling; T353 depends on it. |

## Constitution and repo rules

- Key held in Rust only, CSP unchanged, no silent fallback, one-shot local request with the saved provider unchanged: each has a test task (T319, T321, T344, T357).
- Example custom-voice ID: never written in this spec set (a test builds the needle from halves, T318).
- File-size cap, comment density, shared components and narrow-pane rules: T308, T348 to T356.
- Shared-file edits are one-line registrations (stated in tasks.md header).

## Verdict

Ready to implement once the Manager merges the UI layout ruling. Blockers outside this lane: #2933 for T329 only.

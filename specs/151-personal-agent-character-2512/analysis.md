# Analysis: spec 151 (spec, plan, tasks) before implementation

**Date**: 2026-12-06 | **Scope**: [spec.md](./spec.md), [plan.md](./plan.md), [tasks.md](./tasks.md), [contracts/](./contracts/), [ADR 0027](../../docs/adr/0027-personal-agent-character-follows-the-ai-studio-kit.md), the kit | **Mode**: read-only consistency pass, run by Skippy under delegation (no Stuart session). Findings 1 to 4 were fixed in this PR; 5 to 8 are carried by the tasks that own them.

## Verdict

PASS to implement. Every functional requirement and success criterion maps to a task; no CRITICAL finding is open. Two GAPs remain, each with a named owner task and a stated fallback (finding 5, finding 6). One question stays open for Stuart and does not block either lane (finding 8).

## Coverage: requirement to task

| Requirement | Task(s) | Test that proves it |
| --- | --- | --- |
| FR-001 corner, 96 px, gutter | T309 | gutter class present exactly while shown; Project Session renders nothing |
| FR-002 one animated instance | T304, T309 | two panes: only the focused one animates |
| FR-003 six 512 px frames, no CSP change | T301, T302, T331 | `assets.test.ts`; diff proof |
| FR-004 kit animator and differences listed | T302, T303 | strip count, `damp`, blink, static draw |
| FR-005 Rust machine, `avatar:state` | T320, T321, T322, T326, T327 | serde, machine and emit tests |
| FR-006 driven by Session lifecycle | T324, T325 | mapping rows, fake status channel |
| FR-007 sleepy after 300 s | T324 | virtual clock |
| FR-008 `avatar.userActive` on transitions | T308, T327 | one call per transition, none per keystroke |
| FR-009 manifest `deny_unknown_fields` and validation | T322, T323 | one rejection test per rule |
| FR-010 `role="img"` name, Hide button name | T305, T309 | server render |
| FR-011 reduced motion, live | T304, T305 | rAF spy |
| FR-012 forced colours | T304, T305 | `idle` frame for `working` |
| FR-013 pause when hidden, 30 fps | T304 | rAF spy, frame budget |
| FR-014 DPR cap | T305 | DPR 3 gives a 192 px buffer |
| FR-015 setting, orb retirement | T306, T310, T328 | settings tests both sides, old-key load |
| FR-016 downscale, no dependency | T301 | file test, script printed hashes |
| FR-017 ADR, PLAN, CONTEXT | this PR | merged docs |
| FR-018 tests, size, comments | T311, T329, T331 | gate tasks |
| FR-019 lanes separate | tasks.md lanes, contracts | fake bridge, recording sink |
| FR-020 no text in events | T324, T325, T307 | emitted JSON never carries `reason` |

Success criteria SC-001 to SC-008 are mapped in the test map at the end of `tasks.md`; each has exactly one owner task.

## Findings

| # | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| 1 | Medium | Spec Assumptions and Clarification 10 pointed at T314 and T317 while the final tasks put the transcript tap at T325 and the settings migration at T328. | Fixed in spec.md. |
| 2 | Medium | Plan cited T307 for the scroll-container search; the corner and mount are T309. | Fixed in plan.md. |
| 3 | Low | The emotion-to-frame table lived in two places (renderer `presets.ts`, Rust manifest) with only a prose promise they agree. | One shared fixture, `contracts/emotion-to-frame.json`, read by T302 (renderer) and T323 (Rust). |
| 4 | Low | `CONTEXT.md` still described an SVG rig and sanitised-SVG packs; T311 would have been the first to fix it. | Updated in this PR; T311 no longer owns it. |
| 5 | Medium | **GAP**: where Rust sees a settled `Thinking`, `Tool` and `TurnError` signal is not decided from reading alone (`omp/transcript.rs` builds items; `session/agent/mod.rs` owns status). | T325 reads the apply path first and writes the choice into its PR; fallback is status-only plus the turn-error row, and spec scenario 4 (`concerned`) is the scenario at risk. T325 must report before lane B closes. |
| 6 | Medium | **GAP**: `ChatPane.tsx` (1264, baselined) must not grow, and `session/agent/mod.rs` (600) and `events.rs` (597) have no headroom. | T309 requires a net-zero edit and reports if impossible; T325 and T326 put new code in new files with one registration line; the plan lists this as risks 2 and 3. |
| 7 | Low | `check:comment-density` fails with a module-not-found error on `main` in some environments (seen by a sibling lane on this checkout). | Gate tasks report it, never hide it; not caused by this story. |
| 8 | Info | The kit's art is "Skippy Hybrid" while Refract carries no persona-specific code; the issue asks for a licence credit. | Art ships as the `Decided` comment says; identifiers are neutral (clarification 6). Open for Stuart: confirm the art may ship publicly and the About credit wording. |

## Constitution and rule checks

- Principle V: no CSP, capability or dependency change; SC-006 has a diff-proof task (T331). The ADR 0020 departure (`'wasm-unsafe-eval'`) is removed, not taken.
- Principle I: the tap reads status and item kinds, writes nothing, forwards no text.
- AGENTS.md "Testing": every task names its tests. "Comments": T311, T329 gate them. "PR titles": the docs PR is `docs(spec): #2512 Personal Agent character from the AI Studio kit`. "Docs-only PRs are always merged": this PR touches only docs, specs, one JSON fixture under `specs/` and `CONTEXT.md`.
- Lane independence: A needs no cargo; B needs no renderer build; the only shared files are read-only fixtures and the settings family, split by owner in the contract.

## Kit fidelity

Fourteen differences from the kit are listed with reasons in [plan.md](./plan.md#changes-from-the-kit). None changes the `avatar:state` wire shape; two omit a field's use (`reason`, v1 `ttlMs`), and the animator keeps the kit's kinematics, spring damping and strip warp. Not ported on purpose: the separate crate, the CLI, `chroma_key`, `NdjsonSink`, and the hook's local reaction decay.

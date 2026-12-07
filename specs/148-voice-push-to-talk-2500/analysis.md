# Analysis: spec, plan and tasks for #2500

Read-only consistency check of [spec.md](./spec.md), [plan.md](./plan.md), [tasks.md](./tasks.md) and [contracts/voice-ipc.md](./contracts/voice-ipc.md) against [ADR 0022](../../docs/adr/0022-voice-runs-in-a-sidecar.md) and the Constitution. No constitution violation. Claims are tagged [VERIFIED] (read in this worktree) or [INFERENCE].

## Findings

| # | Severity | Finding | Resolution |
|---|---|---|---|
| A1 | Medium | FR-011 said `std::process::Command`; plan step 6 and T013 use `tokio::process::Command` (repo precedent at `github/cli.rs:411`, `kill_on_drop`) [VERIFIED]. | Fixed: FR-011 now names `tokio::process::Command`. |
| A2 | Medium | Whether `src-tauri/Cargo.toml` has a `[workspace]` table is unknown: a grep found no `workspace` key in the file [VERIFIED], so a second package needs a workspace or a path dependency. | T001 owns it: introduce a two-member workspace (or a path-only crate) and keep one `Cargo.lock`. Flagged as the largest lane A risk. |
| A3 | Medium | Model LICENSE and NOTICE availability at the pinned commit is unknown (FR-017). | T010 checks and, if absent, T016 writes an embedded NOTICE. Not a blocker for lane C. |
| A4 | Medium | The DLL resource layout beside the installed exe, the sherpa-onnx CPU floor (x86-64-v3) and signing are unmeasured (ADR 0022 lists them). | T007, T017, T030 prove them; fallback to `ort` needs an ADR amendment, not in this plan. |
| A5 | Low | The draft-store insertion API for the transcript is not read ([INFERENCE]). | T020 reads `useDraftStore` and records the API before T025 uses it. |
| A6 | Low | `MessageInput.tsx` line count not read; it may breach the 600-line cap with a mount. | T023 reads it first and extracts a neighbouring block if needed. |
| A7 | Low | Default chord `Ctrl+Shift+Space`: no existing `Space` chord found [VERIFIED]; the Windows layout-switch hotkey is modifier-only tap [INFERENCE]. | T026 and T031 re-grep the chord table before the default ships; the chord is user-configurable. |
| A8 | Low | T006 (segmenting) is conditional on T007's measurement. | Explicit in the task; closing it needs a recorded number on #2500, which keeps FR-016 and SC-002 covered either way. |
| A9 | Info | Lane B tests use a loopback server and fake pipes; none needs the real model or the DLLs. Only T003's `#[ignore]` test and T030 do. | Accepted. |

## Coverage

All 18 FRs and 7 SCs map to at least one task (see the table at the end of tasks.md). Every task names the tests it adds, except T030 and T031, which are evidence and gate runs and say so. Each lane's contract dependencies are in contracts/voice-ipc.md, so lane C needs nothing from A or B to start.

## Constitution and AGENTS.md

- Principle V (Tauri security baseline): no CSP, capability or plugin change; T017 pins it with a test and T031 diffs the files. PASS.
- Testing and size gates: tests named per task; new composer logic in new files. PASS.
- Stacked PRs through `gh stack`; one cargo job at a time on the shared cache (lanes A and B sequenced). PASS.

## Verdict

Ready for `/speckit.implement`, lane by lane. Start lanes A and C in parallel; start B once T002 is merged.

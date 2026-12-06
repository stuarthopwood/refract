## Findings

| # | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| A1 | Medium | The first draft of the spec and contract cited task ids (`T202`, `T205`) from an earlier numbering that no longer matched tasks.md (the grace-window length is measured by T210, not T205). | Fixed: every task id in the spec, plan and contract was checked against tasks.md: T202 is the `sonora` spike, T203 the VAD proof, T210 the measurements, T220 the Silero pin, T231 the turn reducer, T242 the human gate. |
| A2 | Medium | Spec acceptance scenario 1 of the error story listed eleven codes by hand and SC-005 said "eleven", but the contract's `voice.liveStart` error list has sixteen entries (it adds `model_corrupt`, `tts_model_corrupt`, `clip_invalid`, `not-personal-agent`, `invalid-argument`). | Fixed: the scenario and SC-005 now say "every error code `voice.liveStart` can return" and point at the contract; T232 tests every code in that list. |
| A3 | Medium | The order in which `voice.liveStart` checks its preconditions was implied only by task T222, so a Project Session with live mode off could get `live-disabled` from one implementation and `not-personal-agent` from another. | Fixed: the contract states that checks run in the order the errors are listed and the first failure wins; T222 tests both refusals. |
| A4 | Low | Two parties end a conversation when the Session stops: the backend (T223, `session-stopped`) and the renderer hook (T233 calls `liveStop`). Without a rule they could race and emit two `ended`. | Accepted, no change needed: `liveStop` is idempotent and always resolves (contract), T223 asserts a second cause emits nothing, and T233 asserts `liveStop` is called once. |
| A5 | Low | T209 touches `live.rs`, `session.rs` and `main.rs` and carries the largest test list in lane A. | Accepted: the pieces it wires (T203 to T208) are each pure and tested alone, so T209 only tests routing with fakes. If a worker finds it exceeds the 600-line cap it splits `session.rs` first (AGENTS.md rule). |
| A6 | Low | `T223` depends on where Rust sees the Session status change, which this spec did not read. | Accepted as a named GAP inside T223 ("read where Rust emits session status changes first"); the renderer path (T233) covers the same cause until then. |
| A7 | Low | The plan's Constitution check marks Principle V PASS on an INFERENCE about `sonora` adding no capability. | Accepted: stated as INFERENCE in the plan and in SC-008, and T202 and T241 turn it into evidence (build, sign, diff of `capabilities` and `tauri.conf.json`). |
| A8 | Medium | The plan (risk 10) and tasks (T223, T231) cite "clarification 26" (a run Stop does not end the conversation) but the spec's clarifications stopped at 25. | Fixed: clarification 26 added to the spec. |

## Coverage

All 26 functional requirements and all 10 success criteria are covered by at least one task (see the table in [tasks.md](./tasks.md)). FR-022 (tests required) is met by every task naming its tests; the two evidence tasks (T240, T242) say so and state that their output is a comment on #2504. FR-025 and SC-010 are owned by T242, a human task: agents never close it.

## Constitution and AGENTS.md

- Principle V (Tauri security baseline): no CSP or capability change; T202 and T241 prove it. PASS.
- Principle I (OMP owns history): `voice:interrupted` records `spokenSentences` in renderer state only. PASS.
- Testing: every code task names tests that catch consumer-visible bugs (lost, duplicated or reordered turns; a false interruption; an open microphone; a refusal that spawns the sidecar); none tests wiring alone. PASS.
- Comments and size: the 600-line cap is a stated constraint; `session.rs` is split first if T209 grows. PASS.
- Reusable UI: `LiveStatus`, the settings group and the Silero panel reuse 148 and 149 components by props (T232, T234). PASS.
- Stacked PRs through `gh stack`: lane order is stated in tasks.md. PASS.
- Human-owned gate: T242 (Stuart confirms the 0.8 s silence timer and the Speakers default). PASS.

## Remaining gaps (named, each owned by a task)

- Silero URL, hash and licence: T220.
- `sonora` build, signing and echo cancellation: T202.
- The 2.0.3 DLL's VAD entry points: T203.
- Rust-side Session status signal: T223.
- Latency, false-interruption and memory numbers: T210 and T240.
- The defaults themselves: T242 (human).

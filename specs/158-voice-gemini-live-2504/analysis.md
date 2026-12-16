# Analysis: spec 158 (Gemini Live, #2504)

Read-only consistency pass over spec.md, plan.md, tasks.md and the contract, 2026-12-16.

## Coverage

Every issue acceptance criterion maps to an FR, an SC and a task (see tasks.md "Acceptance-to-test map"). Every FR has at least one named test file. All new files are listed with a `.test.rs`.

## Findings and resolution

| # | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| 1 | High | UI requirements are not specified (the UI ruling had not arrived) | Marked PENDING in spec.md and T330/T331; backend contract is complete without them. Open item for the Manager |
| 2 | Medium | Issue AC8 (manual custom voice `voice_1tonhl8ik79n` on Tier 3) conflicts with the Manager's "custom voices out of scope" | Recorded in Clarifications; moved to the spike; only the typed 1007 error stays (FR-011, T307, T321) |
| 3 | Medium | Audio path (sidecar vs host capture) is unknown | GAP T302 decides; `LiveAudio` trait isolates it so FR/SC do not change |
| 4 | Medium | Header-based API key on the WebSocket upgrade is unconfirmed | GAP T303; FR-002 marks it INFERENCE; query-string key forbidden by FR-013 |
| 5 | Medium | `tokio-tungstenite` is not in `Cargo.lock` | New dependency T301 with a `cargo tree -d` gate; rustls-only features |
| 6 | Low | Non-blocking tool calls unconfirmed | GAP T304; design works either way (FR-005) |
| 7 | Low | Context7 was policy-blocked, so crate and API facts come from docs.rs and the Google reference | Marked INFERENCE where relevant; T303 compiles the crate API |
| 8 | Low | Spec 150 contract lacks `localOnce` and `provider` | Additive widening in contract gemini-live-ipc.md (FR-014); spec 150 files untouched |

No finding left unresolved except #1 (waiting on input).

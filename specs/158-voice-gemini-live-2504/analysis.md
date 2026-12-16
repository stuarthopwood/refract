# Analysis: spec 158 (Gemini Live, #2504)

Read-only consistency pass over spec.md, plan.md, tasks.md and the contract, re-run 2026-12-16 after the UI ruling, the usage-recorder rule, the spike-to-docs decision and the spec 150 finding. `.specify/extensions.yml` does not exist, so no hooks ran.

## Coverage

Every issue acceptance criterion maps to an FR, an SC and a task (tasks.md "Acceptance-to-test map"). Every FR, including FR-U01 to FR-U05, names at least one test file: FR-U01 T330, FR-U02 T331 and T337, FR-U03 T332, FR-U04 T333 and T336, FR-U05 T334. FR-012 maps to T312 and the conditional T323. Every new Rust file is listed with a `.test.rs`; every new renderer file with a co-located `*.test.ts`.

Metrics: 16 backend FRs, 5 UI FRs, 11 SCs, 38 tasks; FR coverage 100%; Critical 0; High 0 open; ambiguity items 0 (the spec has no TODO or placeholder text).

| # | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| 1 | High | UI requirements were not specified | Resolved: FR-U01 to FR-U05, SC-011, tasks T330-T338, decided in Clarifications (ui-architect-v3 ruling) |
| 2 | High | Spec 150's local Live is not implemented on `origin/main` (no `liveStart`, sidecar protocol 2, no Live files in `features/voice/`), yet "Use local this time" and FR-014/FR-015 assume it | Resolved: plan.md Dependencies records the finding; tasks.md Phase 0b (T350-T352) says what spec 158 builds on and what it adds (provider-neutral IPC shell, minimal Start/End control); `canUseLocal` in `voice:liveError` hides the action while the local engine is absent; spec 158 never builds the local engine |
| 3 | High | Spikes T302-T304 could not run (no real key) and blocked implementation | Resolved: converted to docs-based design decisions behind fakes; real-key confirmation listed in spec.md "Not verified"; T341 confirms; implementation does not block |
| 4 | High | Usage wiring depended on #2933 with no rule for merge order | Resolved: pairwise rule in FR-012 and conditional T323; no stub, no call into code not on main; #2932's paths never wired by #2504 |
| 5 | Medium | Issue AC8 (custom voice `voice_1tonhl8ik79n`, Tier 3) conflicts with "custom voices out of scope" | Resolved: moved out of scope in Clarifications; only the typed 1007 error stays (FR-011, T307, T321, T330) |
| 6 | Medium | `tokio-tungstenite` is not in `Cargo.lock` | New dependency T301 with a `cargo tree -d` gate; rustls-only features |
| 7 | Medium | FR-U04 marks a delegated request "via Gemini Live" but the contract had no event for the sent message id | Resolved: `voice:delegateSent` added to the contract; T335 types it, T336 and T333 consume it |
| 8 | Medium | Contract `canUseLocal: true` was a constant | Resolved: boolean, gating the action (T331, T351) |
| 9 | Low | Spec 150 contract lacked `localOnce` and `provider` | Additive widening in `gemini-live-ipc.md` (FR-014); spec 150 files untouched |
| 10 | Low | Context7 was policy-blocked, so crate and API facts come from docs.rs and the Google reference | Marked INFERENCE where relevant; T316 compiles the crate API |
| 11 | Low | Real wire placement of `scheduling` unconfirmed | Listed in "Not verified" item 3; fixed in one file when T341 confirms |

No High or Critical finding remains open. Remaining unverified items need a real key and are listed in spec.md "Not verified".

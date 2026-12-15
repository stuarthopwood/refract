# Analysis: spec, plan and tasks consistency (#2931)

Run 2026-12-15 by reading spec.md, plan.md, research.md, data-model.md, contracts/gemini-voice-ipc.md and tasks.md together (the speckit.analyze checks; read-only apart from the fixes listed). No source was changed.

## Coverage

All 16 functional requirements map to at least one task and one co-located test:

| FR | Tasks |
| --- | --- |
| FR-001, FR-002 | T201, T202, T208, T211, T212, T218, T221 |
| FR-003 | T224, T231 |
| FR-004, FR-005, FR-006 | T206, T207, T209, T216, T217, T225, T234 |
| FR-007, FR-008, FR-009 | T203, T204, T205, T213, T214, T215, T222 |
| FR-010, FR-011 | T207, T209, T227, T228, T229, T217 |
| FR-012, FR-013 | T223, T226, T231, T234 |
| FR-014 | T210 |
| FR-015 | no code change to local paths; existing 148-150 tests stay green (T236) |
| FR-016 | T220, T231, T232, T233, T235 |

The named issue tests are all present: CSP unchanged (T210), key never in IPC or `settings.json` (T208, T207), no client with no key (T206), newer model appears (T204, T222), persona not in defaults (T207, T229).

## Findings

| ID | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| A1 | HIGH | Issue and ADR 0028 name the `keyring` crate; keyring 4.x has no `Entry` API (verified on docs.rs 4.2.0). Following the issue literally would not compile. | Plan and research D1 use `keyring-core` plus `windows-native-keyring-store`, same Credential Manager back end, with the fallback named. Recorded as a deviation in the plan's complexity tracking and in the report. |
| A2 | HIGH | plan.md pointed at tasks T227-T229 for the layout gate, which are tests. | Fixed to T235. |
| A3 | MEDIUM | T237 first said to verify with a real key. | Rewritten to use a dummy key only. |
| A4 | MEDIUM | T229 scanned `src/` for persona text, contradicting research D7 (the constant is in Rust). | Reduced to the default-settings assertion. |
| A5 | MEDIUM | `store/settings.rs` is at 598 lines, so any added settings code would breach the cap. | Plan and T217 put the code in `store/voice_gemini.rs` with a one-field change in `settings.rs`; T217 states the cap. |
| A6 | LOW | The Dictation model filter and the 400-invalid-key rule are [INFERENCE]. | Isolated in one function each, marked in research D3 and D4, confirmed against a recorded response in #2932. |
| A7 | LOW | The `models.list` `bidiGenerateContent` method name rests on ADR 0028, not on the page extract read. | Pinned by T204 as a fixture; flagged in research. |

## Constitution and rules check

- Principle V: key only in Rust, no `connect-src` change, no new capability (T210). Pass.
- 600-line cap, why-only comments, no dumping-ground files: plan structure and tasks respect them. Pass.
- Reusable components: T220 and T231 require shared components. Pass.
- Parallel slices are file-disjoint: Slice R only edits `src-tauri/`; Slice U only edits `src/`; the shared surface is the contract file. Pass.

## Result

No CRITICAL or HIGH findings remain open.

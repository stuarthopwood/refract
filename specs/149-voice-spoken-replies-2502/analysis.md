# Analysis: spec 149, plan, tasks and contract for #2502

Read-only consistency check of [spec.md](./spec.md), [plan.md](./plan.md), [tasks.md](./tasks.md) and [contracts/voice-ipc-v2.md](./contracts/voice-ipc-v2.md) against [spec 148](../148-voice-push-to-talk-2500/spec.md), ADRs 0022 to 0024, `AGENTS.md` and the Constitution. Claims are tagged **[VERIFIED]** (read in this worktree, `origin/main` at `3c7a64b29`) or **[INFERENCE]**. Findings were fixed in the files before this analysis was committed; the table records what was found and where it was fixed.

## Findings

| # | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| A1 | Medium | Spec user story 5 and FR-022 require a visible reason when speech is refused during a recording (`recording-active`), but task T124's message table covered only the seven codes of SC-005 and had no message for it. | Fixed: T124 gains a `recording-active` message ("Speech paused while recording", no action) and maps `not-personal-agent` and `replies-disabled` to the `internal` message; the spec's user story 5 states the recording message. |
| A2 | Low | Spec Key Entities placed the speech status "inside `VoiceStatus`" without the field name, while the contract names it `tts: TtsStatus`. | Fixed: the spec names the `tts` field and links the contract. |
| A3 | Low | T115 asserted `speakState` `idle` once per drained queue but no task asserted `speaking` is emitted from the sidecar's first `speakStarted`. | Fixed: T115's test list now covers `speaking`. |
| A4 | Low | The plan's Constitution check said the tarball download leaves "CSP `connect-src` unaffected" with a weak inference. A Rust-side fetch is not governed by the WebView CSP; that is standard Tauri behaviour but `tauri.conf.json` was not re-read for this spec. | Fixed: wording now states it as INFERENCE and names the check that would catch a change (148 T017's CSP test, reused by T131). |
| A5 | Low | Spec FR-017 and ADR 0023 both say to keep the archive's `README.md`, but ADR 0023's manifest table lists only `LICENSE`. Whether the tarball holds a `README.md` is unknown. | Recorded as a GAP in FR-017; T112 lists the real tarball and T116 writes accordingly. |
| A6 | Low | Contract `voice.speak` can fail with `not-personal-agent` and `replies-disabled`, which the spec's seven error codes (SC-005) omit; both are renderer-bug cases a correct renderer never triggers. | Accepted: covered by A1's mapping; T114 and T115 test the backend refusals. |
| A7 | Low | `src/shared/ipc.ts` types are owned by lane C (T123) while lane B implements the handlers. Lane B must not edit that file or lane C and B conflict. | Accepted and stated: T115 says the types are lane C's; both build against the contract. |
| A8 | Info | ADR 0023 listed an `audio` (PCM chunk) message; this spec has none because playback is in the sidecar. | Decided in spec clarification 1 and stated at the top of the contract; no ADR edit needed because ADR 0023 said "Slice #2502 designs the exact messages". |
| A9 | Info | Spec 148 is not on `origin/main` (its branches are `feat/2500-*`), so references to 148 files are to the spec 148 documents, not code. | Plan and tasks say "148 means the code of spec 148, stack on it, never copy it"; A5 of the spec states the dependency. |

No finding is Critical or High. No requirement is unmapped and no task is orphaned.

## Coverage

- **Requirements**: 23 functional requirements (FR-001 to FR-023) and 9 success criteria (SC-001 to SC-009) in the spec; each maps to at least one task in the coverage table of [tasks.md](./tasks.md). FR-018 (tests required) is met by every task naming its tests; T130 and T132 are evidence and human tasks and say so.
- **Tasks**: 26 tasks: lane A 7 (T101 to T107), lane B 7 (T110 to T116), lane C 9 (T120 to T128), lane D 3 (T130 to T132). T106 is conditional on T105's measurement. **T132 is owned by Stuart and no agent closes it.**
- **Contract**: every request, event and sidecar message used by a task appears in the contract; the widened 148 requests default to version 1 behaviour, and T115, T107 and T127 each require the 148 tests to pass unchanged.
- **Stories to tasks**: US1 T102 to T107, T114, T120 to T124, T128; US2 T103, T104, T122, T126, T127; US3 T110 to T112, T125; US4 T113, T125; US5 T124, T128; US6 T116, T126.

## Constitution and AGENTS.md

- Principle V (Tauri security baseline): no CSP or capability change; T131 diffs both and re-runs 148 T017's assertions. PASS.
- Testing: every code task names tests that catch consumer-visible bugs (sentence splitting, history not spoken, project Session silent, stop drops queue, traversal in the tarball, clip validation); no task tests wiring alone. PASS.
- Comments and size: the 600-line cap is a stated constraint; `ipc/voice_speak.rs` is split out in advance (T115). PASS.
- Stacked PRs through `gh stack`: lane order is stated in tasks.md. PASS.

## Open gaps (named tasks settle them)

1. Whether the sherpa-onnx 2.0.3 DLL's C API accepts PocketTTS reference audio (T102).
2. First audio and working set on a quiet machine, and whether a voice embedding cache is needed (T105, T106).
3. Whether the tarball holds `README.md`, and whether `bzip2`/`tar` crates are already dependencies (T112).
4. Voice quality with Stuart's own clip (T132, human).

## Verdict

Ready for `/speckit.implement`, lane A first (after 148 lane A lands), lane C's pure tasks T120 and T121 immediately.

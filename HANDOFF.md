# Handoff: #3015 live voice errors

Remove this file before you open the PR.

## State at the pause (2026-12-17, 16:33Z)

- Branch `fix/live-voice-errors`, HEAD `569513b75` plus this note. The work is pushed and the tree is clean.
- The merge gate is green on `569513b75` across holds 2-4:
  - Typecheck and the debug Tauri build passed in hold 2 (exe sha256 `0d98e589...a5915c5`).
  - Clippy (`--all-targets -D warnings`) and 19 of the 21 `check:*` scripts passed in hold 3. The other two, `check:parity` and `check:file-size`, failed there and passed after the fix.
  - Hold 4 ran from 16:09:21Z to 16:32:59Z, and the slot is released:
    - `check:parity --gate`, `check:file-size` and `cargo fmt --check` all exited with 0.
    - The full `cargo test --no-fail-fast` passed 5998 tests with 0 failures, and no warnings were printed.
    - Vitest on the 6 files that timed out before passed 1002 of 1002.
  - Tests that ran over 60 s (they passed and are unrelated to voice): 8 in `ipc::sessions_cleanup`, 6 in `ipc::sessions_lifecycle`, `ipc::worktrees_leftover::the_root_goes_with_the_last_folder...`, and `omp::transcript::stream_delta::delta_mode_cuts_wire_bytes...`. PORT-772's dotnet build ran at the same time.
- The five-reviewer gate passed after two fix rounds and fresh re-reviews.

## Next steps

1. Remove this file, commit and push.
2. Open the PR through `gh stack` (`gh stack init fix/live-voice-errors`, then `gh stack submit --auto`). The body is drafted at `%TEMP%\scratch\live-voice-fix\pr-body.md`. Add hold 4's numbers to its Testing section.
3. Merge once pr-fast and CodeQL pass, then ask the parent to reap.
4. Delete `%TEMP%\scratch\live-voice-fix\` by its literal path after the merge.

## Open items (not this PR)

- #3039: harden the Gemini Live key scrub.
- The parent is filing the retired saved Replies model gap separately.
- The root cause of Stuart's Play sample and Add custom voice failures is unproven. The new detail line shows Google's status and reason on the next try. One lead: `gemini-3.1-flash-tts-preview` was retired on 2026-11-17.

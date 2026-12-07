# Analysis: Release automation with GitHub Actions (#1808)

Read-only consistency check of spec.md, plan.md and tasks.md (2026-12-01), against this worktree (`origin/main` at branch creation).

| Check | Result |
|---|---|
| Every FR (001 to 015) has a task | Yes, see the Coverage table in tasks.md |
| Every SC (001 to 007) has a task | Yes (T003, T015, T006, T022, T023) |
| Every Stuart decision (1 to 5) is in the spec | 1: FR-002, FR-007; 2: FR-003 to FR-011; 3: FR-013, FR-014; 4: FR-015; 5: FR-001 |
| Task groups A to E, bridge release marked human | Yes: T003, T006 and T022 are **[HUMAN]** |
| Tests | None added by design (AGENTS.md); T014 updates the one existing assertion on `publishCommands`; T015 is a workflow dry run |
| Files named exist | Verified by reading: `release.yml`, `release.mjs`, `release-finish.mjs`, `release-pr.mjs`, `release-local.mjs`, `signature.rs`, `ci-local.yml`, `test-strategy.md`, README. New files are marked "new" |

## Findings

1. **Decision of mine, flagged**: signing happens in `publish`, after an unsigned `build`, so the key never sits beside the dependency install. The cost is the unsigned `refract-tauri.exe` inside the installer. If Stuart prefers it signed, the alternative is one job that builds and signs with `bundle.windows.signCommand`, which drops the artifact hand-off and widens the key's exposure. Owner: Stuart, before T009 and T010.
2. **Decision of mine, flagged**: group C waits for the bridge release, and group E waits for the first CI release (T022), not just the bridge. Decision 3 says deletion follows "the next release"; this keeps `release:local` as a fallback until CI has proven itself once. Owner: Stuart.
3. **Unverified (INFERENCE)**: whether `scripts/ci-local.mjs` runs unchanged on a clean `windows-latest` runner (T008).
4. **Unverified (INFERENCE)**: that `release.mjs` rejects a pre-release version string (FR-015; T007 reads it). The comment on #1808 and the issue name no channel.
5. **Unverified (INFERENCE)**: the `workflow_dispatch` dry-run input and the file `scripts/release-verify-signature.mjs` are my design, not Stuart's decision.
6. **Not found**: the issue's `pinion-issue-triage` comment from `github-actions[bot]`. Only Stuart's two comments were on the issue; the Specify route of AGENTS.md was followed.
7. **Numbering**: the spec is a new directory (146), so its own FR, SC and T numbers start at 001; the numbers 203/FR-500/SC-106/T1360 of the converge route were not used.
8. No contradiction between the three documents and ADR 0019.
9. **Checked against code (Main's two additions, 2026-12-01)**: (a) `release-finish.mjs` pushes the `v*` tag before the local publish, so a CI publish job on that tag would race `release-local.mjs`'s `gh release create --verify-tag`, and with the secrets set by T003 it could ship a new-cert installer before clients hold the dual pin: FR-016, T006 (order) and T024 (skip guard). (b) `release-local.mjs` `verifySignature` (line 315) demands Status `Valid`, true only where the root store trusts the cert; `signature.rs` `evaluate` (line 104) accepts `CERT_E_UNTRUSTEDROOT` as the sole chain error with a pin match. FR-008 and FR-017 and T011 therefore import the public `.cer` into the runner's Root store and check the leaf pin. **INFERENCE**: the hosted runner can write `LocalMachine\Root`; T011 has the fallback if not.

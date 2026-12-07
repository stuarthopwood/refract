# Tasks: Release automation with GitHub Actions (#1808)

Each task is for a fresh, narrow worker. Constraints for all: new or changed logic gets co-located unit tests (AGENTS.md: the prototyping phase ended 2026-11-11, #1920; `test-reviewer` blocks untested logic), and the workflow dry run (T015) stays the acceptance test for the workflow itself; why-only comments; files under 600 lines (`check:file-size`); no new dependency; one heavy build at a time; no builds mid-task except the task's own named check. Paths are repo-relative; "new" means created by the task. **No agent runs the cert script with a real password or reads, copies or logs a PFX or a secret.** Tasks marked **[HUMAN]** are Stuart's and block everything after them.

Order: A, then B, then the bridge release (T006, **needs Stuart first**), then C and D, then E. Group C must not merge before the bridge release is on GitHub: the bridge tag push must still run today's verify-only workflow, so `pnpm release:local` is the only publisher of that tag (spec clarification "How does the bridge tag avoid a second publisher"). Group E starts only after the first CI-published release is verified.

## Group A: Cert script

- [x] T001 [US4] FR-001. New `scripts/new-signing-cert.ps1`: `New-SelfSignedCertificate` (RSA 3072, SHA-256, code-signing EKU `1.3.6.1.5.5.7.3.3` only, `CA:false`, `NotAfter` 5 years, subject `CN=Stuart Hopwood (Refract CI Code Signing)`), password through `Read-Host -AsSecureString` (confirmed twice, never an argument), `Export-PfxCertificate` and `Export-Certificate` to a new folder under `$env:TEMP`, print SHA-256 (of the `.cer`) and SHA-1 thumbprints, remove the cert from `Cert:\CurrentUser\My`, and print the manual steps (copy the PFX to base64 into the secret `REFRACT_SIGNING_PFX_BASE64`, set `REFRACT_SIGNING_PFX_PASSWORD`, create the `release` environment limited to `v*` tags, trust the `.cer` in Trusted Publishers and Trusted Root, delete the PFX). Run with Windows PowerShell 5.1 and PowerShell 7 semantics in mind (**INFERENCE**: `New-SelfSignedCertificate` needs the PKI module; the existing `release-local.mjs` restricts `PSModulePath`, which this script must not copy). Check: parse only, `[System.Management.Automation.Language.Parser]::ParseFile`. Do not run the script.
- [x] T002 [US4] FR-001. Read-only review of T001 by an agent that did not write it: the password never appears in a process list, a log or the transcript; the PFX path is under `%TEMP%`; nothing is written inside the repo. Fix findings in the script.
- [x] T003 **[HUMAN, Stuart]** SC-001, SC-002. Run `scripts/new-signing-cert.ps1`; set `REFRACT_SIGNING_PFX_BASE64` and `REFRACT_SIGNING_PFX_PASSWORD` in the `release` environment; create the environment with a deployment rule for `v*` tags only; trust the cert locally; delete the PFX. Hand the **public** `.cer` file and its SHA-256 to the agent that runs T004. An agent never sees the PFX or the password.

## Group B: Dual pin, then the bridge release

- [x] T004 [US3] FR-002. Copy the public `.cer` to `src-tauri/certs/refract-codesign-ci.cer`; add its SHA-256 to `SIGNING_CERT_SHA256_PINS` in `src-tauri/src/updates/signature.rs` (line 8) beside the existing entry, keeping the old one and the "a list so rotation never strands a client" comment accurate. Depends on T003. Read `signature.rs` for an existing unit test that asserts the list and update it (an assertion that pins the old list is updated, not re-pinned).
- [x] T005 [US3] FR-002. `cargo check --manifest-path src-tauri/Cargo.toml` and `cargo test --manifest-path src-tauri/Cargo.toml updates::signature` (scoped, one at a time). Open the PR through `gh stack`, merge by `docs/stacked-prs.md`.
- [ ] T006 **[HUMAN, Stuart: the bridge release, needs his PC and the old cert]** FR-013, SC-006. With T005 merged: `pnpm release`, wait for checks, merge the `chore(release): vX.Y.Z` PR, `pnpm release --finish vX.Y.Z`, then from the printed detached worktree `pnpm release:local -- --notes-from-changelog`, signed with the OLD cert. The tag push still runs the verify-only workflow. Then install the release on a clean profile and confirm it updates. **Nothing in groups C to E merges before this is done.**

## Group C: Release workflow and `--finish` (after T006)

- [x] T007 [US2] FR-003, FR-004, FR-015. In `.github/workflows/release.yml`: rename to "Release", keep the `v*` tag trigger, add `workflow_dispatch` with a boolean `publish` (default false), keep `contents: read` top-level and the `concurrency` block; keep the `verify` job (today's tag-versus-`tauri.conf.json` step) and extend it to `package.json` and `Cargo.toml` and to "tagged commit is an ancestor of `origin/main`" (`fetch-depth: 0`). On `workflow_dispatch`, `github.ref_name` is a branch: skip the tag-name equality check and the ancestor check (run them only when `github.ref` starts with `refs/tags/v`), but still require the three manifests to agree with each other, so T015 can reach test and build. Read `scripts/release.mjs` to confirm it refuses a pre-release version string; if it does not, note it in analysis.md, do not add channels.
- [x] T008 [US1] FR-005. Add the `test` job (needs `verify`, `windows-latest`, `contents: read`, a timeout of about 90 minutes **INFERENCE**) that runs `pnpm ci:local` with `env: CARGO_TARGET_DIR: ${{ runner.temp }}\cargo-target` (`scripts/ci-local.mjs` calls `requireSharedCargoTarget`, which throws when the target dir is inside the repo, as today's `${{ github.workspace }}\cargo-target` is). Confirm on a clean runner that `scripts/ci-local.mjs` needs nothing a runner lacks (cargo, git, a Windows toolchain are present); if a step cannot run there, list the same commands directly and say why in a comment. Reuse the pinned actions of today's job.
- [x] T009 [US1] FR-006. Keep today's build steps as the `build` job (needs `test`; no secret; `CARGO_INCREMENTAL` as now, but `CARGO_TARGET_DIR: ${{ runner.temp }}\cargo-target` instead of today's `${{ github.workspace }}\cargo-target`); replace "Locate and report built installer" with a step that locates the exact `*-setup.exe`, and an `actions/upload-artifact` step (pinned to a commit SHA, `retention-days: 1`) uploading it.
- [x] T010 [US1, US4] FR-007, FR-010. New `publish` job (needs `build`; `if: startsWith(github.ref, 'refs/tags/v')`, whatever `inputs.publish` says, so a branch dispatch never publishes; `environment: release`; `permissions: contents: write`): download the artifact; step 1 decodes the PFX from `env: REFRACT_SIGNING_PFX_BASE64` to `$env:RUNNER_TEMP`, imports it non-exportable with `env: REFRACT_SIGNING_PFX_PASSWORD`, prints only the thumbprint; step 2 signs with `signtool` located by highest installed Windows SDK version (the rule in `release-local.mjs` `locateSigntool`, not `PATH`) using `/sha1 <thumbprint> /fd SHA256 /tr http://timestamp.digicert.com /td SHA256`; an `if: always()` step deletes the decoded file and the imported cert by literal path and thumbprint.
- [x] T011 [US2] FR-008, FR-017. Verify step in the `publish` job: a small PowerShell script or Node helper (new, `scripts/release-verify-signature.mjs` **INFERENCE**) that reads the committed `refract-codesign-ci.cer`, computes its SHA-256, parses `SIGNING_CERT_SHA256_PINS` out of `signature.rs` as a pure function, imports that public `.cer` into `Cert:\LocalMachine\Root` on the runner, then requires `Get-AuthenticodeSignature` Status `Valid`, a signer SHA-256 equal to the `.cer`'s and present in the pin list, and a timestamp. Add a co-located unit test (`scripts/release-verify-signature.test.mjs`, vitest, like `release-pr.test.mjs`) for the pin parse and the verdict logic: pins parsed from a `signature.rs` excerpt, a missing or empty list rejected, a signer hash absent from the list rejected, a hash equal to the `.cer`'s and in the list accepted, `UnknownError` accepted only when the leaf pin matches and the message is the untrusted root. Do NOT copy `verifySignature` from `release-local.mjs` (line 315 assumes Stuart's trusted root store; on a fresh runner a self-signed cert is `UnknownError`/`CERT_E_UNTRUSTEDROOT`, the case `signature.rs` `evaluate` accepts only as the sole chain error). If the runner cannot write the Root store, accept `UnknownError` only when the leaf pin matches and the message is the untrusted root, and say why in a comment. A failure stops the job before T012.
- [x] T012 [US1, US2] FR-009. Write the `.sha256` sidecar, extract the `## vX.Y.Z` section of `CHANGELOG.md` with the existing `extractChangelogSection` from `scripts/release-changelog.mjs` into a file under `$RUNNER_TEMP`, then `gh release create vX.Y.Z --verify-tag --notes-file <file> <installer> <installer>.sha256` with `GH_TOKEN` from `env:` (the existing-release case is skipped earlier by T024). No `--draft`, no `--prerelease`.
- [x] T013 [US4] FR-010. Hygiene pass on the whole file: no `${{ secrets.* }}` or `${{ github.* }}` inside a `run:` body (use `env:`), each secret in exactly one step's `env:`, no `set -x` or `Set-PSDebug`, actions pinned to SHAs, `contents: write` appears only on `publish`. Read-only agent review (`harden-github-actions-injection`), then fix.
- [x] T014 [US1] FR-011. `scripts/release-finish.mjs`: after the tag push print the run to watch (`gh run list --workflow release.yml --limit 1`) instead of the `release:local` publish commands; `publishCommands` in `scripts/release-pr.mjs` and the `release-pr.test.mjs` assertion at its `publishCommands` case change with it; drop the `release-local` mention from `scripts/release-changelog.mjs`. Check: `pnpm vitest run scripts/release-pr.test.mjs`.
- [x] T015 [US1-US2, US4] SC-003 to SC-005. Dry run: `gh workflow run release.yml -f publish=false` on the PR branch's ref (**INFERENCE**: the dispatch needs the workflow on a pushed ref); read the logs for the secret names, confirm no value appears and that verify, test and build ran. Record the run link on #1808. The signing and publish steps are first proven by the first real release after the bridge (T022).
- [x] T024 [US2, US4] FR-016. Bridge-tag guard, first step of the `publish` job (and a note at the top of the workflow): read both secrets through `env:` and `gh release view "$TAG"`; if either secret is empty or the release exists, write a `::notice::` line, set a step output `skip=true`, exit 0, and gate every later `publish` step on `steps.guard.outputs.skip != 'true'`. Check that `release-local.mjs`'s `gh release create --verify-tag` and the guard cannot both create the bridge release: the merge order (T006 before group C) is the primary guard and this step is the second. Confirm by reading, in the dry run (T015), that a dispatch with `publish: true` on a tag with an existing release skips and exits green.

## Group D: Docs

- [ ] T016 [US5] FR-012. README "Releasing": rewrite "Publish" and the certificate section for the CI release (trigger, four jobs, the `release` environment and two secrets, how the pin check works, the dual pins, the 5-year expiry of the new cert and its renewal order, that the embedded `refract-tauri.exe` is not Authenticode-signed under CI). Keep the bridge release steps until group E.
- [ ] T017 [US1] FR-012. `docs/development/test-strategy.md`: the tier table says the full suite runs "Locally"; add the one exception (the release workflow runs it once per `v*` tag) so the page stays true. Check `.github/ci-local.yml`'s header comment for the same sentence.
- [ ] T018 [US5] FR-012. Check `docs/stacked-prs.md`, `docs/agent-rules.md`, `AGENTS.md` and the `windows-self-signed-code-signing-cert` skill for text that says "sign only locally" or "CI must never publish"; list each in a comment on #1808 and update the ones inside the repo.

## Group E: Delete the local path (only after T006 and the first CI-published release is verified)

- [ ] T019 [US5] FR-014. Delete `scripts/release-local.mjs`, the `release:local` entry in `package.json` (line 49 at the time of writing) and the `CERT_THUMBPRINT` constant with it; keep `src-tauri/certs/refract-codesign.cer` and the old pin.
- [ ] T020 [US5] FR-014. README: delete the `release:local` publish section, the `CERT_THUMBPRINT` and old-cert-store paragraphs that only served it; say the old pin stays until a later release drops it.
- [ ] T021 [US5] FR-014. `specs/006-installer-and-updates/spec.md` and `tasks.md`, and the `docs/PLAN.md` rows that name `release:local` as the current route: add a dated note pointing to spec 146 (never edit or renumber existing tasks).
- [ ] T022 [US1, US3] SC-003, SC-006. **[HUMAN, Stuart]** Cut the next release with `pnpm release` and `--finish`; read the run; install the published release on a clean profile and update from the bridge release. This is the first proof of signing and publishing in CI and it gates T019 to T021. First half done 2026-12-02: v0.69.0 was cut with `pnpm release` and `--finish`, and CI run 46931866622 signed it with the new cert (signer SHA-256 `743d97db...3fc63265`), verified it and published; the first attempt (run 46926070923) failed in the publish guard (fixed by #2571, tag moved before any release existed). Still open: the clean-profile install and update from v0.68.0.
- [ ] T023 SC-007. `git grep -n "release:local\|release-local"` finds nothing outside `CHANGELOG.md` and this spec's records; `pnpm ci:local` on the final head.

## Coverage

| Requirement | Task |
|---|---|
| FR-001 | T001, T002, T003 |
| FR-002 | T004, T005 |
| FR-003, FR-015 | T007 |
| FR-004 | T007 |
| FR-005 | T008 |
| FR-006 | T009 |
| FR-007 | T010 |
| FR-008, FR-017 | T011 |
| FR-009 | T012 |
| FR-010 | T010, T013 |
| FR-011 | T014 |
| FR-012 | T016, T017, T018 |
| FR-013 | T006 |
| FR-016 | T006 (merge order), T024 (guard step) |
| FR-014 | T019, T020, T021 |
| SC-001, SC-002 | T003 |
| SC-003 to SC-005 | T015, T022 |
| SC-006 | T006, T022 |
| SC-007 | T023 |

## File map by group

- A: `scripts/new-signing-cert.ps1` (new). B: `src-tauri/certs/refract-codesign-ci.cer` (new), `src-tauri/src/updates/signature.rs`. C: `.github/workflows/release.yml`, `scripts/release-verify-signature.mjs` (new), `scripts/release-finish.mjs`, `scripts/release-pr.mjs`, `scripts/release-pr.test.mjs`, `scripts/release-changelog.mjs`. D: `README.md`, `docs/development/test-strategy.md`, other docs T018 finds. E: `scripts/release-local.mjs` (deleted), `package.json`, `README.md`, `specs/006-installer-and-updates/`, `docs/PLAN.md`.
- Groups A and B are one slice, C and D can share a branch, E is its own PR.

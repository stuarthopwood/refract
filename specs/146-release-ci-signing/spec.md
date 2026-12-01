# Feature Specification: Release automation with GitHub Actions (#1808)

**Feature Branch**: `docs/1808-release-ci` (planning); build branches are cut per task group
**Created**: 2026-12-01
**Status**: Clarified (answers taken from the "Decided (Stuart, 2026-12-01 grill)" comment on #1808, https://github.com/stuarthopwood/refract/issues/1808#issuecomment-7314819483)
**Input**: GitHub issue #1808 (epic #1810). Route: Specify (new spec): release automation is its own concern; spec 006 owns the in-app update flow and spec 016 the Rust build, and neither covers a release pipeline. Decision record: [ADR 0019](../../docs/adr/0019-ci-signs-releases-with-an-exportable-cert.md). Ground read in this worktree (`origin/main`): `.github/workflows/release.yml`, `scripts/release.mjs`, `scripts/release-finish.mjs`, `scripts/release-pr.mjs`, `scripts/release-local.mjs`, `src-tauri/src/updates/signature.rs`, README "Releasing", `docs/development/test-strategy.md`, `.github/ci-local.yml`. The issue's own `pinion-issue-triage` bot comment was not present on the issue when read (only Stuart's two comments), so the pickup plan is the Specify route of AGENTS.md.

Items marked **INFERENCE** are not verified and are not product decisions.

## Clarifications

### Session 2026-12-01

- Q: Where does signing happen? A: In CI, with a NEW exportable self-signed code-signing cert. Its PFX (base64) and password are the secrets `REFRACT_SIGNING_PFX_BASE64` and `REFRACT_SIGNING_PFX_PASSWORD` of a protected GitHub environment `release`, deployable from `v*` tags only. `SIGNING_CERT_SHA256_PINS` gains the new cert's SHA-256 beside the old one; the old cert stays pinned until a later release drops it (Decided 1, ADR 0019).
- Q: What starts a release? A: `pnpm release` keeps opening the `chore(release): vX.Y.Z` PR from Conventional Commit titles. After the merge, `--finish` pushes the `v*` tag. `release.yml` grows from build-and-check into tag/manifest check, the full suite (#1806 strategy), build, sign, verify the signature against the pin, and publish (signed setup exe plus `.sha256`, notes from the changelog, not a draft). It refuses to publish on any failure, keeps secrets out of logs, and gives `contents: write` only to the publish job (Decided 2).
- Q: What happens to the local path? A: Exactly one bridge release goes through `pnpm release:local`: it ships the dual pin, signed with the old cert. From the next release on CI publishes, and `scripts/release-local.mjs`, its `package.json` script and its README section are deleted (Decided 3).
- Q: Prereleases or channels? A: None (Decided 4).
- Q: How is the cert made? A: An agent-written PowerShell script creates an exportable cert (RSA 3072, code-signing EKU only, 5 years) and exports a password-protected PFX to a scratch path. Stuart runs it, sets the secrets and the environment, trusts the cert locally and deletes the PFX. No agent handles the key (Decided 5).
- Q: What does "the full suite" mean on a runner? A: The #1806 strategy: `docs/development/test-strategy.md` names `pnpm ci:local` as the full tier and says Actions never runs it because it used up the Actions minutes (2026-10-14). The release run is the one place the full suite runs on Actions, once per release tag. **INFERENCE**: the job runs `node scripts/ci-local.mjs` (it reads `jobs.*.steps[].run` of `.github/ci-local.yml`); T008 checks that it works on a clean `windows-latest` runner and, if not, lists the same commands in the workflow.
- Q: Which jobs hold the key? A (my decision, flagged for Stuart): only `publish` reads the secrets. `build` runs the dependency install and the Tauri build with no secret, uploads the unsigned installer as an artifact, and `publish` signs that installer. Consequence: the `refract-tauri.exe` packed inside the installer is not Authenticode-signed under CI (today `release-local.mjs` signs it through `bundle.windows.signCommand`). The updater checks only the installer's signature (`verify_installer_signature`), so no update is affected; the cost is that the embedded copy loses its signature. The alternative (sign during the build, so the key sits beside `pnpm install` and the Rust build) was rejected: a malicious dependency would then read the key.
- Q: How does the bridge tag avoid a second publisher? A: Group C (the publish job) lands only after the bridge release is out. The bridge tag push therefore still runs today's verify-only workflow, and `pnpm release:local` publishes. The publish job also refuses when a release for the tag already exists, so a re-run never overwrites a published asset.
- Q: How does CI learn the expected signer? A: The new cert's public half is committed beside the old one (`src-tauri/certs/refract-codesign-ci.cer`, produced by the cert script). The verify step requires the signer's SHA-256 to equal that file's SHA-256 AND to be present in `SIGNING_CERT_SHA256_PINS` (parsed from `signature.rs`). **INFERENCE**: the file name.
- Q: Tests? A: no new unit tests while prototyping (AGENTS.md); acceptance is a dry run of the workflow plus a read of its logs. **INFERENCE**: the pin parse is written as a pure function so a later lane can test it.

## User Scenarios & Testing

### US1 (P1): A merged release PR becomes a signed GitHub release
After the `chore(release): vX.Y.Z` PR merges and `pnpm release --finish vX.Y.Z` pushes the tag, CI builds, signs, verifies and publishes the release with the signed installer, its `.sha256` and the changelog notes. No second command is run on a developer machine.
**Independent test**: run the workflow with `workflow_dispatch` and `publish: false` (**INFERENCE**), confirm verify, test and build run and the publish job is skipped.

### US2 (P1): A failed check publishes nothing
A tag/manifest mismatch, a failing test, a failing build, a signature that does not match the pin, or a release that already exists stops the run before `gh release create`. No draft and no partial release is left.
**Independent test**: push a scratch tag whose version differs from `tauri.conf.json`; the run fails at the first job.

### US3 (P1): An installed client updates across the cert change
A client from before the bridge release updates to the bridge release (old cert), and from there to a CI-signed release (new cert), because the bridge binary carries both pins.
**Independent test**: install the bridge release on a clean profile, then offer the next CI-signed release; the pin check passes.

### US4 (P1): The signing key never reaches an agent or a log
The key exists only in the cert script's scratch PFX on Stuart's machine until he stores it as a secret and deletes the file, and on the runner during the publish job. No log line, artifact or cache holds it.
**Independent test**: read the dry-run logs for the secret names and values (masked); confirm the runner's PFX path is deleted at the end of the job.

### US5 (P2): One release path
After the bridge release, no `release:local` script, package script or README section remains, and the README describes the CI release.

## Requirements

- **FR-001** A PowerShell script `scripts/new-signing-cert.ps1` (new) creates a self-signed code-signing cert (RSA 3072, code-signing EKU only, `CA:false`, 5 years), exports a PFX protected by a password it prompts for (never a command-line argument, never echoed) to a scratch path under `%TEMP%`, exports the public `.cer` beside it, prints the SHA-256 and SHA-1 thumbprints, prints the steps Stuart still runs by hand (set both secrets, create the `release` environment with tag-only deployment, trust the cert locally, delete the PFX), and removes the cert from `Cert:\CurrentUser\My` after export. An agent writes it; Stuart runs it. No agent runs it with a real password or reads the PFX.
- **FR-002** `SIGNING_CERT_SHA256_PINS` in `src-tauri/src/updates/signature.rs` contains the new cert's SHA-256 beside the old one. The new cert's public half is committed at `src-tauri/certs/refract-codesign-ci.cer`. The old pin stays.
- **FR-003** `.github/workflows/release.yml` is renamed "Release" and triggers on `push` of tags `v*` and on `workflow_dispatch` with a `publish` boolean input (default false) for the dry run (**INFERENCE**). Top-level `permissions` is `contents: read`; `concurrency` group `release-${{ github.ref }}` with `cancel-in-progress: false`.
- **FR-004** A first job `verify` checks the tag matches `src-tauri/tauri.conf.json`'s version (today's step) and also `package.json` and `src-tauri/Cargo.toml`, and checks the tagged commit is on `main` (`git merge-base --is-ancestor`), so a stray tag on a branch never publishes.
- **FR-005** A `test` job (needs `verify`; `contents: read`) runs the full suite (the `pnpm ci:local` steps, the #1806 strategy). It must pass before anything is signed.
- **FR-006** A `build` job (needs `test`; `contents: read`; no secrets) builds the NSIS bundle with `pnpm tauri build` and uploads the unsigned `*-setup.exe` as a workflow artifact with a short retention.
- **FR-007** A `publish` job (needs `build`; `environment: release`; `permissions: contents: write`; runs only for a `v*` tag push or a dispatch with `publish: true`) downloads the artifact, decodes `REFRACT_SIGNING_PFX_BASE64` to a file under `$RUNNER_TEMP`, imports it into the runner's `Cert:\CurrentUser\My` with the password from `REFRACT_SIGNING_PFX_PASSWORD` as a non-exportable key, deletes the file, signs the installer with `signtool` (`/sha1 <thumbprint> /fd SHA256 /tr http://timestamp.digicert.com /td SHA256`), writes the `.sha256` sidecar, verifies, and publishes. It is the only job with `contents: write` and the only job that reads the secrets.
- **FR-008** The verify step requires `Get-AuthenticodeSignature` to report a signature whose signer certificate's SHA-256 equals the committed `refract-codesign-ci.cer`'s SHA-256 and appears in `SIGNING_CERT_SHA256_PINS`, a trusted timestamp is present, and the only chain error is the untrusted root (the rule `signature.rs` applies). Any failure ends the job before `gh release create`.
- **FR-009** The release is created with `gh release create vX.Y.Z --verify-tag --notes-file <section>` for the signed installer and its `.sha256`, not a draft and not a prerelease. The notes are the `## vX.Y.Z` section of `CHANGELOG.md` (the extraction `release-changelog.mjs` already does). The job refuses when a release for the tag already exists.
- **FR-010** Secrets stay out of logs: each secret is passed through a step `env:` for the one step that needs it, never on a command line and never expanded with `${{ }}` inside a `run:` script body (skill `harden-github-actions-injection`); the key bytes are never printed; `Set-PSDebug`, `-Verbose` and `set -x` are not used; the decoded PFX is removed in an `if: always()` step. Third-party actions stay pinned to a commit SHA as today.
- **FR-011** `scripts/release-finish.mjs` pushes the tag as today; once group C is in, its closing message no longer prints `release:local` publish commands and prints the command to watch the run (`gh run list --workflow release.yml --limit 1`). `publishCommands` in `scripts/release-pr.mjs` and its assertion in `scripts/release-pr.test.mjs` change in the same task (an existing assertion that pins a mutable contract is updated, not re-pinned); `scripts/release-changelog.mjs` keeps its notes extraction and loses its `release-local` mention.
- **FR-012** The README "Releasing" section describes the CI release (trigger, jobs, secrets, environment), the dual-pin rotation, the 5-year expiry of the new cert with its renewal note, and the one bridge release until it is out. After group E it has no `release:local` text.
- **FR-013** The bridge release is cut with `pnpm release` then `pnpm release --finish`, then published with `pnpm release:local -- --notes-from-changelog` from a detached worktree, signed with the old cert. **This needs Stuart:** the old key is in his `Cert:\CurrentUser\My`. Group C (the publish job) starts only after the bridge release is on GitHub and a clean-profile client has updated to it.
- **FR-014** After the first CI-published release is verified (which follows the bridge release), `scripts/release-local.mjs`, the `release:local` entry in `package.json`, the README section for it, and the `release:local` references in `specs/006-installer-and-updates` and `docs/PLAN.md` (where they call it the current route) go. The old pin and `src-tauri/certs/refract-codesign.cer` stay until a later release drops the old pin. The local path stays until then as the fallback if the first CI release fails.
- **FR-015** No prerelease or channel: the workflow has no `--prerelease`, no `latest` toggling and no `-rc` handling. **INFERENCE**: `release.mjs` already refuses a pre-release version string (T007 reads it).

## Success Criteria

- **SC-001** Running the cert script on Stuart's machine produces a PFX under `%TEMP%`, a `.cer` and both thumbprints, and leaves no cert in his store; Stuart deletes the PFX after the secrets are set.
- **SC-002** The `release` environment exists with the two secrets and a tag-only deployment rule, checked by Stuart (an agent cannot read secrets).
- **SC-003** A dry run (`workflow_dispatch`, `publish: false`) runs verify, test and build and ends before the publish job; a run with `publish: true` on a scratch tag publishes an installer that `Get-AuthenticodeSignature` shows signed by the new cert.
- **SC-004** A tag whose version differs from the manifests, a failing test, a bad signature and an existing release each stop the run with no GitHub release created.
- **SC-005** No log line of any run shows a secret value; the PFX file is absent at the end of the job.
- **SC-006** A clean-profile install of the bridge release updates to a CI-signed release through the real pin check.
- **SC-007** After group E, `git grep -n "release:local\|release-local"` finds nothing outside `CHANGELOG.md` history and this spec's own records.

## Out of scope

Prereleases and channels (Decided 4); dropping the old pin (a later release); a purchased or HSM-backed cert; the signature on the `refract-tauri.exe` inside the installer (see the clarification above); macOS or Linux installers; SmartScreen reputation; the `docs/PLAN.md` row for this spec (the controller owns it); any `src/` change in this planning PR.

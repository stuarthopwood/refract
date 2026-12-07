# Implementation Plan: Release automation with GitHub Actions (#1808)

**Branch**: `docs/1808-release-ci` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md) | **Decision**: [ADR 0019](../../docs/adr/0019-ci-signs-releases-with-an-exportable-cert.md)
**Input**: spec 146 (clarified). Citations are as read in this worktree (`origin/main`); a path marked "new" does not exist yet; **INFERENCE** marks anything not read or run.

## Summary

CI gets the signing key in a protected `release` environment and becomes the only publisher. The release PR flow does not change. A cert script (written by an agent, run by Stuart) creates the new cert; the updater gains a second pin; one bridge release (signed locally with the old cert) teaches installed clients both pins; then `release.yml` grows `verify`, `test`, `build` and `publish` jobs; then the local release path is deleted. No `src/` change.

## Verified facts (read in this worktree)

- `.github/workflows/release.yml` (100 lines): trigger `push` tags `v*`; top-level and job `permissions: contents: read`; `concurrency` group `release-${{ github.ref }}`; one job `build-and-verify` on `windows-latest` (45-minute timeout) with `CARGO_TARGET_DIR` and `CARGO_INCREMENTAL=0`; steps: checkout (SHA-pinned, `persist-credentials: false`), pwsh tag-versus-`tauri.conf.json` check, pnpm and Node 22 setup, Rust setup, `pnpm install --frozen-lockfile`, `pnpm tauri build`, locate `*-setup.exe` under `release\bundle\nsis`. Its header says it never publishes and points to `pnpm release:local`.
- `scripts/release.mjs` (392 lines): `pnpm release [patch|minor|major] [--dry-run]` cuts `release/vX.Y.Z`, bumps four manifests, prepends the changelog, runs `ci:local`, opens a one-PR stack with `gh stack`, stops. `--finish vX.Y.Z` (`scripts/release-finish.mjs`) finds the merged PR, checks versions at the squash commit, tags, pushes the tag and prints `publishCommands(...)` from `scripts/release-pr.mjs:227` (asserted in `scripts/release-pr.test.mjs:198`).
- `scripts/release-local.mjs` (438 lines): `CERT_THUMBPRINT` `31B95999D331BD33210126432FAB3FF18ECA5DBD`, `TIMESTAMP_URL` `http://timestamp.digicert.com`; `locateSigntool` (highest installed Windows SDK), `buildRelease` (a `--config` overlay sets `bundle.windows.signCommand`), `verifySignature` (status, signer SHA-256 against the pin, trusted timestamp), `verifyEmbeddedMainExeSignature` (7-Zip, optional), `writeChecksum`, `resolveReleaseNotesArgs` (`--notes-from-changelog` through `extractChangelogSection` from `scripts/release-changelog.mjs`), `publishRelease` (`gh release create <tag> <assets> --verify-tag`).
- `src-tauri/src/updates/signature.rs`: `SIGNING_CERT_SHA256_PINS` at line 8 (a list "so a rotation can ship one transitional release that old and new clients both accept"; one entry today); `verify_installer_signature(path)` accepts the untrusted-root chain outcome only when it is the sole chain error and the signer's SHA-256 matches a pin. Non-Windows builds return an error.
- Files that mention `release:local` or `release-local` (git grep): `.github/workflows/release.yml`, `README.md`, `docs/PLAN.md`, `package.json` (line 49), `scripts/release-changelog.mjs`, `scripts/release-local.mjs`, `scripts/release-pr.mjs`, `scripts/release-pr.test.mjs`, `specs/006-installer-and-updates/spec.md` and `tasks.md`.
- `docs/development/test-strategy.md`: the full tier is `pnpm ci:local`, "Locally"; Actions runs only `pr-fast.yml` because the full suite used up the Actions minutes (2026-10-14). `.github/ci-local.yml` is read only for `jobs.*.steps[].run` by `scripts/ci-local.mjs`.
- `.github/workflows/` holds `codeql.yml`, `issue-triage.yml`, `pr-fast.yml`, `release.yml`.
- README "Releasing" (lines 90 to 248) already documents the rotation order (new cert, then a transitional release signed with the old cert, then switch) that this plan follows with an exportable cert in place of a non-exportable one.
- Specs 006 (installer and updates) and 016 (Tauri Rust build) exist; neither has a release-pipeline requirement (grep of `sign`, `publish`, `release.yml` found update-flow text only). Highest spec directory is `145-idle-agent-stop`.

## Design

1. **Cert**: `scripts/new-signing-cert.ps1` (T001) creates, exports and removes the cert from the store; the PFX never reaches the repo, the clipboard or an agent. Stuart stores it as environment secrets (T003).
2. **Dual pin**: the new cert's `.cer` is committed; `SIGNING_CERT_SHA256_PINS` gets a second entry (T004). Releases keep the old cert until the next release.
3. **Bridge**: the first release built from the dual-pin commit is cut as today and published with `pnpm release:local` (T006). Group C merges only after it, and the `publish` job's first step also skips cleanly (notice, exit 0) when the secrets are empty or the tag's release exists (FR-016, T024), because `--finish` pushes the tag before the local publish and a CI publish would otherwise race it or ship a new-cert installer before clients hold the dual pin.
4. **Workflow** (T007 to T013, T024), one file, four jobs chained with `needs`: `verify` (tag, manifests, on `main`) to `test` (`pnpm ci:local`) to `build` (unsigned installer, uploaded as an artifact, no secret) to `publish` (`environment: release`, `contents: write`, the only reader of the secrets). Signing in `publish` uses `signtool` on a cert imported non-exportable from `$RUNNER_TEMP`. Verification does not reuse `verifySignature` from `release-local.mjs` (it needs Status `Valid`, true only on a machine whose root store trusts the cert); it imports the public `.cer` into the runner's Root store, then requires Status `Valid`, a timestamp and the signer's SHA-256 equal to the committed `.cer` and in the pin list (FR-008, T011). Publishing uses `gh release create --verify-tag --notes-file` with the changelog section.
5. **Key handling**: secrets live in one step's `env:` each; no `${{ }}` in script bodies; an `if: always()` step deletes the decoded PFX and the imported cert.
6. **`--finish`** (T014): prints the run to watch instead of local publish commands.
7. **Docs** (T016 to T018) and **deletion** (T019 to T021) follow; the deletion waits for the first CI release to prove itself (T022) so the local path stays a fallback.

## Risks

- **A signing failure on the first CI release** (cert import, `signtool` path on the runner image): the old cert and `release:local` still exist until T019, so a release can still ship. T015's dry run exercises everything up to the secrets.
- **The embedded `refract-tauri.exe` is unsigned under CI** (see the spec's clarification). Accepted: the updater checks only the installer. Revisit if a Windows security product flags the unsigned inner binary (**INFERENCE**: self-signed untrusted root means SmartScreen and AV treat both copies alike).
- **`pnpm ci:local` on a runner** may need a developer-machine path (`CARGO_TARGET_DIR` convention in `CONTEXT.md`) or exceed a sensible timeout (**INFERENCE**; T008 settles it, and the release run is once per tag).
- **A leaked secret**: mitigated by tag-only deployment, one-job exposure and a log read in T015; recovered by rotating the cert (README renewal order).
- **The cert script runs on Stuart's PC** and cannot be tested by an agent; T002's independent review and a parse check are the substitute.
- **Windows PowerShell and `New-SelfSignedCertificate`** availability on Stuart's PC (**INFERENCE**: present, it created the first cert).

## Complexity

No constitution violation (Principle V: keys are secrets, never in the repo or logs). New files: `scripts/new-signing-cert.ps1`, `scripts/release-verify-signature.mjs`, `src-tauri/certs/refract-codesign-ci.cer`. Deleted at the end: `scripts/release-local.mjs`.

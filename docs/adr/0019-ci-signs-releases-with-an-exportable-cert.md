# CI signs releases with an exportable cert, behind a dual pin and one bridge release

Status: Accepted. Date: 2026-12-01. Decider: Stuart (epic #1810, issue #1808 grill). This replaces the 2026-10-14 decision to sign only on Stuart's PC, and the 2026-11-27 "not for v1" note on #1808.

**Context:**

- Today a release needs one machine. `scripts/release-local.mjs` signs the NSIS installer with a self-signed code-signing cert (SHA-1 thumbprint `31B95999D331BD33210126432FAB3FF18ECA5DBD`) whose private key is non-exportable and lives in Stuart's `Cert:\CurrentUser\My`. `.github/workflows/release.yml` only builds and checks, because an installer CI produced would be unsigned and the updater would reject it.
- The updater accepts an installer only when its signer leaf cert's SHA-256 equals an entry of `SIGNING_CERT_SHA256_PINS` (`src-tauri/src/updates/signature.rs`, line 8) and the chain has no error other than an untrusted root. The pin is an exact byte match, not an expiry or chain decision.
- A client binary only knows the pins it was built with. A new cert signs a release no installed client accepts until some earlier release has taught clients the new pin.
- Constitution Principle V (Tauri security baseline) applies: signing keys never appear in the repo or in logs.

**Decision:**

- **CI signs with a new exportable self-signed cert.** Its PFX (base64) and password are the secrets `REFRACT_SIGNING_PFX_BASE64` and `REFRACT_SIGNING_PFX_PASSWORD`, stored as secrets of a protected GitHub environment named `release` that deploys from `v*` tags only. Only the publish job names that environment, so no pull request, branch or other workflow can read the key.
- **Dual pin.** `SIGNING_CERT_SHA256_PINS` gains the new cert's SHA-256 beside the old one. The old cert stays pinned until a later release drops it.
- **One bridge release.** The first release that carries the dual pin is still cut with `pnpm release:local`, signed with the old cert, so every installed client accepts it and then knows both pins. From the next release on, CI signs and publishes. Then `scripts/release-local.mjs`, its `package.json` script and its README section are deleted, so one release path remains.
- **The key never passes through an agent.** An agent-written PowerShell script creates the cert (RSA 3072, code-signing EKU only, `CA:false`, 5 years) and exports a password-protected PFX to a scratch path. Stuart runs it, sets the secrets and the environment, trusts the cert on his own machine and deletes the PFX.
- **No prereleases, no channels.** A `v*` tag is always a full release.

**Alternatives considered:**

- **A self-hosted runner on Stuart's PC.** It keeps the non-exportable key, but it needs the PC on and exposed to workflow code from a private repo, it is another machine to patch, and the release still depends on one machine, which is the problem the issue names.
- **Keep signing locally and let CI only build.** This is the status quo. It leaves publishing tied to one machine and keeps two paths for any future change.
- **Re-issue the cert and ship it with no bridge.** Installed clients would reject the first CI release, so every user would need a manual reinstall.
- **A commercial or cloud-HSM code-signing service.** Out of scope for a single-developer app; the updater trust anchor is the pin, which a self-signed cert satisfies.

**Consequences:**

- Anyone who can write to a workflow that runs under the `release` environment could try to leak the key. The mitigations are the tag-only deployment rule, `contents: write` only on the publish job, secrets read only by the sign step, no secret echoed to a log, and the PFX deleted from the runner before the job ends. Tag pushes are limited to Stuart. The residual risk is accepted: the cert only proves "this came from Refract's pipeline", and a leak is recovered by pinning a new cert in a release signed with the other pin.
- A client that has not updated since before the bridge release cannot update straight to a CI-signed release; it must install the bridge release first. The bridge release is the only stop on that path.
- Between the merge of the dual pin and the bridge release, no `v*` tag may be pushed to a build that publishes: the publish job lands only after the bridge release (spec 146 group C), so the bridge tag push still runs the verify-only workflow.
- The bridge release needs Stuart in person: he must have the old cert in his store and run `pnpm release:local`. Nothing in the plan after that step is blocked by an agent.
- The cert expires 5 years after creation. Before then, repeat this change: create a new cert, add its pin beside the current one, cut a release signed with the current cert, then switch the secrets. The README renewal note moves to the new CI section.
- ADR 0018 and every other record are not affected. The updater's pin check and its accepted-untrusted-root rule do not change.
- Revisit if the updater moves to a trusted-root chain (a purchased cert), or if the repo gains contributors who can push tags.

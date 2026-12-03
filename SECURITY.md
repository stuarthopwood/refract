# Security policy

## Supported versions

Only the latest release of Refract gets security fixes. Before you report a problem, update to the latest release from the in-app updater or the [Releases](https://github.com/stuarthopwood/refract/releases) page.

## Report a vulnerability

Report a suspected vulnerability privately. Don't open a public issue, pull request, or discussion for it.

1. On the repository's **Security** tab, click **Report a vulnerability**, or go straight to the [private reporting form](https://github.com/stuarthopwood/refract/security/advisories/new).
2. Describe the problem, the affected version, and the steps to reproduce it. Include a proof of concept if you have one.

## What to expect

Refract has one maintainer, so response times vary; you'll usually get an acknowledgement within a week. A confirmed vulnerability is fixed in a new release, and its advisory is published when the fix ships. You're credited in the advisory unless you ask not to be.

## Scope

In scope: the Refract desktop app (the Rust backend in `src-tauri/` and the renderer in `src/`), its installer and updater, and this repository's GitHub Actions workflows.

Out of scope: vulnerabilities in `omp` itself or in third-party dependencies (report them upstream), and attacks that need an already compromised machine or user account.

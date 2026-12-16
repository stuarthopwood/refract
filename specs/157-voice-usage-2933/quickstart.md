# Quickstart: validating Voice usage (#2933)

Runnable checks that prove the feature end to end once tasks.md is done. Contracts and columns live in [contracts/](contracts/) and [data-model.md](data-model.md); they are not repeated here.

## Prerequisites

- A worktree off `origin/main`, `CARGO_TARGET_DIR` at the shared build cache, and a build slot (AGENTS.md "Verifying the Rust build").
- No Gemini key is needed: rows are seeded through the recorder with a fake clock.

## Rust checks (new modules only)

1. `cargo test usage::schema` opens a seeded version 7 database and finds `user_version` 8 and the old rows (SC-001).
2. `cargo test usage::voice` covers prices (SC-002), recorder rows and the privacy column set (SC-003), and queries.
3. `cargo test --test csp_voice_usage` proves `connect-src` and the capability files are unchanged (SC-004).
4. `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings`.

## Renderer checks

1. `pnpm exec vitest run src/renderer/features/usage src/renderer/state/usage-store.test.ts src/renderer/components/StatCard.test.tsx`.
2. `pnpm typecheck`, the `check:*` scripts and `check:ui-text`.

## Live check (T039)

1. Build with `pnpm exec tauri build --debug --no-bundle`, copy the exe and a scratch `REFRACT_DATA_DIR` under `%TEMP%\scratch\2933\` (never `%APPDATA%`).
2. Seed three states: no voice rows, rows for all three modes, and a row with an unknown model.
3. Open Usage. Expect: the empty text of decision 11; three cards in order with "Est." cost; "Unknown" and `est. $0.04 + unknown` for the mixed set; chart and table with identical figures; a note that voice follows only the date range.
4. Change the range and confirm the polite live region announces once and the section re-queries.

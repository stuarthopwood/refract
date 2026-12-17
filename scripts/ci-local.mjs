#!/usr/bin/env node
// `pnpm ci:local`: runs every `run:` step of `.github/ci-local.yml` locally, in order, stopping at the first failure.
// Re-parses the file so the step list cannot drift; `uses:` setup steps are skipped. `--list` prints the steps and exits.
// Steps marked `tier: rust` are skipped when no changed path touches a Rust input (ci-local-tier.mjs); `--full` runs them all.
// REFRACT_CI_JOBS (positive integer, default 2) sets CARGO_BUILD_JOBS for every step, overriding any inherited value; a final table gives per-step wall time.
// CARGO_TARGET_DIR passes through unchanged; incremental compilation is off repo-wide in `.cargo/config.toml` (#1736).
// Cargo/tauri steps refuse a worktree-local target (#946) and warn when the cache is over 10 GB.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  describeJobs,
  formatSummary,
  parseSteps,
  printListIfRequested,
  resolveCargoJobs,
  resolveIncremental,
  stepEnv,
} from './ci-local-steps.mjs';
import { guardRustSteps, runSteps, targetSizeLine } from './ci-local-run.mjs';
import { ensureFreshRefractCrates } from './cargo-target-guard.mjs';
import { decideRustTier, describeSkips, isSkipped, listChangedPaths, summaryRows } from './ci-local-tier.mjs';
import { requireSharedCargoTarget } from './verify-tauri-scratch-helpers.mjs';
import { CACHE_WARN_BYTES, dirSizeBytes, formatGiB, runningCargoExecutables } from './cargo-cache-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const WORKFLOW_PATH = path.join(repoRoot, '.github', 'ci-local.yml');
const WORKFLOW_REL = path.relative(repoRoot, WORKFLOW_PATH).replace(/\\/g, '/');

function fail(message) {
  console.error(`ci-local: ${message}`);
  process.exit(1);
}

function loadSteps() {
  try {
    return parseSteps(readFileSync(WORKFLOW_PATH, 'utf8'), WORKFLOW_REL);
  } catch (err) {
    return fail(err.message);
  }
}

function runStep(step, env) {
  const start = Date.now();
  const result = spawnSync(step.run, { cwd: repoRoot, stdio: 'inherit', shell: true, env });
  const durationMs = Date.now() - start;
  if (result.error) {
    return { ok: false, durationMs, detail: result.error.message };
  }
  return { ok: result.status === 0, durationMs, detail: result.status };
}

function resolveJobsOrFail() {
  try {
    return resolveCargoJobs(process.env);
  } catch (err) {
    return fail(err.message);
  }
}

function resolveIncrementalOrFail() {
  try {
    return resolveIncremental(process.env);
  } catch (err) {
    return fail(err.message);
  }
}

function warnIfCacheLarge() {
  const size = dirSizeBytes(path.resolve(process.env.CARGO_TARGET_DIR), CACHE_WARN_BYTES);
  if (size > CACHE_WARN_BYTES) {
    console.warn(`ci-local: warning: shared cargo target is over ${formatGiB(CACHE_WARN_BYTES)}; run \`pnpm cache:sweep\` to prune stale artefacts.`);
  }
}

// A still-running exe from an earlier `cargo test` makes the linker fail with LNK1105 / error 1224 (#1733).
function warnIfTestExeRunning() {
  const running = runningCargoExecutables(path.resolve(process.env.CARGO_TARGET_DIR));
  if (running.length > 0) {
    console.warn(`ci-local: warning: ${running.length} executable(s) in the shared cargo target are locked or running, and a link that replaces one fails with LNK1105 / error 1224. Wait for that run to finish or end it (by PID, never by image name):\n  ${running.join('\n  ')}`);
  }
}

function main() {
  const steps = loadSteps();
  if (printListIfRequested(process.argv, steps, console.log)) {
    return;
  }
  const resolved = resolveJobsOrFail();
  const env = stepEnv(process.env, resolved.jobs);
  const incremental = resolveIncrementalOrFail();
  console.log(
    `ci-local: ${describeJobs(resolved)}; RUST_TEST_THREADS is left as set; Rust steps ${incremental ? 'build incrementally (REFRACT_CI_INCREMENTAL=1)' : 'use the repo incremental setting'}.`,
  );
  const full = process.argv.includes('--full');
  const decision = decideRustTier({ full, changed: full ? { paths: [] } : listChangedPaths(spawnSync, repoRoot), steps });
  console.log(
    decision.runRust
      ? `ci-local: running every step (${decision.reason}).`
      : `ci-local: skipping the Rust tier (${decision.reason}); \`--full\` runs it anyway.`,
  );
  describeSkips(steps, decision).forEach((line) => console.log(line));
  // Unset, cargo falls back to a worktree-local `src-tauri/target` (#946); refuse before any step runs.
  if (steps.some((step) => step.tier === 'rust' && !isSkipped(step, decision))) {
    try {
      requireSharedCargoTarget(repoRoot);
    } catch (err) {
      fail(err.message);
    }
    warnIfCacheLarge();
    warnIfTestExeRunning();
  }
  const startedAt = Date.now();
  const guardedRun = guardRustSteps(runStep, () => ensureFreshRefractCrates({ repoRoot, targetDir: path.resolve(process.env.CARGO_TARGET_DIR) }));
  const { results, failedAt } = runSteps(steps, { decision, env, incremental, run: guardedRun });
  const rows = summaryRows(steps, results, decision);
  const totalMs = Date.now() - startedAt;
  console.log('\nci-local summary:');
  formatSummary(rows, totalMs).forEach((line) => console.log(line));
  const sizeLine = targetSizeLine(steps, results, {
    measure: (capBytes) => dirSizeBytes(path.resolve(process.env.CARGO_TARGET_DIR), capBytes),
    capBytes: CACHE_WARN_BYTES,
    formatBytes: formatGiB,
  });
  if (sizeLine) {
    console.log(sizeLine);
  }

  if (failedAt !== -1) {
    fail(`"${steps[failedAt].name}" failed; stopping.`);
  }

  const ranCount = results.filter(Boolean).length;
  console.log(`\nci-local: ${ranCount} step(s) passed, ${steps.length - ranCount} skipped.`);
}

main();

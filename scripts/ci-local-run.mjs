// The step loop and post-run size line of `pnpm ci:local`, with the process spawn injected so tests can drive them.
import { envForStep, formatTargetSize } from './ci-local-steps.mjs';
import { isSkipped } from './ci-local-tier.mjs';

// Runs steps in order, skipping tier-skipped ones and stopping at the first failure.
// `run(step, env)` returns `{ ok, durationMs }`; `results[i]` is set only for steps that ran.
export function runSteps(steps, { decision, env, incremental, run, log = console.log }) {
  const results = [];
  let failedAt = -1;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (isSkipped(step, decision)) {
      continue;
    }
    log(`\n> ${step.name}\n  $ ${step.run}`);
    results[i] = run(step, envForStep(env, step, incremental));
    if (!results[i].ok) {
      failedAt = i;
      break;
    }
  }
  return { results, failedAt };
}

// Wraps `run` so the shared cargo target is checked before every rust-tier step; a guard error fails that step like any other.
export function guardRustSteps(run, guard) {
  return (step, env) => {
    if (step.tier !== 'rust') {
      return run(step, env);
    }
    const start = Date.now();
    try {
      guard();
    } catch (err) {
      return { ok: false, durationMs: Date.now() - start, detail: err.message };
    }
    return run(step, env);
  };
}

// Null unless a rust-tier step ran (a failed one still grew the target). `measure(capBytes)` may stop walking once the
// total passes the cap, so an over-cap answer is a lower bound and is reported as such.
export function targetSizeLine(steps, results, { measure, capBytes, formatBytes }) {
  if (!results.some((result, i) => result && steps[i].tier === 'rust')) {
    return null;
  }
  return `ci-local: ${formatTargetSize(measure(capBytes), capBytes, formatBytes)}.`;
}

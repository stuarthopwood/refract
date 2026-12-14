// The pure half of `scripts/ci-local.mjs`, kept apart from the CLI so tests can import it: the CLI file
// starts with a shebang, which Vite's module runner breaks on when a Windows checkout gives it CRLF endings.
import yaml from 'js-yaml';

const DEFAULT_WORKFLOW_REL = '.github/ci-local.yml';

// Strict parse: an unknown job/step key (`env`, `if`, `strategy`, `working-directory`, ...) changes execution
// semantics ci-local does not implement, so it must fail loudly rather than diverge silently from Actions.
const ALLOWED_JOB_KEYS = new Set(['name', 'runs-on', 'timeout-minutes', 'permissions', 'steps']);
const ALLOWED_STEP_KEYS = new Set(['name', 'run', 'uses', 'with', 'id', 'tier']);

export function parseSteps(raw, workflowRel = DEFAULT_WORKFLOW_REL) {
  let doc;
  try {
    doc = yaml.load(raw);
  } catch (err) {
    throw new Error(`failed to parse ${workflowRel}: ${err.message}`);
  }
  if (doc == null || typeof doc !== 'object' || doc.jobs == null || typeof doc.jobs !== 'object') {
    throw new Error(`${workflowRel} has no top-level "jobs" map`);
  }

  const steps = [];
  for (const [jobName, job] of Object.entries(doc.jobs)) {
    if (job == null || !Array.isArray(job.steps)) {
      throw new Error(`${workflowRel}: job "${jobName}" has no "steps" array`);
    }
    for (const key of Object.keys(job)) {
      if (!ALLOWED_JOB_KEYS.has(key)) {
        throw new Error(
          `${workflowRel}: job "${jobName}" has a "${key}:" key ci-local.mjs does not understand ` +
            '-- it may change execution semantics locally without error',
        );
      }
    }
    job.steps.forEach((step, i) => {
      const where = `job "${jobName}" step ${i + 1}`;
      if (step == null || typeof step !== 'object') {
        throw new Error(`${workflowRel}: ${where} is not a mapping`);
      }
      for (const key of Object.keys(step)) {
        if (!ALLOWED_STEP_KEYS.has(key)) {
          throw new Error(
            `${workflowRel}: ${where} ("${step.name ?? '(unnamed)'}") has a "${key}:" key ` +
              'ci-local.mjs does not understand -- it may change execution semantics locally without error',
          );
        }
      }
      if (step.run == null) {
        return; // a `uses:` step (checkout/toolchain setup) -- nothing to run locally.
      }
      if (typeof step.run !== 'string') {
        throw new Error(`${workflowRel}: ${where} ("${step.name ?? '(unnamed)'}") has a non-string "run:"`);
      }
      // A multi-line run is unexpected; fail rather than flatten it into several commands.
      if (step.run.includes('\n')) {
        throw new Error(
          `${workflowRel}: ${where} ("${step.name ?? '(unnamed)'}") has a multi-line "run:", ` +
            'which ci-local.mjs does not support',
        );
      }
      // The runner substitutes `${{ }}` before the shell sees it; run unexpanded it would diverge from CI.
      if (step.run.includes('${{')) {
        throw new Error(
          `${workflowRel}: ${where} ("${step.name ?? '(unnamed)'}") has a "\${{ ... }}" GitHub ` +
            'Actions expression in its "run:", which ci-local.mjs cannot evaluate locally',
        );
      }
      if (step.tier !== undefined && step.tier !== 'rust') {
        throw new Error(`${workflowRel}: ${where} ("${step.name ?? '(unnamed)'}") has tier ${JSON.stringify(step.tier)}; the only tier is "rust"`);
      }
      steps.push({ job: jobName, name: step.name ?? step.run, run: step.run, tier: step.tier ?? 'core' });
    });
  }

  if (steps.length === 0) {
    throw new Error(`${workflowRel} has no steps with a "run:" command`);
  }
  return steps;
}

export function formatStepList(steps) {
  return steps.map((step, i) => {
    const tag = step.tier === 'rust' ? ' [rust]' : '';
    return `${String(i + 1).padStart(2)}. ${step.name} :: ${step.run}${tag}`;
  });
}

// Returns true when `--list` was given and the steps were printed, so the caller stops before running any.
export function printListIfRequested(argv, steps, log) {
  if (!argv.includes('--list')) {
    return false;
  }
  formatStepList(steps).forEach((line) => log(line));
  return true;
}

const DEFAULT_CARGO_JOBS = 2;

// REFRACT_CI_JOBS wins, else the default, and either overrides a CARGO_BUILD_JOBS the shell happened to export so a stale
// value from another session cannot set the build slot's parallelism; garbage is rejected so a typo cannot silently
// fall back to a different parallelism than the one asked for.
export function resolveCargoJobs(env) {
  const explicit = env.REFRACT_CI_JOBS;
  const [raw, source] =
    explicit !== undefined ? [explicit, 'REFRACT_CI_JOBS'] : [String(DEFAULT_CARGO_JOBS), 'default'];
  const text = raw.trim();
  const jobs = Number(text);
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(jobs)) {
    throw new Error(`${source} must be a positive integer (got ${JSON.stringify(raw)})`);
  }
  const inherited = env.CARGO_BUILD_JOBS;
  const overridden = inherited !== undefined && inherited.trim() !== String(jobs) ? inherited : undefined;
  return { jobs, source, overridden };
}

export function describeJobs({ jobs, source, overridden }) {
  const note = overridden === undefined ? '' : ` (overrode inherited CARGO_BUILD_JOBS=${overridden})`;
  return `CARGO_BUILD_JOBS=${jobs} (${source})${note}`;
}

export function stepEnv(env, jobs) {
  return { ...env, CARGO_BUILD_JOBS: String(jobs) };
}

export function formatDuration(ms) {
  if (ms < 60_000) {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  const totalSeconds = Math.round(ms / 1000);
  return `${Math.floor(totalSeconds / 60)}m${String(totalSeconds % 60).padStart(2, '0')}s`;
}

// rows: { name, status: 'ran' | 'failed' | 'skipped (rust tier)' | 'not run', durationMs? } in step order.
export function formatSummary(rows, totalMs) {
  const width = Math.max(4, ...rows.map((row) => row.name.length));
  const statusWidth = Math.max(6, ...rows.map((row) => row.status.length));
  const line = (name, status, time) => `  ${name.padEnd(width)}  ${status.padEnd(statusWidth)}  ${time.padStart(8)}`;
  return [
    line('step', 'status', 'time'),
    ...rows.map((row) => line(row.name, row.status, row.durationMs === undefined ? '-' : formatDuration(row.durationMs))),
    line('total', '', formatDuration(totalMs)),
  ];
}

import { describe, expect, it, vi } from 'vitest';
import { guardRustSteps, runSteps, targetSizeLine } from './ci-local-run.mjs';
import { summaryRows } from './ci-local-tier.mjs';

const steps = [
  { name: 'Typecheck', run: 'pnpm typecheck', tier: 'core' },
  { name: 'Rust lint', run: 'cargo clippy', tier: 'rust' },
  { name: 'Rust tests', run: 'cargo test', tier: 'rust' },
  { name: 'Check ui', run: 'pnpm check:ui-text', tier: 'core' },
];
const on = { runRust: true, reason: '--full' };
const off = { runRust: false, reason: 'docs only' };
const ok = { ok: true, durationMs: 5 };

function drive(decision, { incremental = false, failing } = {}) {
  const calls = [];
  const run = vi.fn((step, env) => {
    calls.push({ name: step.name, env });
    return step.name === failing ? { ok: false, durationMs: 7 } : ok;
  });
  const out = runSteps(steps, { decision, env: { PATH: 'x' }, incremental, run, log: () => {} });
  return { ...out, calls, run };
}

describe('runSteps', () => {
  it('runs every step in order when the rust tier is on', () => {
    const { calls, failedAt } = drive(on);

    expect(calls.map((call) => call.name)).toEqual(['Typecheck', 'Rust lint', 'Rust tests', 'Check ui']);
    expect(failedAt).toBe(-1);
  });

  it('never executes tier-skipped steps and labels them in the summary', () => {
    const { calls, results } = drive(off);

    expect(calls.map((call) => call.name)).toEqual(['Typecheck', 'Check ui']);
    expect(summaryRows(steps, results, off).map((row) => row.status)).toEqual(['ran', 'skipped (rust tier)', 'skipped (rust tier)', 'ran']);
  });

  it('stops at the first failure, reports it as failed and marks the rest not run', () => {
    const { calls, results, failedAt } = drive(on, { failing: 'Rust lint' });

    expect(calls.map((call) => call.name)).toEqual(['Typecheck', 'Rust lint']);
    expect(failedAt).toBe(1);
    expect(summaryRows(steps, results, on)).toEqual([
      { name: 'Typecheck', status: 'ran', durationMs: 5 },
      { name: 'Rust lint', status: 'failed', durationMs: 7 },
      { name: 'Rust tests', status: 'not run' },
      { name: 'Check ui', status: 'not run' },
    ]);
  });

  it('gives CARGO_INCREMENTAL=1 to rust-tier steps only when incremental is on', () => {
    const { calls } = drive(on, { incremental: true });

    expect(calls.map((call) => call.env.CARGO_INCREMENTAL)).toEqual([undefined, '1', '1', undefined]);
  });

  it('leaves every step env alone when incremental is off', () => {
    const { calls } = drive(on);

    expect(calls.every((call) => call.env.CARGO_INCREMENTAL === undefined)).toBe(true);
  });

  it('logs each executed step before running it', () => {
    const log = vi.fn();
    runSteps(steps, { decision: off, env: {}, incremental: false, run: () => ok, log });

    expect(log.mock.calls.map(([line]) => line)).toEqual(['\n> Typecheck\n  $ pnpm typecheck', '\n> Check ui\n  $ pnpm check:ui-text']);
  });
});

describe('targetSizeLine', () => {
  const gib = (bytes) => `${bytes / 2 ** 30} GB`;
  const cap = 10 * 2 ** 30;
  const options = (measure) => ({ measure, capBytes: cap, formatBytes: gib });

  it('measures and reports once a rust-tier step ran, passing the cap so the walk can stop early', () => {
    const measure = vi.fn(() => 3 * 2 ** 30);

    expect(targetSizeLine(steps, [ok, ok], options(measure))).toBe(
      'ci-local: shared cargo target after the Rust tier: 3 GB (within the 10 GB warning limit).',
    );
    expect(measure).toHaveBeenCalledWith(cap);
  });

  it('reports a failed rust-tier step too, and an over-cap lower bound as over the cap', () => {
    const line = targetSizeLine(steps, [ok, { ok: false, durationMs: 1 }], options(() => cap + 1));

    expect(line).toMatch(/over 10 GB \(OVER the 10 GB warning limit/);
  });

  it('returns null without walking the directory when no rust-tier step ran', () => {
    const measure = vi.fn();

    expect(targetSizeLine(steps, [ok, undefined, undefined, ok], options(measure))).toBeNull();
    expect(measure).not.toHaveBeenCalled();
  });
});

describe('guardRustSteps', () => {
  const rustStep = { name: 'Rust lint', run: 'cargo clippy', tier: 'rust' };
  const coreStep = { name: 'Typecheck', run: 'pnpm typecheck', tier: 'core' };

  it('runs the guard before a rust-tier step and passes the inner result through unchanged', () => {
    const order = [];
    const result = { ok: true, durationMs: 9, extra: 'kept' };
    const run = vi.fn(() => (order.push('run'), result));
    const guard = vi.fn(() => order.push('guard'));

    const out = guardRustSteps(run, guard)(rustStep, { A: '1' });

    expect(order).toEqual(['guard', 'run']);
    expect(run).toHaveBeenCalledWith(rustStep, { A: '1' });
    expect(out).toBe(result);
  });

  it('never calls the guard for a step outside the rust tier', () => {
    const run = vi.fn(() => ok);
    const guard = vi.fn();

    expect(guardRustSteps(run, guard)(coreStep, {})).toBe(ok);
    expect(guard).not.toHaveBeenCalled();
  });

  it('fails the step with the guard message and never runs it when the guard throws', () => {
    const run = vi.fn(() => ok);
    const guard = () => {
      throw new Error('lock busy');
    };

    const out = guardRustSteps(run, guard)(rustStep, {});

    expect(out).toMatchObject({ ok: false, detail: 'lock busy' });
    expect(out.durationMs).toBeGreaterThanOrEqual(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('guards only the rust steps runSteps actually executes, and stops the run on a guard failure', () => {
    const guard = vi.fn();
    const skipped = runSteps(steps, { decision: off, env: {}, incremental: false, run: guardRustSteps(() => ok, guard), log: () => {} });
    const failing = runSteps(steps, {
      decision: on,
      env: {},
      incremental: false,
      run: guardRustSteps(() => ok, () => {
        throw new Error('git failed');
      }),
      log: () => {},
    });

    expect(skipped.failedAt).toBe(-1);
    expect(guard).not.toHaveBeenCalled();
    expect(failing.failedAt).toBe(1);
    expect(failing.results[2]).toBeUndefined();
  });
});

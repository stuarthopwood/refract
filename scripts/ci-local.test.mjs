import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  describeJobs,
  formatDuration,
  formatStepList,
  formatSummary,
  parseSteps,
  printListIfRequested,
  resolveCargoJobs,
  stepEnv,
  envForStep,
  formatTargetSize,
  resolveIncremental,
} from './ci-local-steps.mjs';

const WORKFLOW = new URL('../.github/ci-local.yml', import.meta.url);

const yamlWith = (stepLines) => `jobs:\n  build:\n    steps:\n${stepLines}\n`;

describe('parseSteps', () => {
  it('keeps run steps in order and skips uses steps', () => {
    const steps = parseSteps(
      yamlWith(
        [
          '      - uses: actions/checkout@v4',
          '      - name: Typecheck',
          '        run: pnpm typecheck',
          '      - run: pnpm test',
        ].join('\n'),
      ),
    );
    expect(steps).toEqual([
      { job: 'build', name: 'Typecheck', run: 'pnpm typecheck', tier: 'core' },
      { job: 'build', name: 'pnpm test', run: 'pnpm test', tier: 'core' },
    ]);
  });

  it('reads tier: rust and rejects any other tier', () => {
    const [step] = parseSteps(yamlWith('      - name: Rust tests\n        tier: rust\n        run: cargo test'));
    expect(step.tier).toBe('rust');
    expect(() => parseSteps(yamlWith('      - name: X\n        tier: slow\n        run: cargo test'))).toThrow(/only tier is "rust"/);
  });

  it('rejects an unknown step key that would change execution semantics', () => {
    const raw = yamlWith('      - name: Gated\n        if: always()\n        run: pnpm test');
    expect(() => parseSteps(raw)).toThrow(/"if:" key ci-local\.mjs does not understand/);
  });

  it('rejects an unknown job key', () => {
    const raw = 'jobs:\n  build:\n    strategy: {}\n    steps:\n      - run: pnpm test\n';
    expect(() => parseSteps(raw)).toThrow(/job "build" has a "strategy:" key/);
  });

  it('rejects a multi-line run', () => {
    const raw = yamlWith('      - name: Two\n        run: |\n          pnpm a\n          pnpm b');
    expect(() => parseSteps(raw)).toThrow(/multi-line "run:"/);
  });

  it('rejects a GitHub Actions expression in a run', () => {
    const raw = yamlWith("      - name: Expr\n        run: echo ${{ github.sha }}");
    expect(() => parseSteps(raw)).toThrow(/Actions expression/);
  });

  it('rejects a file with no jobs map, no run steps, or invalid YAML', () => {
    expect(() => parseSteps('name: x\n')).toThrow(/no top-level "jobs" map/);
    expect(() => parseSteps(yamlWith('      - uses: actions/checkout@v4'))).toThrow(/no steps with a "run:"/);
    expect(() => parseSteps('jobs: [')).toThrow(/failed to parse/);
  });
});

describe('.github/ci-local.yml', () => {
  it('loads under the strict parser and includes the cargo-free checks', () => {
    const runs = parseSteps(readFileSync(WORKFLOW, 'utf8')).map((step) => step.run);
    expect(runs).toContain('pnpm typecheck');
    expect(runs).toContain('pnpm check:advisor-roster');
    expect(runs.some((run) => run.startsWith('cargo test'))).toBe(true);
  });

  it('runs cargo test with --no-fail-fast so one failing target does not hide the rest', () => {
    const cargoTest = parseSteps(readFileSync(WORKFLOW, 'utf8')).find(
      (step) => step.run.startsWith('cargo test') && !step.run.includes('--no-run'),
    );
    expect(cargoTest.run).toContain('--no-fail-fast');
  });
});

describe('printListIfRequested', () => {
  const steps = parseSteps(readFileSync(WORKFLOW, 'utf8'));

  it('prints every step as a numbered line and reports it handled', () => {
    const log = vi.fn();

    expect(printListIfRequested(['node', 'ci-local.mjs', '--list'], steps, log)).toBe(true);

    expect(log.mock.calls.map(([line]) => line)).toEqual(formatStepList(steps));
    expect(log.mock.calls[0][0]).toBe(' 1. Install dependencies :: pnpm install --frozen-lockfile');
  });

  it('does nothing without --list so the caller goes on to run the steps', () => {
    const log = vi.fn();

    expect(printListIfRequested(['node', 'ci-local.mjs'], steps, log)).toBe(false);

    expect(log).not.toHaveBeenCalled();
  });
});

describe('resolveCargoJobs', () => {
  it('defaults to 2 when nothing is set', () => {
    expect(resolveCargoJobs({})).toEqual({ jobs: 2, source: 'default', overridden: undefined });
  });

  it('prefers REFRACT_CI_JOBS over an already exported CARGO_BUILD_JOBS and reports the override', () => {
    expect(resolveCargoJobs({ REFRACT_CI_JOBS: '4', CARGO_BUILD_JOBS: '1' })).toEqual({
      jobs: 4,
      source: 'REFRACT_CI_JOBS',
      overridden: '1',
    });
  });

  it('ignores an inherited CARGO_BUILD_JOBS when REFRACT_CI_JOBS is unset and uses the default', () => {
    expect(resolveCargoJobs({ CARGO_BUILD_JOBS: '1' })).toEqual({ jobs: 2, source: 'default', overridden: '1' });
  });

  it('reports no override when the inherited value already equals the resolved jobs', () => {
    expect(resolveCargoJobs({ CARGO_BUILD_JOBS: ' 2 ' }).overridden).toBeUndefined();
    expect(resolveCargoJobs({ REFRACT_CI_JOBS: '3', CARGO_BUILD_JOBS: '3' }).overridden).toBeUndefined();
  });

  it('does not validate the inherited CARGO_BUILD_JOBS, since it is discarded', () => {
    expect(resolveCargoJobs({ CARGO_BUILD_JOBS: 'junk' })).toMatchObject({ jobs: 2, overridden: 'junk' });
  });

  it.each(['0', '-1', '2.5', 'abc', '', ' ', '1e3', '08', '99999999999999999999'])(
    'rejects %j with an error naming the variable',
    (value) => {
      expect(() => resolveCargoJobs({ REFRACT_CI_JOBS: value })).toThrow(/REFRACT_CI_JOBS must be a positive integer/);
    },
  );
});

describe('describeJobs', () => {
  it('names the source and says when an inherited CARGO_BUILD_JOBS was overridden', () => {
    expect(describeJobs({ jobs: 2, source: 'default', overridden: undefined })).toBe('CARGO_BUILD_JOBS=2 (default)');
    expect(describeJobs({ jobs: 4, source: 'REFRACT_CI_JOBS', overridden: '1' })).toBe(
      'CARGO_BUILD_JOBS=4 (REFRACT_CI_JOBS) (overrode inherited CARGO_BUILD_JOBS=1)',
    );
  });
});

describe('stepEnv', () => {
  it('sets CARGO_BUILD_JOBS and leaves RUST_TEST_THREADS and the input untouched', () => {
    const base = { PATH: 'x', RUST_TEST_THREADS: '1', CARGO_BUILD_JOBS: '9' };

    expect(stepEnv(base, 3)).toEqual({ PATH: 'x', RUST_TEST_THREADS: '1', CARGO_BUILD_JOBS: '3' });
    expect(base.CARGO_BUILD_JOBS).toBe('9');
  });
});

describe('resolveIncremental', () => {
  it.each([[{}, false], [{ REFRACT_CI_INCREMENTAL: '' }, false], [{ REFRACT_CI_INCREMENTAL: '0' }, false], [{ REFRACT_CI_INCREMENTAL: ' 1 ' }, true]])(
    'reads %j as %s',
    (env, expected) => {
      expect(resolveIncremental(env)).toBe(expected);
    },
  );

  it.each(['true', '2', 'yes'])('rejects %j', (value) => {
    expect(() => resolveIncremental({ REFRACT_CI_INCREMENTAL: value })).toThrow(/REFRACT_CI_INCREMENTAL must be 0 or 1/);
  });
});

describe('envForStep', () => {
  const base = { PATH: 'x' };
  const rust = { name: 'Rust tests', run: 'cargo test', tier: 'rust' };
  const core = { name: 'Typecheck', run: 'pnpm typecheck', tier: 'core' };

  it('sets CARGO_INCREMENTAL=1 for rust-tier steps only, without mutating the input', () => {
    expect(envForStep(base, rust, true)).toEqual({ PATH: 'x', CARGO_INCREMENTAL: '1' });
    expect(envForStep(base, core, true)).toBe(base);
    expect(base).toEqual({ PATH: 'x' });
  });

  it('leaves cargo alone when the knob is off, even keeping an exported CARGO_INCREMENTAL', () => {
    const exported = { PATH: 'x', CARGO_INCREMENTAL: '1' };
    expect(envForStep(exported, rust, false)).toBe(exported);
  });
});

describe('formatTargetSize', () => {
  const gib = (bytes) => `${bytes / 2 ** 30} GB`;

  it('reports a size under the cap as within it', () => {
    expect(formatTargetSize(4 * 2 ** 30, 10 * 2 ** 30, gib)).toBe('shared cargo target after the Rust tier: 4 GB (within the 10 GB warning limit)');
  });

  it('flags a size over the cap without printing the early-exit lower bound as the size', () => {
    expect(formatTargetSize(10 * 2 ** 30 + 1, 10 * 2 ** 30, gib)).toBe(
      'shared cargo target after the Rust tier: over 10 GB (OVER the 10 GB warning limit; run `pnpm cache:sweep`)',
    );
  });

  it('treats exactly the cap as within it', () => {
    expect(formatTargetSize(10 * 2 ** 30, 10 * 2 ** 30, gib)).toMatch(/within the 10 GB/);
  });
});

describe('formatDuration', () => {
  it('shows seconds under a minute and minutes plus zero-padded seconds above', () => {
    expect(formatDuration(12_340)).toBe('12.3s');
    expect(formatDuration(940_000)).toBe('15m40s');
    expect(formatDuration(125_000)).toBe('2m05s');
  });
});

describe('formatSummary', () => {
  it('labels tier-skipped and not-reached steps, dashes their time, and ends with the total', () => {
    const lines = formatSummary(
      [
        { name: 'Typecheck', status: 'ran', durationMs: 4_200 },
        { name: 'Rust tests', status: 'failed', durationMs: 940_000 },
        { name: 'Rust lint', status: 'skipped (rust tier)' },
        { name: 'Bundle', status: 'not run' },
      ],
      944_200,
    );

    expect(lines).toEqual([
      '  step        status                   time',
      '  Typecheck   ran                      4.2s',
      '  Rust tests  failed                 15m40s',
      '  Rust lint   skipped (rust tier)         -',
      '  Bundle      not run                     -',
      '  total                              15m44s',
    ]);
  });
});

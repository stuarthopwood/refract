import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseSteps } from './ci-local-steps.mjs';
import { decideRustTier, describeSkips, isSkipped, listChangedPaths, summaryRows, touchesRustTier } from './ci-local-tier.mjs';

describe('touchesRustTier', () => {
  it.each([
    'src-tauri/src/main.rs',
    'src-tauri/refract-voice/src/lib.rs',
    'src-tauri\\src\\main.rs',
    'Cargo.lock',
    'src-tauri/Cargo.toml',
    '.cargo/config.toml',
    'src/shared/ipc.ts',
    'src/shared/ipc-types.ts',
    '.github/ci-local.yml',
    'scripts/ci-local.mjs',
    'scripts/ci-local-tier.mjs',
    'scripts/fetch-voice-binaries.mjs',
    'scripts/cargo-cache-helpers.mjs',
    'rust-toolchain.toml',
    'rust-toolchain',
    'SRC-TAURI/src/Main.rs',
    'cargo.LOCK',
    '.GitHub/CI-Local.yml',
  ])('treats %s as a Rust input', (changed) => {
    expect(touchesRustTier(changed)).toBe(true);
  });

  it.each([
    'src/renderer/App.tsx',
    'docs/rust-build.md',
    'AGENTS.md',
    'scripts/check-ui-text.mjs',
    'package.json',
    '.github/workflows/pr-fast.yml',
    'src-tauri-docs/x',
    'docs/rust-toolchain.toml',
  ])('lets %s skip the Rust tier', (changed) => {
    expect(touchesRustTier(changed)).toBe(false);
  });
});

describe('listChangedPaths', () => {
  const listing = (...outputs) => {
    const run = vi.fn();
    outputs.forEach((stdout) => run.mockReturnValueOnce({ status: 0, stdout }));
    return run;
  };

  it('merges committed, uncommitted and untracked paths without duplicates', () => {
    const run = listing('a.ts\0b.ts\0', 'b.ts\0c.ts\0', 'd.ts\0');

    expect(listChangedPaths(run, '/repo')).toEqual({ paths: ['a.ts', 'b.ts', 'c.ts', 'd.ts'] });
    expect(run.mock.calls[0][1]).toContain('origin/main...HEAD');
  });

  it('reports the git failure so the caller can fail closed', () => {
    const run = vi.fn(() => ({ status: 128, stdout: '', stderr: 'fatal: bad revision' }));

    expect(listChangedPaths(run, '/repo').error).toMatch(/origin\/main\.\.\.HEAD failed: fatal: bad revision/);
  });

  it('reports a spawn error', () => {
    const run = vi.fn(() => ({ error: new Error('ENOENT'), status: null }));

    expect(listChangedPaths(run, '/repo').error).toMatch(/ENOENT/);
  });
});

describe('decideRustTier', () => {
  it('runs the Rust tier on --full whatever changed', () => {
    expect(decideRustTier({ full: true, changed: { paths: ['README.md'] } })).toEqual({ runRust: true, reason: '--full' });
  });

  it('fails closed when git could not list the changes', () => {
    const decision = decideRustTier({ full: false, changed: { error: 'git diff failed: x' } });

    expect(decision.runRust).toBe(true);
    expect(decision.reason).toMatch(/git diff failed: x/);
  });

  it('runs the Rust tier and names the path that triggered it', () => {
    const decision = decideRustTier({ full: false, changed: { paths: ['docs/a.md', 'src-tauri/src/lib.rs'] } });

    expect(decision).toEqual({ runRust: true, reason: 'src-tauri/src/lib.rs changed' });
  });

  it('skips the Rust tier for renderer and docs-only changes', () => {
    const decision = decideRustTier({ full: false, changed: { paths: ['src/renderer/App.tsx', 'docs/a.md'] } });

    expect(decision.runRust).toBe(false);
    expect(decision.reason).toMatch(/2 changed path/);
  });

  it('skips the Rust tier when nothing changed', () => {
    expect(decideRustTier({ full: false, changed: { paths: [] } }).runRust).toBe(false);
  });
});

describe('isSkipped and describeSkips', () => {
  const steps = [
    { name: 'Typecheck', run: 'pnpm typecheck', tier: 'core' },
    { name: 'Rust tests', run: 'cargo test', tier: 'rust' },
  ];
  const skip = { runRust: false, reason: 'docs only' };

  it('skips only rust-tier steps and only when the tier is off', () => {
    expect(steps.map((step) => isSkipped(step, skip))).toEqual([false, true]);
    expect(steps.map((step) => isSkipped(step, { runRust: true, reason: 'x' }))).toEqual([false, false]);
  });

  it('lists each skipped step with the reason', () => {
    expect(describeSkips(steps, skip)).toEqual(['  skipped: Rust tests (Rust tier: docs only)']);
    expect(describeSkips(steps, { runRust: true, reason: 'x' })).toEqual([]);
  });
});

describe('summaryRows', () => {
  const steps = [
    { name: 'Typecheck', run: 'a', tier: 'core' },
    { name: 'Rust tests', run: 'b', tier: 'rust' },
    { name: 'Bundle', run: 'c', tier: 'core' },
    { name: 'Check', run: 'd', tier: 'core' },
  ];

  it('labels a tier skip differently from a step never reached after a failure', () => {
    const results = [{ ok: true, durationMs: 10 }, undefined, { ok: false, durationMs: 20 }];

    expect(summaryRows(steps, results, { runRust: false, reason: 'docs' })).toEqual([
      { name: 'Typecheck', status: 'ran', durationMs: 10 },
      { name: 'Rust tests', status: 'skipped (rust tier)' },
      { name: 'Bundle', status: 'failed', durationMs: 20 },
      { name: 'Check', status: 'not run' },
    ]);
  });

  it('calls an unreached rust-tier step not run when the tier was on', () => {
    const rows = summaryRows(steps, [{ ok: false, durationMs: 1 }], { runRust: true, reason: '--full' });

    expect(rows.map((row) => row.status)).toEqual(['failed', 'not run', 'not run', 'not run']);
  });
});

describe('the full gate is what a release runs', () => {
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

  it('has scripts/release.mjs spawn `pnpm ci:local --full`', () => {
    expect(read('scripts/release.mjs')).toMatch(/spawnSync\(\s*'pnpm ci:local --full'/);
  });

  it('has the release workflow run `pnpm ci:local --full`', () => {
    expect(read('.github/workflows/release.yml')).toMatch(/^\s*run:\s*pnpm ci:local --full\s*$/m);
  });
});

describe('ci-local.yml tiers', () => {
  const steps = parseSteps(readFileSync(new URL('../.github/ci-local.yml', import.meta.url), 'utf8'));
  const rust = steps.filter((step) => step.tier === 'rust').map((step) => step.run);

  it('marks every cargo and voice:build step as the rust tier', () => {
    const needsCargo = steps.filter((step) => /\bcargo\b|voice:build|tauri build/.test(step.run)).map((step) => step.run);

    expect(rust).toEqual(needsCargo);
    expect(rust.length).toBeGreaterThan(0);
  });

  it('keeps the bundle checks outside the rust tier so renderer changes still run them', () => {
    const core = steps.filter((step) => step.tier === 'core').map((step) => step.run);

    expect(core).toEqual(expect.arrayContaining(['pnpm check:ui-text', 'pnpm check:startup-chunk']));
    const bundleAt = core.indexOf('pnpm exec vite build --config tauri.vite.config.ts');
    expect(bundleAt).toBeGreaterThan(-1);
    expect(bundleAt).toBeLessThan(core.indexOf('pnpm check:ui-text'));
  });

  describe('the renderer bundle is built once', () => {
    const bundle = steps.find((step) => step.name === 'Build renderer bundle');
    const tauri = steps.find((step) => /\btauri build\b/.test(step.run));
    const configArg = /--config\s+(\S+)/.exec(tauri.run)?.[1];

    it('runs the bundle before the Tauri build, which stays in the rust tier', () => {
      expect(steps.indexOf(bundle)).toBeLessThan(steps.indexOf(tauri));
      expect(tauri.tier).toBe('rust');
    });

    it('keeps the Tauri build from re-running the bundle through a beforeBuildCommand override', () => {
      expect(configArg).toBeDefined();
      const override = JSON.parse(readFileSync(new URL(`../${configArg}`, import.meta.url), 'utf8'));

      expect(override).toEqual({ build: { beforeBuildCommand: '' } });
    });

    it('builds the bundle with the command tauri.conf.json would otherwise run before a build', () => {
      const conf = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));

      expect(conf.build.beforeBuildCommand).toBe(bundle.run);
    });
  });
});

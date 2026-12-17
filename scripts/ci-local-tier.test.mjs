import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseSteps } from './ci-local-steps.mjs';
import {
  decideRustTier,
  describeSkips,
  findTauriPackage,
  isSkipped,
  listChangedPaths,
  rustScriptNames,
  summaryRows,
  touchesRustTier,
} from './ci-local-tier.mjs';

describe('touchesRustTier', () => {
  it.each([
    'src-tauri/src/main.rs',
    'src-tauri/refract-voice/src/lib.rs',
    'src-tauri\\src\\main.rs',
    'Cargo.lock',
    'src-tauri/Cargo.toml',
    'scripts/verify-tauri-scratch-helpers.mjs',
    '.cargo/config.toml',
    'src/shared/ipc.ts',
    'src/shared/ipc-types.ts',
    '.github/ci-local.yml',
    'scripts/ci-local.mjs',
    'scripts/ci-local-tier.mjs',
    'scripts/fetch-voice-binaries.mjs',
    'scripts/cargo-cache-helpers.mjs',
    'scripts/cargo-target-guard.mjs',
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

    expect(listChangedPaths(run, '/repo').paths).toEqual(['a.ts', 'b.ts', 'c.ts', 'd.ts']);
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

const PACKAGE_JSON_TAURI_BUMP = `diff --git a/package.json b/package.json
index 1111111..2222222 100644
--- a/package.json
+++ b/package.json
@@ -40,7 +40,7 @@
    "devDependencies": {
-    "@tauri-apps/cli": "2.9.1",
+    "@tauri-apps/cli": "2.9.4",
      "vitest": "^3.2.4"
`;
const PNPM_LOCK_TAURI_BUMP = `diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml
--- a/pnpm-lock.yaml
+++ b/pnpm-lock.yaml
@@ -2000,5 +2000,5 @@
-  '@tauri-apps/cli@2.9.1':
+  '@tauri-apps/cli@2.9.4':
      resolution: {integrity: sha512-abc}
`;
const PACKAGE_JSON_REACT_BUMP = `diff --git a/package.json b/package.json
--- a/package.json
+++ b/package.json
@@ -12,7 +12,7 @@
-    "react": "19.1.0",
+    "react": "19.1.1",
      "@tauri-apps/api": "unchanged context only"
`;
const PNPM_LOCK_REACT_BUMP = `diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml
--- a/pnpm-lock.yaml
+++ b/pnpm-lock.yaml
@@ -900,5 +900,5 @@
-  react@19.1.0:
+  react@19.1.1:
      resolution: {integrity: sha512-def}
    '@tauri-apps/cli@2.9.1':
`;

describe('findTauriPackage', () => {
  it('names the package on a changed line', () => {
    expect(findTauriPackage(PACKAGE_JSON_TAURI_BUMP)).toBe('@tauri-apps/cli');
    expect(findTauriPackage(PNPM_LOCK_TAURI_BUMP)).toBe('@tauri-apps/cli');
  });

  it('catches a removed or added Tauri plugin entry', () => {
    expect(findTauriPackage('@@ -1 +0,0 @@\n-    "@tauri-apps/plugin-shell": "2.3.0",\n')).toBe('@tauri-apps/plugin-shell');
    expect(findTauriPackage('@@ -0,0 +1 @@\r\n+  \'@tauri-apps/api@2.9.0\':\r\n')).toBe('@tauri-apps/api');
  });

  it('ignores unchanged context lines and unrelated bumps', () => {
    expect(findTauriPackage(PACKAGE_JSON_REACT_BUMP)).toBeUndefined();
    expect(findTauriPackage(PNPM_LOCK_REACT_BUMP)).toBeUndefined();
  });

  it('ignores the file headers', () => {
    expect(findTauriPackage('--- a/@tauri-apps/x\n+++ b/@tauri-apps/x\n')).toBeUndefined();
  });
});

describe('listChangedPaths for dependency manifests', () => {
  // Answers by git subcommand: the three listings, then one diff per manifest and range.
  const gitFor = ({ committed = '', uncommitted = '', untracked = '', diffs = {}, failDiff = false }) =>
    vi.fn((_cmd, args) => {
      if (args[0] === 'ls-files') {
        return { status: 0, stdout: untracked };
      }
      if (args.includes('--name-only')) {
        return { status: 0, stdout: args.includes('origin/main...HEAD') ? committed : uncommitted };
      }
      if (failDiff) {
        return { status: 128, stdout: '', stderr: 'fatal: bad object' };
      }
      return { status: 0, stdout: diffs[`${args[4]}:${args[6]}`] ?? '' };
    });

  it('diffs a changed manifest against origin/main and the working tree', () => {
    const run = gitFor({
      committed: 'package.json\0',
      uncommitted: 'pnpm-lock.yaml\0',
      diffs: { 'origin/main...HEAD:package.json': PACKAGE_JSON_TAURI_BUMP, 'HEAD:pnpm-lock.yaml': PNPM_LOCK_REACT_BUMP },
    });

    const changed = listChangedPaths(run, '/repo');

    expect(changed.manifestDiffs['package.json']).toBe(PACKAGE_JSON_TAURI_BUMP);
    expect(changed.manifestDiffs['pnpm-lock.yaml']).toBe(PNPM_LOCK_REACT_BUMP);
  });

  it('does not diff when no manifest changed', () => {
    const run = gitFor({ committed: 'src/renderer/App.tsx\0' });

    expect(listChangedPaths(run, '/repo').manifestDiffs).toEqual({});
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('only treats the root manifests as dependency inputs', () => {
    const run = gitFor({ committed: 'docs/package.json\0packages/x/pnpm-lock.yaml\0' });

    expect(listChangedPaths(run, '/repo').manifestDiffs).toEqual({});
  });

  it('reports an untracked manifest instead of diffing it', () => {
    const changed = listChangedPaths(gitFor({ untracked: 'package.json\0' }), '/repo');

    expect(changed.untrackedManifests).toEqual(['package.json']);
    expect(changed.manifestDiffs).toEqual({});
  });

  it('reports a failing manifest diff so the caller can fail closed', () => {
    const changed = listChangedPaths(gitFor({ committed: 'package.json\0', failDiff: true }), '/repo');

    expect(changed.error).toMatch(/origin\/main\.\.\.HEAD -- package\.json failed: fatal: bad object/);
  });

  it('diffs manifests with git config that could alter the output switched off', () => {
    const run = gitFor({ committed: 'package.json\0' });

    listChangedPaths(run, '/repo');

    const diffs = run.mock.calls.map(([, args]) => args).filter((args) => args[0] === 'diff' && args.includes('--'));
    expect(diffs).toEqual([
      ['diff', '--no-color', '--no-ext-diff', '--no-textconv', 'origin/main...HEAD', '--', 'package.json'],
      ['diff', '--no-color', '--no-ext-diff', '--no-textconv', 'HEAD', '--', 'package.json'],
    ]);
  });
});

describe('decideRustTier and dependency bumps', () => {
  const decide = (manifestDiffs, extra = {}) =>
    decideRustTier({ full: false, changed: { paths: Object.keys(manifestDiffs), manifestDiffs, untrackedManifests: [], ...extra } });

  it('runs the Rust tier for a package.json @tauri-apps/cli bump and says why', () => {
    expect(decide({ 'package.json': PACKAGE_JSON_TAURI_BUMP })).toEqual({
      runRust: true,
      reason: 'package.json touches @tauri-apps/cli',
    });
  });

  it('runs the Rust tier for a pnpm-lock.yaml @tauri-apps/* change', () => {
    expect(decide({ 'pnpm-lock.yaml': PNPM_LOCK_TAURI_BUMP })).toEqual({
      runRust: true,
      reason: 'pnpm-lock.yaml touches @tauri-apps/cli',
    });
  });

  it('keeps an unrelated dependency bump in both files on the fast tier', () => {
    const decision = decide({ 'package.json': PACKAGE_JSON_REACT_BUMP, 'pnpm-lock.yaml': PNPM_LOCK_REACT_BUMP });

    expect(decision.runRust).toBe(false);
    expect(decision.reason).toMatch(/2 changed path/);
  });

  it('finds the Tauri change in the second manifest when the first is unrelated', () => {
    const decision = decide({ 'package.json': PACKAGE_JSON_REACT_BUMP, 'pnpm-lock.yaml': PNPM_LOCK_TAURI_BUMP });

    expect(decision.reason).toBe('pnpm-lock.yaml touches @tauri-apps/cli');
  });

  it('fails closed on an untracked manifest, whose contents are not diffed', () => {
    const decision = decide({}, { paths: ['package.json'], untrackedManifests: ['package.json'] });

    expect(decision).toEqual({ runRust: true, reason: 'package.json is untracked' });
  });

  it('fails closed when the manifest diff could not be read', () => {
    const decision = decideRustTier({ full: false, changed: { error: 'git diff HEAD -- package.json failed: x' } });

    expect(decision.runRust).toBe(true);
    expect(decision.reason).toMatch(/package\.json failed: x/);
  });
});

describe('rust-tier pnpm scripts in package.json', () => {
  const steps = [
    { name: 'Voice', run: 'pnpm voice:build --debug', tier: 'rust' },
    { name: 'Tauri', run: 'pnpm exec tauri build', tier: 'rust' },
    { name: 'Types', run: 'pnpm typecheck', tier: 'core' },
  ];
  const edit = (line) => `@@ -1,3 +1,3 @@\n-${line}\n+${line.replace('x', 'y')}\n`;
  const decide = (diff) =>
    decideRustTier({ full: false, steps, changed: { paths: ['package.json'], manifestDiffs: { 'package.json': diff }, untrackedManifests: [] } });

  it('derives names from rust-tier pnpm commands only', () => {
    expect([...rustScriptNames(steps)]).toEqual(['voice:build']);
  });

  it('runs the Rust tier when the voice:build script line changes', () => {
    expect(decide(edit('    "voice:build": "node x.mjs",'))).toEqual({
      runRust: true,
      reason: 'package.json changes the voice:build script',
    });
  });

  it('keeps an unrelated script edit on the fast tier', () => {
    expect(decide(edit('    "lint": "eslint x",')).runRust).toBe(false);
  });

  it('ignores a script key that only appears as unchanged context', () => {
    expect(decide('@@ -1 +1 @@\n     "voice:build": "a",\n-    "lint": "x",\n+    "lint": "y",\n').runRust).toBe(false);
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

  it('derives voice:build as a script whose package.json edit must trigger the Rust tier', () => {
    expect([...rustScriptNames(steps)]).toContain('voice:build');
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

describe('ci-local.yml Rust step order', () => {
  const steps = parseSteps(readFileSync(new URL('../.github/ci-local.yml', import.meta.url), 'utf8'));
  const at = (name) => steps.findIndex((step) => step.name === name);
  const run = (name) => steps[at(name)]?.run ?? '';

  it('lints, then compiles the tests with --no-run, then runs them, then builds the Tauri app', () => {
    const order = ['Rust lint', 'Rust tests (compile)', 'Rust tests', steps.find((step) => /\btauri build\b/.test(step.run)).name].map(at);

    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(run('Rust lint')).toMatch(/\bcargo clippy\b/);
    expect(run('Rust tests (compile)')).toMatch(/\bcargo test\b.*--no-run/);
    expect(run('Rust tests')).toMatch(/\bcargo test\b/);
    expect(run('Rust tests')).not.toMatch(/--no-run/);
  });

  it('puts the compile step directly before the test step so the second reuses it', () => {
    expect(at('Rust tests')).toBe(at('Rust tests (compile)') + 1);
  });
});

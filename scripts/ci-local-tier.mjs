// Decides whether `pnpm ci:local` runs the steps marked `tier: rust` in `.github/ci-local.yml`. Pure apart from the
// injected `run`, so tests can drive it without git. Any doubt about what changed runs the Rust tier.

// `src-tauri/` holds the app crate and the voice crate (`src-tauri/refract-voice`); ipc* is the contract the Rust side implements.
// `scripts/ci-local` is deliberately broader than ci-local.mjs: an edit to any gate script forces the Rust tier.
// Entries are lowercase because paths are compared case-insensitively (Windows checkouts are).
const RUST_PREFIXES = ['src-tauri/', '.cargo/', 'src/shared/ipc', 'scripts/ci-local'];
const RUST_FILES = new Set([
  '.github/ci-local.yml',
  'scripts/fetch-voice-binaries.mjs',
  'scripts/cargo-cache-helpers.mjs',
  'scripts/cargo-target-guard.mjs',
  'scripts/verify-tauri-scratch-helpers.mjs',
  'rust-toolchain.toml',
  'rust-toolchain',
]);
const RUST_BASENAMES = new Set(['cargo.toml', 'cargo.lock']);

const normalizePath = (raw) => raw.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();

export function touchesRustTier(raw) {
  const p = normalizePath(raw);
  const base = p.slice(p.lastIndexOf('/') + 1);
  return RUST_BASENAMES.has(base) || RUST_FILES.has(p) || RUST_PREFIXES.some((prefix) => p.startsWith(prefix));
}

const GIT_LISTINGS = [
  ['diff', '--name-only', '--no-renames', '-z', 'origin/main...HEAD'],
  ['diff', '--name-only', '--no-renames', '-z', 'HEAD'],
  ['ls-files', '--others', '--exclude-standard', '-z'],
];

// Only a change that touches the Tauri JS packages can move the Rust build; any other dependency bump stays on the fast tier.
const MANIFESTS = new Set(['package.json', 'pnpm-lock.yaml']);
const isManifest = (raw) => MANIFESTS.has(normalizePath(raw));
const TAURI_PACKAGE = /@tauri-apps\/[\w.-]+/;

// First `@tauri-apps/*` package named on an added or removed line of a unified diff, skipping the ---/+++ headers.
export function findTauriPackage(diffText) {
  for (const line of diffText.split(/\r?\n/)) {
    if ((line[0] === '+' || line[0] === '-') && !line.startsWith('+++ ') && !line.startsWith('--- ')) {
      const match = TAURI_PACKAGE.exec(line);
      if (match) {
        return match[0];
      }
    }
  }
  return undefined;
}

// Script names a `tier: rust` step runs through pnpm; an edit to their package.json entry changes what that step does.
export function rustScriptNames(steps) {
  const names = new Set();
  for (const step of steps) {
    const name = step.tier === 'rust' ? /^pnpm\s+(?!exec\b)([\w:.-]+)/.exec(step.run)?.[1] : undefined;
    if (name) {
      names.add(name);
    }
  }
  return names;
}

// First of `names` declared as a key on an added or removed line.
export function findChangedScript(diffText, names) {
  for (const line of diffText.split(/\r?\n/)) {
    if ((line[0] === '+' || line[0] === '-') && !line.startsWith('+++ ') && !line.startsWith('--- ')) {
      const key = /^[+-]\s*"([^"]+)"\s*:/.exec(line)?.[1];
      if (key !== undefined && names.has(key)) {
        return key;
      }
    }
  }
  return undefined;
}

const failure = (args, result) => {
  const why = result.error?.message ?? (result.stderr?.trim() || `exit ${result.status}`);
  return { error: `git ${args.join(' ')} failed: ${why}` };
};

// The branch's commits plus staged, unstaged and untracked work. Returns `{ paths, manifestDiffs, untrackedManifests }` or
// `{ error }`; the last two are only filled for a root package.json or pnpm-lock.yaml that changed.
export function listChangedPaths(run, cwd) {
  const paths = new Set();
  const untracked = [];
  for (const args of GIT_LISTINGS) {
    const result = run('git', args, { cwd, encoding: 'utf8' });
    if (result.error || result.status !== 0) {
      return failure(args, result);
    }
    const listed = result.stdout.split('\0').filter(Boolean);
    listed.forEach((p) => paths.add(p));
    if (args[0] === 'ls-files') {
      untracked.push(...listed);
    }
  }
  const manifests = [...paths].filter(isManifest);
  const untrackedManifests = untracked.filter(isManifest);
  const manifestDiffs = {};
  for (const file of manifests.filter((m) => !untrackedManifests.includes(m))) {
    manifestDiffs[file] = '';
    for (const range of ['origin/main...HEAD', 'HEAD']) {
      const args = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', range, '--', file];
      const result = run('git', args, { cwd, encoding: 'utf8' });
      if (result.error || result.status !== 0) {
        return failure(args, result);
      }
      manifestDiffs[file] += result.stdout;
    }
  }
  return { paths: [...paths], manifestDiffs, untrackedManifests };
}

// `changed` is the result of listChangedPaths; `full` is the --full flag.
export function decideRustTier({ full, changed, steps = [] }) {
  if (full) {
    return { runRust: true, reason: '--full' };
  }
  if (changed.error) {
    return { runRust: true, reason: `${changed.error}; running every step` };
  }
  const trigger = changed.paths.find(touchesRustTier);
  if (trigger) {
    return { runRust: true, reason: `${trigger} changed` };
  }
  // An untracked manifest has no diff to inspect, so its contents are unknown: run everything.
  const untrackedManifest = changed.untrackedManifests?.[0];
  if (untrackedManifest) {
    return { runRust: true, reason: `${untrackedManifest} is untracked` };
  }
  for (const [file, diff] of Object.entries(changed.manifestDiffs ?? {})) {
    const tauriPackage = findTauriPackage(diff);
    if (tauriPackage) {
      return { runRust: true, reason: `${file} touches ${tauriPackage}` };
    }
    const script = file === 'package.json' ? findChangedScript(diff, rustScriptNames(steps)) : undefined;
    if (script) {
      return { runRust: true, reason: `${file} changes the ${script} script` };
    }
  }
  const reason =
    changed.paths.length === 0
      ? 'no changes against origin/main'
      : `${changed.paths.length} changed path(s), none touch Rust inputs`;
  return { runRust: false, reason };
}

export function isSkipped(step, decision) {
  return step.tier === 'rust' && !decision.runRust;
}

export function describeSkips(steps, decision) {
  return steps.filter((step) => isSkipped(step, decision)).map((step) => `  skipped: ${step.name} (Rust tier: ${decision.reason})`);
}

// `results[i]` is `{ ok, durationMs }` for steps that ran; a step without one was either tier-skipped or never reached
// because an earlier step failed.
export function summaryRows(steps, results, decision) {
  return steps.map((step, i) => {
    const result = results[i];
    if (result) {
      return { name: step.name, status: result.ok ? 'ran' : 'failed', durationMs: result.durationMs };
    }
    return { name: step.name, status: isSkipped(step, decision) ? 'skipped (rust tier)' : 'not run' };
  });
}

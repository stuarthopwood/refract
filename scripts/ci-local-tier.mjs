// Decides whether `pnpm ci:local` runs the steps marked `tier: rust` in `.github/ci-local.yml`. Pure apart from the
// injected `run`, so tests can drive it without git. Any doubt about what changed runs the Rust tier.

// `src-tauri/` holds the app crate and the voice crate (`src-tauri/refract-voice`); ipc* is the contract the Rust side implements.
const RUST_PREFIXES = ['src-tauri/', '.cargo/', 'src/shared/ipc', 'scripts/ci-local'];
const RUST_FILES = new Set(['.github/ci-local.yml', 'scripts/fetch-voice-binaries.mjs']);
const RUST_BASENAMES = new Set(['Cargo.toml', 'Cargo.lock']);

const normalizePath = (raw) => raw.replace(/\\/g, '/').replace(/^\.\//, '');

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

// The branch's commits plus staged, unstaged and untracked work. Returns `{ paths }` or `{ error }`.
export function listChangedPaths(run, cwd) {
  const paths = new Set();
  for (const args of GIT_LISTINGS) {
    const result = run('git', args, { cwd, encoding: 'utf8' });
    if (result.error || result.status !== 0) {
      const why = result.error?.message ?? (result.stderr?.trim() || `exit ${result.status}`);
      return { error: `git ${args.join(' ')} failed: ${why}` };
    }
    result.stdout.split('\0').filter(Boolean).forEach((p) => paths.add(p));
  }
  return { paths: [...paths] };
}

// `changed` is the result of listChangedPaths; `full` is the --full flag.
export function decideRustTier({ full, changed }) {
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

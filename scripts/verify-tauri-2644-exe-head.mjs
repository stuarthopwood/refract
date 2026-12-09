// Decides whether the exe the live check reuses is still valid for HEAD, from the files that changed since the commit it was built from.
import { spawnSync } from 'node:child_process';
import { exeStaleFiles, packageJsonChangedOutsideScripts } from './verify-tauri-2644-real-helpers.mjs';

function git(repoRoot, args) {
  const r = spawnSync('git', ['-C', repoRoot, '-c', 'core.quotepath=false', ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  // Why: a diff that could not run must never read as "nothing changed", so any failure throws.
  if (r.error || r.status !== 0) throw new Error(`git ${args.join(' ')} failed (${r.error?.message ?? `exit ${r.status}`}): ${r.stderr}`);
  return r.stdout;
}

/** Files that differ between the exe's build head and `head`, and which of them make the exe stale. */
export function exeHeadDiff(repoRoot, exeHead, head) {
  if (exeHead === head) return { changed: [], stale: [] };
  // Why: --no-renames lists both sides of a move (a `src/` file moved to docs would otherwise show only its docs name), and -z keeps non-ASCII names unquoted.
  const changed = git(repoRoot, ['diff', '--name-only', '--no-renames', '-z', exeHead, head]).split('\0').filter(Boolean);
  const packageJsonChanged = changed.includes('package.json') && packageJsonChangedOutsideScripts(git(repoRoot, ['show', `${exeHead}:package.json`]), git(repoRoot, ['show', `${head}:package.json`]));
  return { changed, stale: exeStaleFiles(changed, packageJsonChanged) };
}

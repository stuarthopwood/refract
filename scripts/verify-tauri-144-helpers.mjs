// Process and file-system helpers for scripts/verify-tauri-144.mjs, kept apart so that script stays under the file-size cap.

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Compiles a scripts/*.rs helper once into `out` (reused when it already exists). */
export function rust(src, out) {
  if (existsSync(out)) return out;
  const r = spawnSync('rustc', ['--edition', '2021', '-O', path.join(here, src), '-o', out], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`rustc ${src} failed: ${r.stderr}`);
  return out;
}

export function sh(cmd, ...args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
}

/** Creates the scratch dirs and the one-commit repo, copies the prebuilt exe in, and returns the copy's path. */
export function prepareScratch(dirs, repoDir, sourceExe) {
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  mkdirSync(repoDir, { recursive: true });
  if (!existsSync(path.join(repoDir, '.git'))) {
    sh('git', '-C', repoDir, 'init', '-q', '-b', 'main');
    sh('git', '-C', repoDir, '-c', 'user.name=v144', '-c', 'user.email=v144@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init');
  }
  const exe = path.join(dirs.exe, 'refract-debug.exe');
  copyFileSync(sourceExe, exe);
  return exe;
}

/** A process env with PATH set under the one `Path` key so Windows never sees two spellings. */
export function envWithPath(extra, pathValue) {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
  env.Path = pathValue;
  return env;
}

/** How long this machine's own pwsh (with the user's profile, as the terminal runs it) takes to start and exit: the floor under SC-001's 2 s. */
export function pwshStartupMs() {
  const t0 = Date.now();
  const r = spawnSync('pwsh', ['-NoLogo', '-Command', 'exit'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  return r.error ? null : Date.now() - t0;
}

/** Every file under `roots` (UTF-8 or UTF-16) that contains `marker`. */
export function scanForMarker(roots, marker) {
  const hits = [];
  const walk = (p) => {
    const st = statSync(p);
    if (st.isDirectory()) return readdirSync(p).forEach((n) => walk(path.join(p, n)));
    const bytes = readFileSync(p);
    if (bytes.includes(marker) || bytes.includes(Buffer.from(marker, 'utf16le'))) hits.push(p);
  };
  roots.filter(existsSync).forEach(walk);
  return hits;
}

// Stops a worktree compiling against another worktree's Refract crates in the shared CARGO_TARGET_DIR.
// Cargo gives a path package the same metadata hash in every worktree, so a crate built by one worktree counts as fresh
// for another whenever the second one's sources are older than the first one's output.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as nodeFs from 'node:fs';
import path from 'node:path';

const MANIFEST = 'src-tauri/Cargo.toml';
const MARKER_NAME = '.refract-build-owner.json';
const LOCK_NAME = '.refract-build-owner.lock';
const POLL_MS = 1000;
const WAIT_LIMIT_MS = 10 * 60 * 1000;
const STALE_LOCK_MS = 15 * 60 * 1000;

// Returns `{ worktree, tree }` for a valid marker, and null for anything else, so a corrupt file is never trusted.
export function parseMarker(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const { worktree, tree } = value;
  if (typeof worktree !== 'string' || worktree === '' || typeof tree !== 'string' || tree === '') {
    return null;
  }
  return { worktree, tree };
}

// Resolves and slash-normalizes the path with the target platform's rules, so `C:\Repo\Wt` and `c:/repo/wt` match.
function normalizeWorktree(topLevel, platform) {
  if (platform === 'win32') {
    return path.win32.resolve(topLevel).replace(/\\/g, '/').toLowerCase();
  }
  return path.posix.resolve(topLevel);
}

function gitOutput(git, args, repoRoot) {
  const command = `git ${args.join(' ')}`;
  let output;
  try {
    output = git(args);
  } catch (err) {
    throw new Error(`cargo-target: \`${command}\` failed in ${repoRoot}: ${err.message}`);
  }
  const trimmed = typeof output === 'string' ? output.trim() : '';
  if (trimmed === '') {
    throw new Error(`cargo-target: \`${command}\` printed nothing in ${repoRoot}.`);
  }
  return trimmed;
}

// Names this worktree and its committed `src-tauri` tree; throws when git cannot, because an unattributed build is the bug.
export function currentIdentity({ repoRoot, git, platform = process.platform }) {
  const topLevel = gitOutput(git, ['rev-parse', '--show-toplevel'], repoRoot);
  const tree = gitOutput(git, ['rev-parse', 'HEAD:src-tauri'], repoRoot);
  return { worktree: normalizeWorktree(topLevel, platform), tree };
}

// Names of the workspace's own crates, in `workspace_members` order; dependencies are never listed.
export function workspaceMembers(metadataJson) {
  const metadata = JSON.parse(metadataJson);
  const byId = new Map((metadata.packages ?? []).map((pkg) => [pkg.id, pkg.name]));
  return (metadata.workspace_members ?? []).filter((id) => byId.has(id)).map((id) => byId.get(id));
}

// Decides from the marker and identity alone; `members` is returned as the crate list only when a clean is needed.
export function planClean({ marker, current, members }) {
  if (marker === null) {
    return { clean: true, crates: members, reason: 'marker missing or unreadable' };
  }
  const worktreeChanged = marker.worktree !== current.worktree;
  const treeChanged = marker.tree !== current.tree;
  if (!worktreeChanged && !treeChanged) {
    return { clean: false, crates: [], reason: 'marker matches' };
  }
  const reason = worktreeChanged && treeChanged ? 'worktree and tree changed' : worktreeChanged ? 'worktree changed' : 'tree changed';
  return { clean: true, crates: members, reason };
}

function defaultRun(command, args, { cwd, env } = {}) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? result.error?.message ?? '' };
}

// Blocks the thread so every synchronous call site keeps its shape.
function defaultSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function lockAgeMs(fs, lockPath, now) {
  try {
    const held = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (Number.isFinite(held.acquiredAt) && now() - held.acquiredAt >= 0) {
      return { ageMs: now() - held.acquiredAt, holder: typeof held.worktree === 'string' ? held.worktree : null };
    }
  } catch (err) {
    if (err.code === 'ENOENT') {
      return null;
    }
  }
  try {
    return { ageMs: now() - fs.statSync(lockPath).mtimeMs, holder: null };
  } catch {
    return null;
  }
}

// Exclusive-create lock so two scripts never check, clean and rewrite the marker at once.
function acquireLock({ fs, lockPath, targetDir, worktree, now, sleep, log }) {
  const startedAt = now();
  const token = randomUUID();
  let madeDir = false;
  for (;;) {
    try {
      fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, worktree, acquiredAt: now(), token }), { flag: 'wx' });
      return token;
    } catch (err) {
      if (err.code === 'ENOENT' && !madeDir) {
        madeDir = true;
        fs.mkdirSync(targetDir, { recursive: true });
        continue;
      }
      if (err.code !== 'EEXIST') {
        throw err;
      }
    }
    const held = lockAgeMs(fs, lockPath, now);
    if (held === null) {
      continue;
    }
    if (held.ageMs > STALE_LOCK_MS) {
      const who = held.holder ? ` held by ${held.holder}` : '';
      log(`cargo-target: replacing abandoned lock ${lockPath}${who} (${Math.round(held.ageMs / 60000)} min old)`);
      try {
        fs.unlinkSync(lockPath);
      } catch (err) {
        if (err.code !== 'ENOENT') {
          throw err;
        }
      }
      continue;
    }
    if (now() - startedAt >= WAIT_LIMIT_MS) {
      throw new Error(`cargo-target: gave up waiting ${Math.round(WAIT_LIMIT_MS / 60000)} min for lock ${lockPath} (held ${Math.round(held.ageMs / 1000)} s). Delete it if no other build is running.`);
    }
    sleep(POLL_MS);
  }
}

// Unlinks only our own lock, so a build whose stale lock was replaced never deletes the replacement.
function releaseLock(fs, lockPath, token, log) {
  try {
    const held = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (held.token === token) {
      fs.unlinkSync(lockPath);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      log(`cargo-target: could not release lock ${lockPath}: ${err.message}`);
    }
  }
}

// Distinguishes a missing marker from a corrupt one only for the log wording; both clean.
function readMarker(fs, markerPath) {
  try {
    const marker = parseMarker(fs.readFileSync(markerPath, 'utf8'));
    return { marker, state: marker === null ? 'unreadable' : 'present' };
  } catch (err) {
    return { marker: null, state: err.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
}

function describeClean({ marker, state, current, crates }) {
  const here = `this build ${current.worktree} @ ${current.tree}`;
  const last = marker === null ? `build marker ${state}` : `last build ${marker.worktree} @ ${marker.tree}`;
  return `cargo-target: cleaning ${crates.join(', ')} (${last}; ${here})`;
}

// Dev and release both live in the shared target (`pnpm voice:build` builds release), so each crate is cleaned in both profiles.
const CLEAN_PROFILES = [[], ['--release']];

function cleanCrates({ crates, run, repoRoot, targetDir }) {
  const env = { ...process.env, CARGO_TARGET_DIR: targetDir };
  for (const crate of crates) {
    for (const profileArgs of CLEAN_PROFILES) {
      const args = ['clean', '-p', crate, ...profileArgs, '--manifest-path', MANIFEST];
      const result = run('cargo', args, { cwd: repoRoot, env });
      if (result.status !== 0) {
        throw new Error(`cargo-target: \`cargo ${args.slice(0, -2).join(' ')}\` failed (exit ${result.status}): ${result.stderr ?? ''}`);
      }
    }
  }
}

function listMembers({ run, repoRoot, targetDir }) {
  const env = { ...process.env, CARGO_TARGET_DIR: targetDir };
  const result = run('cargo', ['metadata', '--no-deps', '--format-version', '1', '--manifest-path', MANIFEST], { cwd: repoRoot, env });
  if (result.status !== 0) {
    throw new Error(`cargo-target: \`cargo metadata\` failed (exit ${result.status}): ${result.stderr ?? ''}`);
  }
  const members = workspaceMembers(result.stdout);
  if (members.length === 0) {
    throw new Error(`cargo-target: \`cargo metadata\` listed no workspace members for ${MANIFEST}.`);
  }
  return members;
}

// Temp file then rename, so a crash never leaves a half-written marker that parses as another worktree's.
function writeMarker(fs, markerPath, current, log) {
  const temp = `${markerPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(current)}\n`);
    fs.renameSync(temp, markerPath);
  } catch (err) {
    try {
      fs.unlinkSync(temp);
    } catch (unlinkErr) {
      if (unlinkErr.code !== 'ENOENT') {
        log(`cargo-target: could not remove ${temp}: ${unlinkErr.message}`);
      }
    }
    throw err;
  }
}

// Cleans Refract's own crates in the shared target when another worktree or tree built them last; silent when nothing changed.
export function ensureFreshRefractCrates({
  repoRoot,
  targetDir,
  run = defaultRun,
  log = console.log,
  now = Date.now,
  fs = nodeFs,
  sleep = defaultSleep,
  platform = process.platform,
}) {
  const git = (args) => {
    const result = run('git', args, { cwd: repoRoot });
    if (result.status !== 0) {
      throw new Error(`exit ${result.status}: ${result.stderr ?? ''}`.trim());
    }
    return result.stdout;
  };
  const current = currentIdentity({ repoRoot, git, platform });
  const markerPath = path.join(targetDir, MARKER_NAME);
  const lockPath = path.join(targetDir, LOCK_NAME);
  const token = acquireLock({ fs, lockPath, targetDir, worktree: current.worktree, now, sleep, log });
  try {
    const { marker, state } = readMarker(fs, markerPath);
    if (!planClean({ marker, current, members: [] }).clean) {
      return { cleaned: false, crates: [] };
    }
    const crates = listMembers({ run, repoRoot, targetDir });
    log(describeClean({ marker, state, current, crates }));
    cleanCrates({ crates, run, repoRoot, targetDir });
    writeMarker(fs, markerPath, current, log);
    return { cleaned: true, crates };
  } finally {
    releaseLock(fs, lockPath, token, log);
  }
}

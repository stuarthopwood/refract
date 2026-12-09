// Pure helpers for verify-tauri-2644-real.mjs: log parsing and assertions over the wire log, the mock model's request log
// and the app log, plus its scratch-isolation guards, split out so they are unit-tested without an app.
import path from 'node:path';

/** The reaper's first tick is 60 s after launch and it then ticks every 60 s, so a 5 minute limit must stop a quiet Session within this. */
export const IDLE_DEADLINE_MS = 6.5 * 60_000;

export const pad2 = (n) => String(n).padStart(2, '0');
export const isoZ = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
export const wholeSecond = (ms) => Math.ceil(ms / 1000) * 1000;

export function parseJsonl(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // A line still being written is read again on the next poll.
    }
  }
  return out;
}

/** The `prompt` commands Refract sent to omp, optionally only after `since` and for one item. */
export function promptFrames(wireLines, { since = 0, itemId = null, trigger = null } = {}) {
  return wireLines.filter((l) => {
    if (l.dir !== 'refract->omp' || l.frame?.type !== 'prompt' || l.at < since) return false;
    const message = typeof l.frame.message === 'string' ? l.frame.message : '';
    if (itemId !== null && !message.includes(`item="${itemId}"`)) return false;
    return trigger === null || message.includes(`trigger="${trigger}"`);
  });
}

/** Mock-model requests whose user-side text carries the checklist envelope for `itemId` with `trigger`. */
export function modelRequestsFor(requests, itemId, trigger, since = 0) {
  return requests.filter((r) => r.at >= since && (r.users ?? []).some((t) => t.includes(`item="${itemId}"`) && t.includes(`trigger="${trigger}"`)));
}

/** Reaper diagnostic lines for one Session, parsed into fields; the line format is the `log::debug!` in `idle_reaper.rs`. */
export function reaperLines(logText, sessionId) {
  const out = [];
  for (const line of logText.split('\n')) {
    if (!line.includes('idle_reaper: session=') || !line.includes(`session=${sessionId} `)) continue;
    const field = (name) => new RegExp(`${name}=(\\S+)`).exec(line)?.[1] ?? null;
    out.push({ raw: line.trim(), quiet: field('quiet') === 'true', watched: field('watched') === 'true', decision: field('decision') });
  }
  return out;
}

/** Ids in `list` that this run did not create; the run FAILs when any exist. */
export function foreignSessions(list, ownedIds) {
  return list.filter((s) => !ownedIds.includes(s.id)).map((s) => s.id);
}

/** Problems that show the app was not started on an empty scratch data dir; none means it was. */
export function freshDataProblems({ repositories, sessions }) {
  const problems = [];
  if (!Array.isArray(repositories)) problems.push('repositories.list failed');
  else if (repositories.length) problems.push(`${repositories.length} Repositories already registered`);
  if (!Array.isArray(sessions)) problems.push('sessions.list failed');
  else if (sessions.length) problems.push(`${sessions.length} Sessions already exist`);
  return problems;
}

/** `Error` text for the failure output: the reaper lines when there are some, otherwise the fact that there are none. */
export function reaperReport(lines) {
  return lines.length ? lines.map((l) => l.raw).slice(-8) : ['no idle_reaper lines for this Session in the app log (debug logging off, or the reaper never listed it)'];
}

/** The prefix every directory this live check writes to or launches from must sit under; Stuart's own Refract never does. */
export const SCRATCH_PREFIX = 'C:/Users/shopwood/AppData/Local/Temp/scratch/2644-';

// Why: these are Windows paths whatever host runs the unit test, so the win32 flavour is used throughout.
const normalize = (p) => path.win32.resolve(p).replace(/\\/g, '/').toLowerCase();

/** True when `p` is an absolute path under SCRATCH_PREFIX, after `..` segments, slash style and case are normalised. */
export function isUnderScratch(p) {
  return typeof p === 'string' && path.win32.isAbsolute(p) && normalize(p).startsWith(SCRATCH_PREFIX.toLowerCase());
}

/** Throws, naming each entry of `{label: path}` that is relative or outside SCRATCH_PREFIX; call it before any write or launch. */
export function assertUnderScratch(paths) {
  const bad = Object.entries(paths).filter(([, p]) => !isUnderScratch(p));
  if (bad.length) throw new Error(`not under ${SCRATCH_PREFIX}: ${bad.map(([label, p]) => `${label}=${p}`).join(', ')}`);
}

/** True when `child` is `parent` itself or sits below it. */
export function isInside(parent, child) {
  const [p, c] = [normalize(parent), normalize(child)];
  return c === p || c.startsWith(`${p}/`);
}

/** Rows of `ConvertTo-Json` output for `Select ProcessId,ExecutablePath`: PowerShell emits nothing, one object, or an array. */
export function parseProcessList(stdout) {
  if (!stdout.trim()) return [];
  const parsed = JSON.parse(stdout);
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** Pids of running refract-tauri.exe copies that live under the scratch prefix, i.e. leftovers of an earlier run of this check. Every other instance is ignored. */
export function leftoverScratchPids(processes) {
  return processes.filter((proc) => isUnderScratch(proc?.ExecutablePath)).map((proc) => proc.ProcessId);
}

// Only these parent variables reach the real omp; credential-shaped names (tokens, secrets, SSH agent, cloud logins) are dropped by omission.
const WRAPPER_ENV_ALLOW = new Set(
  ['PATH', 'PATHEXT', 'SystemRoot', 'windir', 'ComSpec', 'TEMP', 'TMP', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ALLUSERSPROFILE', 'COMPUTERNAME', 'USERNAME', 'USERDOMAIN'].map((n) => n.toLowerCase())
);

/** The environment for the real omp: allowlisted parent variables, then every per-user location pointed at the scratch `home`. */
export function buildWrapperEnv(parentEnv, home, profile) {
  const env = {};
  for (const [k, v] of Object.entries(parentEnv)) if (WRAPPER_ENV_ALLOW.has(k.toLowerCase())) env[k] = v;
  const winHome = home.replace(/\//g, '\\');
  const drive = /^[A-Za-z]:/.exec(winHome)?.[0] ?? '';
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    HOMEDRIVE: drive,
    HOMEPATH: winHome.slice(drive.length),
    APPDATA: `${winHome}\\AppData\\Roaming`,
    LOCALAPPDATA: `${winHome}\\AppData\\Local`,
    COPILOT_HOME: `${winHome}\\copilot`,
    OMP_PROFILE: profile
  };
}

/** True when two `package.json` texts differ anywhere other than `scripts`, since a script edit cannot change what the built exe does. */
export function packageJsonChangedOutsideScripts(oldText, newText) {
  const strip = (text) => {
    const { scripts: _scripts, ...rest } = JSON.parse(text);
    return JSON.stringify(rest);
  };
  return strip(oldText) !== strip(newText);
}

/**
 * Files from `git diff --name-only <exeHead> HEAD` that make the exe stale: anything under `src/` or `src-tauri/` and any root file
 * except Markdown. `package.json` is only a blocker when `packageJsonOutsideScripts` says more than its scripts changed.
 * Docs, specs and `scripts/` may differ, so a harness-only fix can reuse the same exe.
 */
export function exeStaleFiles(changedFiles, packageJsonOutsideScripts = false) {
  return changedFiles
    .map((f) => f.trim().replace(/\\/g, '/'))
    .filter(Boolean)
    .filter((f) => {
      if (f.startsWith('src/') || f.startsWith('src-tauri/')) return true;
      if (f.includes('/')) return false;
      if (f === 'package.json') return packageJsonOutsideScripts;
      return !/\.md$/i.test(f);
    });
}

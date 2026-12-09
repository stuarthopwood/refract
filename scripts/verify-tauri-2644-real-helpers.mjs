// Pure helpers for verify-tauri-2644-real.mjs: log parsing and assertions over the wire log, the mock model's request log
// and the app log, split out so they are unit-tested without an app.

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

/** Pids of `refract-tauri.exe` in `tasklist /FO CSV /NH` output; the "no tasks" notice has none. */
export function parseTasklistPids(stdout) {
  return stdout.split(/\r?\n/).flatMap((line) => {
    const m = /^"refract-tauri\.exe","(\d+)"/i.exec(line.trim());
    return m ? [Number(m[1])] : [];
  });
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

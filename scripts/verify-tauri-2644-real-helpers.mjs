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

/** Mock-model requests whose LAST user message carries the checklist envelope for `itemId` with `trigger`; an envelope that only sits in the history of an earlier turn does not count. */
export function modelRequestsFor(requests, itemId, trigger, since = 0) {
  return requests.filter((r) => {
    const lastUser = (r.users ?? []).at(-1) ?? '';
    return r.at >= since && lastUser.includes(`item="${itemId}"`) && lastUser.includes(`trigger="${trigger}"`);
  });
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

const SPAWN_ENV_KEYS = ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'OMP_PROFILE', 'COPILOT_HOME'];

/** Stuart's real omp directory; no omp this check starts may be handed a path into it. */
export const USER_OMP_DIR = 'C:/Users/shopwood/.omp';

const pointsIntoUserOmp = (value) => typeof value === 'string' && value.replace(/\\/g, '/').toLowerCase().includes(USER_OMP_DIR.toLowerCase());

/** Which env names and how many argv values point into USER_OMP_DIR (either slash, any case); values are never returned, so the log stays free of secrets. */
export function userOmpLeaks(args, env) {
  return {
    userOmpEnvKeys: Object.entries(env).filter(([, value]) => pointsIntoUserOmp(value)).map(([key]) => key),
    userOmpArgCount: args.filter(pointsIntoUserOmp).length
  };
}

/** The line the wrapper logs per omp spawn: the child's pid, the resolved omp exe, only the per-user locations it was given, and the real-omp-path scan of its argv and env; never the rest of its environment. */
export function spawnRecord(env, ompExe, pid, args = []) {
  return { pid: pid ?? null, ompExe, ...Object.fromEntries(SPAWN_ENV_KEYS.map((k) => [k, env[k] ?? null])), ...userOmpLeaks(args, env) };
}

/** Why each logged omp spawn did NOT run in the scratch home and profile; none means every one did, and there was at least one. */
export function isolationProblems(spawns, { home, profile }) {
  if (spawns.length === 0) return ['no omp spawn was logged, so nothing proves which home the real omp ran in'];
  const problems = [];
  for (const s of spawns) {
    for (const key of ['HOME', 'USERPROFILE']) {
      if (typeof s[key] !== 'string' || normalize(s[key]) !== normalize(home)) problems.push(`pid ${s.pid}: ${key}=${s[key]} is not the scratch home ${home}`);
    }
    for (const key of ['APPDATA', 'LOCALAPPDATA', 'COPILOT_HOME']) {
      if (typeof s[key] !== 'string' || !isInside(home, s[key])) problems.push(`pid ${s.pid}: ${key}=${s[key]} is outside the scratch home ${home}`);
    }
    if (s.OMP_PROFILE !== profile) problems.push(`pid ${s.pid}: OMP_PROFILE=${s.OMP_PROFILE} is not ${profile}`);
    if (!Array.isArray(s.userOmpEnvKeys) || typeof s.userOmpArgCount !== 'number') {
      problems.push(`pid ${s.pid}: no scan of argv and env for ${USER_OMP_DIR} was logged`);
      continue;
    }
    if (s.userOmpEnvKeys.length > 0) problems.push(`pid ${s.pid}: env ${s.userOmpEnvKeys.join(', ')} point into ${USER_OMP_DIR}`);
    if (s.userOmpArgCount > 0) problems.push(`pid ${s.pid}: ${s.userOmpArgCount} argv value(s) point into ${USER_OMP_DIR}`);
  }
  return problems;
}

/** A graceful quit stops every omp child (up to 15 s) and removes scratch dirs (up to 5 s) before the process ends, so it gets well over that. */
export const QUIT_DEADLINE_MS = 45_000;
/** An exit slower than this still passes but is recorded, because it points at a slow Session stop. */
export const QUIT_SLOW_MS = 30_000;
/** A clean Session shows no prompt; a prompt (unsaved documents) appears within about this long of the close request or not at all. */
export const QUIT_PROMPT_WINDOW_MS = 2_000;

/**
 * What a user would do about the quit question while the prompt window is open: press "Don't save" once when the
 * unsaved-changes dialog is up. `dialogButtons` is null when the page could not be read (the window already closed,
 * which is how a quit with nothing unsaved looks). The renderer answers the no-prompt case itself, so nothing is sent.
 */
export function quitConfirmAction({ dialogButtons, confirmed }) {
  if (dialogButtons === null) return { via: 'disconnected' };
  if (!confirmed && dialogButtons.includes("Don't save")) return { via: 'dialog-button', label: "Don't save" };
  return { via: 'wait' };
}

/** What the 1.5 s timeout in the prompt probe resolves to; distinct from null, which means the evaluate was rejected (page gone). */
export const PROBE_TIMED_OUT = Object.freeze({ timedOut: true });

/** Maps a prompt probe's result to `quitConfirmAction`'s `dialogButtons`: a timed-out probe reads as no prompt yet (wait), only a rejected one (null) as disconnected. */
export function dialogButtonsFromProbe(state) {
  if (state === null || state === undefined) return null;
  if (state.timedOut === true) return [];
  return Array.isArray(state.dialogButtons) ? state.dialogButtons : [];
}

/** Pids of the omp children logged in `omp-spawns.jsonl` that `isAlive` still reports running; the run only checks them, it never kills them. */
export function aliveSpawnPids(spawns, isAlive) {
  return [...new Set(spawns.map((s) => s?.pid).filter((pid) => Number.isInteger(pid)))].filter(isAlive);
}

/** Paths from `git status --porcelain` output that are not under `scripts/` or `docs/` and not Markdown; a dirty source tree would make the exe-head proof meaningless. */
export function dirtyOutsideDocs(porcelain) {
  const unquote = (p) => p.trim().replace(/^"(.*)"$/, '$1').replace(/\\/g, '/');
  const allowed = (p) => p.startsWith('scripts/') || p.startsWith('docs/') || /\.md$/i.test(p);
  return porcelain
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .flatMap((line) => line.slice(3).split(' -> ').map(unquote))
    .filter((p) => p && !allowed(p));
}

/** Whether a step that already fired before the latest relaunch is still at exactly one model request, i.e. it did not fire again. */
export function priorFireVerdict(requests, itemId) {
  const fired = modelRequestsFor(requests, itemId, 'scheduled').length;
  return { ok: fired === 1, firedTotal: fired };
}

/**
 * Judges a native close: `closeMainWindow` is the CloseMainWindow() output, `exitMs` how long the process took to end
 * (null when it was still running at the deadline), `confirmedVia` the controls pressed on a prompt.
 */
export function quitVerdict({ closeMainWindow, exitMs, confirmedVia }) {
  const problems = [];
  const observations = [];
  if (closeMainWindow !== 'True') problems.push(`CloseMainWindow() returned ${JSON.stringify(closeMainWindow)}, not True`);
  const quitGracefully = exitMs !== null && exitMs <= QUIT_DEADLINE_MS;
  if (!quitGracefully) problems.push(`the process was still running ${QUIT_DEADLINE_MS} ms after the close request`);
  else if (exitMs > QUIT_SLOW_MS) observations.push(`possible slow stop: the process took ${exitMs} ms to exit (over ${QUIT_SLOW_MS} ms)`);
  return { ok: problems.length === 0, quitGracefully, exitMs, path: confirmedVia.length > 0 ? 'prompt-confirmed' : 'auto-allowed', confirmedVia, problems, observations };
}

/**
 * Whether a step armed before the app was stopped fired exactly once, after the relaunch began and with the app
 * back before the step was due. Times are epoch ms; `requests` is the mock model's log.
 */
export function relaunchVerdict(requests, itemId, { stoppedAt, relaunchStartedAt, readyAt, dueAt }) {
  const hits = modelRequestsFor(requests, itemId, 'scheduled', stoppedAt);
  const problems = [];
  if (readyAt >= dueAt) problems.push('the app was back only after the step was due, so this is catch-up, not a fire after the relaunch');
  if (hits.length === 0) problems.push('the step never fired');
  if (hits.length > 1) problems.push(`the step fired ${hits.length} times`);
  if (hits.some((r) => r.at < relaunchStartedAt)) problems.push('a request reached the model before the relaunch began');
  return { ok: problems.length === 0, fired: hits.length, problems };
}

/** Why the scratch profile's agent db does not prove the real omp wrote it this run; `files` are `{path, mtimeMs}` of the db and its -wal that exist. */
export function agentDbProblems(files, sinceMs) {
  if (files.length === 0) return ['no agent db exists under the scratch profile'];
  const newest = Math.max(...files.map((f) => f.mtimeMs));
  return newest >= sinceMs ? [] : [`newest agent db file is from ${isoZ(newest)}, before the first launch at ${isoZ(sinceMs)}`];
}

/** The scheduled prompt must be a steer sent within `maxLateMs` after the moment (and not before it by more than `earlyMs`); `frame` is the wire line of the prompt or undefined. */
export function steerVerdict(frame, dueMs, { maxLateMs = 10_000, earlyMs = 1_000 } = {}) {
  if (!frame) return { ok: false, deliveredMinusDueMs: null, problems: ['no scheduled prompt was sent to the busy agent'] };
  const problems = [];
  const deliveredMinusDueMs = frame.at - dueMs;
  const behavior = frame.frame?.streamingBehavior ?? 'plain';
  if (behavior !== 'steer') problems.push(`the prompt was sent as ${behavior}, not steer`);
  if (deliveredMinusDueMs > maxLateMs) problems.push(`the prompt arrived ${deliveredMinusDueMs} ms after the moment, over the ${maxLateMs} ms bound`);
  if (deliveredMinusDueMs < -earlyMs) problems.push(`the prompt arrived ${-deliveredMinusDueMs} ms before the moment`);
  return { ok: problems.length === 0, deliveredMinusDueMs, streamingBehavior: behavior, problems };
}

/** True once a request that is not the parent's tool-call turn carries `marker` as its last user text: the held request of a subagent or job the parent turn is waiting on. */
export function childRequestHeld(requests, marker, since = 0) {
  return requests.some((r) => r.at >= since && r.lastRole === 'user' && (r.last ?? '').includes(marker) && !(r.last ?? '').includes('TOOL_JSON:'));
}

/** When the last turn ended: the newest `agent_end` frame from omp at or after `since`, or null. */
export function lastTurnEnd(wireLines, since = 0) {
  const ends = wireLines.filter((l) => l.dir === 'omp->refract' && l.frame?.type === 'agent_end' && l.at >= since).map((l) => l.at);
  return ends.length ? Math.max(...ends) : null;
}

/** A second idle stop must come from the idle timeout no earlier than the limit after the turn end (less clock skew) and by the reaper deadline; `stoppedAt` is null when it never stopped. */
export function idleReStopVerdict({ turnEndAt, stoppedAt, stopReason, limitMs = 5 * 60_000, skewMs = 5_000, deadlineMs = IDLE_DEADLINE_MS }) {
  const problems = [];
  if (turnEndAt === null) problems.push('the woken turn never reported agent_end');
  if (stoppedAt === null) problems.push('the Session did not idle-stop again');
  if (stoppedAt !== null && stopReason !== 'idle-timeout') problems.push(`stopReason was ${stopReason}, not idle-timeout`);
  const quietMs = turnEndAt !== null && stoppedAt !== null ? stoppedAt - turnEndAt : null;
  if (quietMs !== null && quietMs < limitMs - skewMs) problems.push(`stopped after only ${quietMs} ms of quiet, before the ${limitMs} ms limit`);
  if (quietMs !== null && quietMs > deadlineMs) problems.push(`stopped ${quietMs} ms after the turn end, over the ${deadlineMs} ms deadline`);
  return { ok: problems.length === 0, quietMs, problems };
}

/** Missed steps must send nothing by themselves: no model request at all in `[from, to]`. */
export function quietVerdict(requests, from, to) {
  const seen = requests.filter((r) => r.at >= from && r.at <= to);
  return { ok: seen.length === 0, requestsInWindow: seen.length, firstSeen: seen[0]?.last?.slice(0, 120) };
}

/** Run now on a missed step: exactly one model request whose last user text is that step's runNow envelope, and no scheduled one, since `since`. */
export function runNowVerdict(requests, itemId, since) {
  const runNow = modelRequestsFor(requests, itemId, 'runNow', since).length;
  const scheduled = modelRequestsFor(requests, itemId, 'scheduled', since).length;
  const problems = [];
  if (runNow !== 1) problems.push(`${runNow} runNow requests, expected 1`);
  if (scheduled !== 0) problems.push(`${scheduled} scheduled requests for the missed step`);
  return { ok: problems.length === 0, runNow, scheduled, problems };
}

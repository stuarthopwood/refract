#!/usr/bin/env node
// Live check of scheduled checklist-step auto-run against the REAL omp, a scratch HOME and an in-process mock model (fake-omp check: verify-tauri-2644.mjs).
// Proves: an unwatched quiet Session idle-stops at a 5 min limit; a due agent step wakes it and the Session idle-stops again after the woken turn; a step steers into a running turn, including one waiting on a held subagent; a step fires after a relaunch that follows a graceful native quit AND after one that follows a hard kill; a step missed while the app was closed shows Missed and Run now starts it once (~35 min, exit 0 only when all PASS).
// Env: REFRACT_2644_EXE (required: private exe copy in its own scratch/2644-* folder, outside the scratch root), REFRACT_2644_EXE_HEAD (the commit the exe was built from; HEAD may be later when nothing under src/, src-tauri/ or the root config changed), REFRACT_2644_OMP_EXE (default `where omp`).
// Isolation: every path is asserted under scratch/2644-* before any write; only a leftover scratch refract-tauri.exe aborts the run, Stuart's own instance is never touched.
// The scratch root must be empty at start; the controller deletes it after.

import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getFreePort, stopLauncher, sleep, assertExeMatchesProcess } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { launchBuiltExe, buildOmpShim, connectCdp, latestSessionIdAndName, waitForSessionStatus, pressRealEnter } from './verify-tauri-560-helpers.mjs';
import { addRepository, createSessionViaQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { startMockModel } from './verify-tauri-2644-mock-model.mjs';
import { IDLE_DEADLINE_MS, QUIT_DEADLINE_MS, QUIT_PROMPT_WINDOW_MS, PROBE_TIMED_OUT, dialogButtonsFromProbe, aliveSpawnPids, dirtyOutsideDocs, priorFireVerdict, isoZ, wholeSecond, parseJsonl, promptFrames, modelRequestsFor, reaperLines, reaperReport, foreignSessions, freshDataProblems, assertUnderScratch, isInside, parseProcessList, leftoverScratchPids, isolationProblems, agentDbProblems, quitConfirmAction, quitVerdict, relaunchVerdict } from './verify-tauri-2644-real-helpers.mjs';
import { subagentSteerScenario, idleReStopScenario, missedRunNowScenario } from './verify-tauri-2644-real-scenarios.mjs';
import { exeHeadDiff } from './verify-tauri-2644-exe-head.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = 'C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live';
const DATA = `${ROOT}/data`;
const EVIDENCE = `${ROOT}/evidence`;
const EXE = process.env.REFRACT_2644_EXE;
const PROFILE = 'refract-2644-verify';
const MODEL = 'probe-mock/probe-model';
const WIRE_LOG = `${EVIDENCE}/wire.jsonl`;
const MOCK_LOG = `${EVIDENCE}/mock-requests.jsonl`;
const SPAWN_LOG = `${EVIDENCE}/omp-spawns.jsonl`;
const J = JSON.stringify;
const SECTION = `document.querySelector('section[aria-label="Checklist"]')`;

const report = [];
const check = (ok, label, evidence) => {
  report.push({ step: label, ok: ok === true, evidence });
  console.log(`verify-2644-real: ${ok === true ? 'PASS' : 'FAIL'} ${label} ${evidence === undefined ? '' : J(evidence).slice(0, 700)}`);
  if (ok !== true) process.exitCode = 1;
};
const wire = () => (existsSync(WIRE_LOG) ? parseJsonl(readFileSync(WIRE_LOG, 'utf8')) : []);
const appLogText = () => ['app.log', 'app2.log', 'app3.log', 'app4.log'].map((n) => (existsSync(`${EVIDENCE}/${n}`) ? readFileSync(`${EVIDENCE}/${n}`, 'utf8') : '')).join('\n');

function resolveOmp() {
  if (process.env.REFRACT_2644_OMP_EXE) return process.env.REFRACT_2644_OMP_EXE;
  const found = spawnSync('where', ['omp'], { encoding: 'utf8', windowsHide: true }).stdout.split(/\r?\n/).find((l) => /\.exe$/i.test(l.trim()));
  if (!found) throw new Error('real omp not found: set REFRACT_2644_OMP_EXE');
  return found.trim();
}

async function waitUntil(predicate, label, timeoutMs, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await sleep(intervalMs);
  }
  return null;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
// Every process this run started; the usage db is deleted only after all of them are gone.
const startedPids = [];

async function main() {
  if (!EXE) throw new Error('REFRACT_2644_EXE is not set: point it at a private copy of the built exe outside the scratch root');
  if (existsSync(ROOT) && readdirSync(ROOT).length > 0) throw new Error(`${ROOT} is not empty: delete it first, it holds a previous run's data`);
  // Why: launchBuiltExe also writes its pid file and a webview2 folder next to the exe, so the exe's folder must be scratch too.
  assertUnderScratch({ ROOT, DATA, webview2: `${ROOT}/webview2`, import: `${ROOT}/import`, EXE, 'EXE folder': path.dirname(EXE) });
  if (isInside(ROOT, EXE)) throw new Error(`${EXE} is inside the scratch root ${ROOT}, which must start empty: copy the exe to its own scratch/2644-* folder`);
  // Why: Stuart's own Refract is always running, so only a leftover copy of THIS check (an exe under the scratch prefix) aborts; every other instance is left alone.
  const listing = spawnSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'refract-tauri.exe' } | Select-Object ProcessId,ExecutablePath | ConvertTo-Json -Compress"], { encoding: 'utf8', windowsHide: true });
  if (listing.status !== 0) throw new Error(`could not list refract-tauri.exe processes: ${listing.stderr}`);
  const leftovers = leftoverScratchPids(parseProcessList(listing.stdout ?? ''));
  if (leftovers.length > 0) throw new Error(`a scratch refract-tauri.exe from an earlier run is still running (pid ${leftovers.join(', ')}): stop it first; this script never touches any other instance`);
  for (const d of ['data', 'webview2', 'import', 'home', 'repo', 'shim', 'launcher', 'evidence']) mkdirSync(`${ROOT}/${d}`, { recursive: true });
  for (const f of [WIRE_LOG, MOCK_LOG, SPAWN_LOG]) writeFileSync(f, '');
  const ompExe = resolveOmp();
  if (!existsSync(EXE) || !existsSync(ompExe)) throw new Error(`exe ${EXE} or omp ${ompExe} missing`);
  const head = gitHead(REPO_ROOT);
  const exeHead = process.env.REFRACT_2644_EXE_HEAD;
  if (!exeHead) throw new Error('REFRACT_2644_EXE_HEAD is unset: set it to the commit the exe was built from');
  // Why: the app logs no git head, so the exe's own build head is declared by the person who built it; a later commit may differ only in files the exe was not built from.
  const headDiff = exeHeadDiff(REPO_ROOT, exeHead, head);
  if (headDiff.stale.length > 0) throw new Error(`exe built from ${exeHead}, repo HEAD is ${head}: rebuild, the exe's inputs changed: ${headDiff.stale.join(', ')}`);
  // Why: committed diffs are judged above, so an uncommitted src/ or src-tauri/ edit would slip past the exe-head proof.
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true });
  if (status.status !== 0) throw new Error(`git status failed: ${status.stderr}`);
  const dirty = dirtyOutsideDocs(status.stdout ?? '');
  if (dirty.length > 0) throw new Error(`the working tree has uncommitted changes outside scripts/, docs/ and *.md, so the exe-head proof means nothing: ${dirty.join(', ')}`);
  const exeSha = sha256OfFile(EXE);
  report.push({ step: 'provenance', ok: true, evidence: { head, exeHead, diffFromExeHead: headDiff.changed, exe: EXE, exeSha256: exeSha, exeMtime: statSync(EXE).mtime.toISOString(), omp: ompExe, ompSha256: sha256OfFile(ompExe) } });

  const agentDir = `${ROOT}/home/.omp/profiles/${PROFILE}/agent`;
  mkdirSync(agentDir, { recursive: true });
  const mockPort = await getFreePort();
  writeFileSync(`${agentDir}/models.yml`, ['providers:', '  probe-mock:', `    baseUrl: http://127.0.0.1:${mockPort}/v1`, '    auth: none', '    api: openai-completions', '    models:', '      - id: probe-model', '        name: Probe Model', '        api: openai-completions', '        contextWindow: 8000', '        maxTokens: 1000', ''].join('\n'));
  writeFileSync(`${agentDir}/config.yml`, `modelRoles:\n  default: ${MODEL}\n`);
  let mock;

  const repoDir = makeScratchRepo(`${ROOT}/repo`, 'verify-2644-real');
  const repoName = path.basename(repoDir);
  buildOmpShim(`${ROOT}/shim`);
  const launcherExe = buildLauncher(`${ROOT}/launcher`);
  const extraEnv = {
    WEBVIEW2_USER_DATA_FOLDER: `${ROOT}/webview2`,
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-2644-omp-wrapper.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath,
    REFRACT_2644_OMP_EXE: ompExe,
    REFRACT_2644_OMP_HOME: `${ROOT}/home`,
    REFRACT_2644_WIRE_LOG: WIRE_LOG,
    REFRACT_2644_SPAWN_LOG: SPAWN_LOG,
    REFRACT_2644_MODEL: MODEL,
    REFRACT_2644_PROFILE: PROFILE
  };

  let app;
  const launch = async (logName) => {
    const port = await getFreePort();
    // Why: the handle is assigned before any wait so `finally` kills the app when a later step throws.
    app = await launchBuiltExe(launcherExe, EXE, { port, dataDir: DATA, importSourceDir: `${ROOT}/import`, pathPrepend: `${ROOT}/shim`, logFile: `${EVIDENCE}/${logName}`, extraEnv });
    startedPids.push(app.targetPid, app.child.pid);
    app.cdp = await connectCdp(port, app.targetPid);
    assertExeMatchesProcess(app.targetPid, EXE, exeSha);
    await app.cdp.waitFor(`!!window.refract?.checklist`, { timeoutMs: 60_000, label: 'bridge mounted' });
  };

  const owned = [];
  const firstLaunchAt = Date.now();
  try {
    mock = await startMockModel({ port: mockPort, logFile: MOCK_LOG });
    await launch('app.log');
    let cdp = app.cdp;
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return !b || (b.getAttribute('aria-disabled') !== 'true' && !b.disabled); })()`, { timeoutMs: 90_000, label: 'Readiness green' });
    const fresh = await cdp.evaluate(`Promise.all([window.refract.repositories.list(), window.refract.sessions.list()]).then(([r, s]) => ({ repositories: r.ok ? r.value : null, sessions: s.ok ? s.value : null }))`);
    const staleData = freshDataProblems(fresh ?? {});
    check(staleData.length === 0, 'Isolation: the app started on an empty data dir (no Projects, no Sessions)', { dataDir: DATA, problems: staleData });
    if (staleData.length > 0) throw new Error(`isolation failed before adding anything: ${J(staleData)}`);
    await addRepository(cdp, repoDir);
    const repoId = await cdp.evaluate(`window.refract.repositories.list().then((r) => r.value.find((x) => x.path === ${J(repoDir)} || x.name === ${J(repoName)})?.id)`);
    const trusted = await cdp.evaluate(`window.refract.repositories.setTrusted(${J(repoId)}, true)`);
    if (!repoId || !trusted?.ok) throw new Error(`repository ${repoName} not added or not trusted: ${J(trusted)}`);
    await cdp.send('Page.reload', {});
    await sleep(1500);
    await cdp.waitFor(`document.body.innerText.includes(${J(repoName)}) && !document.body.innerText.includes('Not trusted')`, { timeoutMs: 30_000, label: 'Project trusted' });
    await cdp.waitFor(`!!window.refract?.checklist`, { timeoutMs: 30_000, label: 'bridge after reload' });
    // Why: the app logs no data-dir line, so the proof is the registry file under the scratch dir, written after this launch (not Stuart's).
    const repoIds = (await cdp.evaluate(`window.refract.repositories.list().then((r) => (r.ok ? r.value.map((x) => x.id) : null))`)) ?? [];
    const registryFile = `${DATA}/registry.json`;
    const writtenByThisLaunch = existsSync(registryFile) && statSync(registryFile).mtimeMs >= firstLaunchAt;
    const isolated = writtenByThisLaunch && repoIds.length === 1 && repoIds[0] === repoId;
    check(isolated, 'Isolation: the registry file under the scratch data dir was written by this launch and lists only the Project this run added', { registryFile, writtenByThisLaunch, entries: readdirSync(DATA), repoIds, repoId });
    if (!isolated) throw new Error('isolation failed: aborting before any Session is created');

    const setIdle = await cdp.evaluate(`window.refract.settings.setIdleStopMinutes(5)`);
    check(setIdle?.ok === true && setIdle.value?.idleStopMinutes === 5, 'Setup: Stop idle agents after = 5 minutes through settings.setIdleStopMinutes', setIdle);

    const listSessions = async () => (await cdp.evaluate(`window.refract.sessions.list().then((r) => r.ok ? r.value : [])`)) ?? [];
    const row = async (id) => (await listSessions()).find((s) => s.id === id) ?? null;
    const guardForeign = async (label) => {
      const strays = foreignSessions(await listSessions(), owned);
      if (strays.length) throw new Error(`${label}: Sessions this run did not create exist: ${J(strays)}`);
    };
    const sendPrompt = async (text) => {
      await cdp.waitFor(`(() => { const el = document.querySelector('[aria-label="Message"]'); return !!el && !el.disabled; })()`, { timeoutMs: 60_000, label: 'composer enabled' });
      await cdp.click(`document.querySelector('[aria-label="Message"]')`);
      await cdp.send('Input.insertText', { text });
      await sleep(300);
      await pressRealEnter(cdp);
    };
    const show = async (id) => {
      await cdp.click(`document.querySelector('[data-session-open=${J(id)}]')`);
      await sleep(800);
    };

    // Session A holds the checklist; Session B exists only to take A out of the pane.
    await guardForeign('before creating any Session');
    await createSessionViaQuickCreate(cdp, repoName);
    const A = (await latestSessionIdAndName(cdp, repoName, [])).id;
    owned.push(A);
    await waitForSessionStatus(cdp, A, 'idle');
    const create = { action: 'create', requestId: 'live-2644-real', title: 'Auto run 2644 real', items: [{ text: 'Seed step', owner: 'agent', agentCompletable: true }] };
    await sendPrompt(`CHECKLIST_JSON:${J(create)}`);
    const live = async () => (await cdp.evaluate(`window.refract.checklist.get(${J(A)})`))?.value;
    if (!(await waitUntil(async () => (await live())?.checklist?.items?.length > 0, 'checklist created', 90_000))) throw new Error(`the mock-driven refract_checklist create never produced a checklist; mock tools: ${J(mock.requests.at(-1)?.tools)}`);
    await waitForSessionStatus(cdp, A, 'idle');
    await createSessionViaQuickCreate(cdp, repoName);
    const B = (await latestSessionIdAndName(cdp, repoName, [A])).id;
    owned.push(B);
    await waitForSessionStatus(cdp, B, 'idle');
    await guardForeign('after creating A and B');

    let reqN = 0;
    const mutate = async (op) => {
      const { checklist } = await live();
      return cdp.evaluate(`window.refract.checklist.mutate(${J(A)}, ${J(checklist.id)}, ${checklist.rev}, ${J(`live-2644-real-${++reqN}`)}, ${J(op)})`);
    };
    /** Adds an agent-owned step due at `dueMs` and arms it At due time; returns its id. */
    const addArmed = async (text, dueMs) => {
      const added = await mutate({ op: 'add', after: null, item: { text, owner: 'agent', agentCompletable: true, timeBox: { kind: 'due', at: isoZ(dueMs) } } });
      const item = (await live())?.checklist?.items?.find((i) => i.text === text);
      if (!item) throw new Error(`step "${text}" not stored: ${J(added)}`);
      const armed = await mutate({ op: 'setAutoRun', id: item.id, autoRun: { when: 'due' } });
      if (armed?.ok === false || armed?.value?.error) throw new Error(`setAutoRun refused for ${item.id}: ${J(armed)}`);
      return item.id;
    };

    const ctx = { check, wait: waitUntil, mock, wire, A, B, evidence: EVIDENCE, row, show, sendPrompt, addArmed, getCdp: () => cdp, stopApp: (...a) => stopApp(...a), relaunch: (...a) => relaunch(...a), quit: () => gracefulQuit() };

    // ---- 1. Idle timeout: A is quiet and out of the pane; the 5 minute limit must stop it by the next 60 s tick after 5 minutes.
    await show(B);
    const quietFrom = Date.now();
    await cdp.screenshot(`${EVIDENCE}/01-B-shown-A-unwatched.png`);
    const focus = await cdp.evaluate(`({ hasFocus: document.hasFocus(), visibility: document.visibilityState, openSessions: [...document.querySelectorAll('[aria-current="true"][data-session-open], [data-session-open][aria-selected="true"]')].map((e) => e.getAttribute('data-session-open')) })`);
    const stopped = await waitUntil(async () => {
      const r = await row(A);
      return r?.status === 'stopped' ? r : null;
    }, 'A idle-stopped', IDLE_DEADLINE_MS, 5000);
    const lines = reaperLines(appLogText(), A);
    writeFileSync(`${EVIDENCE}/reaper-A.txt`, lines.map((l) => l.raw).join('\n'));
    const idleStopped = stopped !== null && (stopped.stopReason === 'idle-timeout' || (stopped.stopReason == null && lines.some((l) => l.decision === 'stop')));
    check(idleStopped, `1. The quiet unwatched Session A idle-stopped within ${IDLE_DEADLINE_MS / 60_000} min of leaving the pane`, { A, B, focus, stoppedAfterMs: stopped ? Date.now() - quietFrom : null, row: stopped ?? (await row(A)), reaper: stopped ? undefined : reaperReport(lines) });
    await guardForeign('after the idle stop');

    // ---- 2. Idle-stopped wake: an armed step due now wakes A with the scheduled trigger.
    const dueWake = wholeSecond(Date.now() + 90_000);
    const wakeId = await addArmed('Wake the stopped Session', dueWake);
    const armedAt = Date.now();
    const woke = await waitUntil(async () => modelRequestsFor(mock.requests, wakeId, 'scheduled', armedAt).length > 0, 'wake request', dueWake - Date.now() + 90_000);
    const afterWake = await row(A);
    check(idleStopped && !!woke && afterWake?.status !== 'stopped', '2. The due step started the idle-stopped Session by itself and the model got item + trigger="scheduled"', { wakeId, dueWake: isoZ(dueWake), row: afterWake, prompts: promptFrames(wire(), { itemId: wakeId, trigger: 'scheduled', since: armedAt }).map((l) => l.frame.streamingBehavior ?? 'plain'), request: modelRequestsFor(mock.requests, wakeId, 'scheduled', armedAt)[0]?.last });
    await waitForSessionStatus(cdp, A, 'idle').catch(() => {});
    await idleReStopScenario(ctx, { wakeSince: armedAt });

    // ---- 3. Busy steer: a held turn is running when the step comes due.
    await show(A);
    const busyAt = Date.now();
    await sendPrompt('HOLD count slowly until told to stop');
    const parked = await waitUntil(() => mock.heldCount() >= 1, 'held turn parked', 60_000);
    const dueBusy = wholeSecond(Date.now() + 25_000);
    const busyId = await addArmed('Count slowly (busy case)', dueBusy);
    const steerFrame = await waitUntil(() => promptFrames(wire(), { itemId: busyId, trigger: 'scheduled', since: busyAt })[0], 'steer prompt frame', dueBusy - Date.now() + 60_000);
    const stillHeld = mock.heldCount();
    await cdp.screenshot(`${EVIDENCE}/03-busy-steer.png`);
    mock.release();
    const delivered = await waitUntil(() => modelRequestsFor(mock.requests, busyId, 'scheduled', busyAt).length > 0, 'steer reached model', 60_000);
    check(!!parked && !!steerFrame && steerFrame.frame.streamingBehavior === 'steer' && stillHeld >= 1 && !!delivered, '3. The due step reached the running turn as a prompt with streamingBehavior "steer" while the model reply was held, and the model then received it', { busyId, streamingBehavior: steerFrame?.frame.streamingBehavior, heldCount: stillHeld, delivered: !!delivered, message: steerFrame?.frame.message?.slice(0, 160) });
    await waitForSessionStatus(cdp, A, 'idle').catch(() => {});
    await subagentSteerScenario(ctx);

    // ---- 4. Relaunch: a step armed before the app stops still fires after the relaunch on the same data dir; once after a graceful quit, once after a hard kill.
    /** Every omp child logged so far must be gone once the app is; polls up to 10 s for a slow exit, never kills one. */
    const ompChildrenAfterStop = async () => {
      const spawns = () => (existsSync(SPAWN_LOG) ? parseJsonl(readFileSync(SPAWN_LOG, 'utf8')) : []);
      const deadline = Date.now() + 10_000;
      while (aliveSpawnPids(spawns(), alive).length > 0 && Date.now() < deadline) await sleep(300);
      return { checked: aliveSpawnPids(spawns(), () => true), alive: aliveSpawnPids(spawns(), alive) };
    };

    /** Stops the app with `stop`, closes its launcher and proves no omp child outlives it; throws when one does. */
    const stopApp = async (stop, label) => {
      const stopped = await stop();
      cdp.close();
      await stopLauncher(app.child);
      await sleep(2500);
      const ompChildren = await ompChildrenAfterStop();
      if (ompChildren.alive.length > 0) {
        check(false, `${label}. No omp child of the stopped app is still running before the relaunch`, ompChildren);
        throw new Error(`omp children still alive after the stop: ${ompChildren.alive.join(', ')}`);
      }
      return { stopped, ompChildren };
    };

    /** Launches the app again on the same data dir into `logName`, waits for the Session rows and shows A; returns when the launch began. */
    const relaunch = async (logName) => {
      const relaunchStartedAt = Date.now();
      await launch(logName);
      cdp = app.cdp;
      await cdp.waitFor(`!!document.querySelector('[data-session-open]')`, { timeoutMs: 60_000, label: 'Session rows after relaunch' });
      await show(A);
      return relaunchStartedAt;
    };

    /** Arms an agent step due in 200 s, stops the app with `stop`, relaunches into `logName`, and judges that the step fired exactly once after the relaunch; returns the step's id. */
    const stopAndRelaunch = async (variant, logName, stop, priorItemId = null) => {
      const label = `4${variant === 'graceful' ? 'a' : 'b'}`;
      const dueAt = wholeSecond(Date.now() + 200_000);
      const itemId = await addArmed(`Fire after relaunch (${variant})`, dueAt);
      await sleep(1500);
      const stoppedAt = Date.now();
      const { stopped, ompChildren } = await stopApp(stop, label);
      const relaunchStartedAt = await relaunch(logName);
      const panel = await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 10_000, label: 'Checklist panel' }).then(() => true, () => false);
      const readyAt = Date.now();
      await waitUntil(async () => modelRequestsFor(mock.requests, itemId, 'scheduled', stoppedAt).length > 0, 'relaunch request', Math.max(0, dueAt - Date.now()) + 120_000);
      // Why: a duplicate fire would arrive after the first, so the count is taken only once a quiet period has passed.
      await sleep(10_000);
      const verdict = relaunchVerdict(mock.requests, itemId, { stoppedAt, relaunchStartedAt, readyAt, dueAt });
      // Why: the earlier step's one fire was already counted by its own check, so a second relaunch must leave its request count at exactly 1.
      const prior = priorItemId ? priorFireVerdict(mock.requests, priorItemId) : null;
      await cdp.screenshot(`${EVIDENCE}/04-after-${variant}-relaunch.png`).catch(() => {});
      check(stopped.ok && verdict.ok && (prior?.ok ?? true), `${label}. After a ${variant} stop the step armed before it fired exactly once after the relaunch${prior ? ' and the earlier step did not fire again' : ''} (the model got its item + trigger="scheduled")`, { itemId, dueAt: isoZ(dueAt), relaunchedMsBeforeDue: dueAt - readyAt, ...stopped, ...verdict, ompChildren, priorStep: prior ? { itemId: priorItemId, ...prior } : undefined, panelOpened: panel, row: await row(A), prompts: promptFrames(wire(), { itemId, since: stoppedAt }).length });
      return itemId;
    };

    /** A real native close, as the window's own close button sends it. With nothing unsaved the renderer allows it itself and the window (and the CDP socket) go away, which is the expected path. */
    const gracefulQuit = async () => {
      const sent = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${Number(app.targetPid)}).CloseMainWindow()`], { encoding: 'utf8', windowsHide: true }).stdout.trim();
      const closedAt = Date.now();
      const confirmedVia = [];
      let cdpDisconnected = false;
      // Why: a prompt, if the quit raises one, appears within moments; later the app is shutting down and the page is not worth probing.
      while (alive(app.targetPid) && Date.now() < closedAt + QUIT_PROMPT_WINDOW_MS) {
        const state = await Promise.race([
          cdp.evaluate(`({ dialogButtons: [...document.querySelectorAll('[role="alertdialog"] button')].map((b) => b.textContent.trim()) })`),
          sleep(1_500).then(() => PROBE_TIMED_OUT)
        ]).catch(() => null);
        const action = quitConfirmAction({ dialogButtons: dialogButtonsFromProbe(state), confirmed: confirmedVia.length > 0 });
        if (action.via === 'disconnected') {
          cdpDisconnected = true;
          break;
        }
        if (action.via === 'dialog-button') {
          confirmedVia.push(action.label);
          await cdp.click(`[...document.querySelectorAll('[role="alertdialog"] button')].find((b) => b.textContent.trim() === ${J(action.label)})`).catch(() => {});
        }
        await sleep(200);
      }
      const deadline = closedAt + QUIT_DEADLINE_MS;
      while (alive(app.targetPid) && Date.now() < deadline) await sleep(300);
      const exitMs = alive(app.targetPid) ? null : Date.now() - closedAt;
      const verdict = quitVerdict({ closeMainWindow: sent, exitMs, confirmedVia });
      console.log(`verify-2644-real: graceful quit via ${verdict.path}, exit after ${exitMs ?? `>${QUIT_DEADLINE_MS}`} ms${verdict.observations.map((o) => `; ${o}`).join('')}`);
      return { ok: verdict.ok, quitGracefully: verdict.quitGracefully, quitPath: verdict.path, exitMs, confirmedVia, closeMainWindow: sent, cdpDisconnectedAfterClose: cdpDisconnected, quitProblems: verdict.problems, quitObservations: verdict.observations };
    };

    /** The app's own process killed outright by its pid, so nothing it would do on quit runs. */
    const hardKill = async () => {
      const killed = spawnSync('taskkill', ['/PID', String(Number(app.targetPid)), '/F'], { encoding: 'utf8', windowsHide: true });
      const deadline = Date.now() + 10_000;
      while (alive(app.targetPid) && Date.now() < deadline) await sleep(200);
      return { ok: killed.status === 0 && !alive(app.targetPid), hardKilled: !alive(app.targetPid), taskkillExit: killed.status };
    };

    const gracefulItemId = await stopAndRelaunch('graceful', 'app2.log', gracefulQuit);
    await stopAndRelaunch('hard-kill', 'app3.log', hardKill, gracefulItemId);
    await missedRunNowScenario(ctx);
    await guardForeign('at the end');
  } catch (err) {
    check(false, 'run completed without an exception', String(err?.stack ?? err));
    try {
      if (app?.cdp) await app.cdp.screenshot(`${EVIDENCE}/zz-error.png`);
    } catch {
      // The page may already be gone.
    }
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    mock?.release();
    mock?.server.closeAllConnections();
    mock?.server.close();
    for (const sessionId of owned) writeFileSync(`${EVIDENCE}/reaper-${sessionId}.txt`, reaperLines(appLogText(), sessionId).map((l) => l.raw).join('\n'));
    try {
      const spawns = existsSync(SPAWN_LOG) ? parseJsonl(readFileSync(SPAWN_LOG, 'utf8')) : [];
      const homeProblems = isolationProblems(spawns, { home: `${ROOT}/home`, profile: PROFILE });
      // Why: only the real omp writes agent.db (its WAL may hold the newest writes), so a fresh one proves it ran against this scratch profile.
      const dbFiles = ['agent.db', 'agent.db-wal'].map((n) => `${ROOT}/home/.omp/profiles/${PROFILE}/agent/${n}`).filter((p) => existsSync(p)).map((p) => ({ path: p, mtimeMs: statSync(p).mtimeMs }));
      const dbProblems = agentDbProblems(dbFiles, firstLaunchAt);
      check(homeProblems.length === 0 && dbProblems.length === 0, `5. Isolation: all ${spawns.length} omp spawns ran in the scratch home and profile, and the scratch agent db was written this run`, { homeProblems, dbProblems, dbFiles });
    } catch (err) {
      check(false, '5. Isolation proof ran', String(err?.stack ?? err));
    }
    writeFileSync(`${EVIDENCE}/report.json`, J(report, null, 2));
    // Why: a still-running process holds usage.db open, so each deletion below waits for every process this run started.
    const exitDeadline = Date.now() + 30_000;
    while (startedPids.some(alive) && Date.now() < exitDeadline) await sleep(300);
    const stillRunning = startedPids.filter(alive);
    if (stillRunning.length > 0) console.log(`verify-2644-real: pids still running after 30 s, usage.db may stay locked: ${stillRunning.join(', ')}`);
    // Why: the usage db is the only file here a later real run could read as its own; each delete names its literal path.
    try {
      rmSync('C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live/data/usage.db', { force: true });
    } catch (err) {
      console.log(`verify-2644-real: could not delete usage.db: ${err.message}`);
    }
    try {
      rmSync('C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live/data/usage.db-wal', { force: true });
    } catch (err) {
      console.log(`verify-2644-real: could not delete usage.db-wal: ${err.message}`);
    }
    try {
      rmSync('C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live/data/usage.db-shm', { force: true });
    } catch (err) {
      console.log(`verify-2644-real: could not delete usage.db-shm: ${err.message}`);
    }
    const failed = report.filter((r) => !r.ok);
    console.log(`verify-2644-real: ${failed.length === 0 ? 'ALL PASS' : `${failed.length} FAILED`}; evidence in ${EVIDENCE}`);
  }
}

main().catch((err) => {
  console.error(`verify-2644-real: ${err?.stack ?? err}`);
  process.exitCode = 1;
});

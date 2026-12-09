#!/usr/bin/env node
// Live check for #2644 against the REAL omp (pointed at a scratch HOME and an in-process mock model; no real model is called).
// The fake-omp check is verify-tauri-2644.mjs. This one proves what a fake cannot: (1) an unwatched quiet Session idle-stops
// within 6.5 min at a 5 min limit, (2) a due agent-owned step wakes that stopped Session, (3) a due step arriving mid-turn is a
// `steer` prompt on the wire, (4) a step armed before a quit still fires after a relaunch. Takes about 20 minutes.
// Env: REFRACT_2644_EXE (private exe copy), REFRACT_2644_EXE_HEAD (git head it was built from; must equal HEAD), REFRACT_2644_OMP_EXE
// (default: `where omp`). Everything lives in the scratch folder below; the controller deletes it. Exit 0 only when all four PASS.

import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getFreePort, stopLauncher, sleep, assertExeMatchesProcess } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { launchBuiltExe, buildOmpShim, connectCdp, latestSessionIdAndName, waitForSessionStatus, pressRealEnter } from './verify-tauri-560-helpers.mjs';
import { addRepository, createSessionViaQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { startMockModel } from './verify-tauri-2644-mock-model.mjs';
import { IDLE_DEADLINE_MS, isoZ, wholeSecond, parseJsonl, promptFrames, modelRequestsFor, reaperLines, reaperReport, foreignSessions, dataDirMismatch } from './verify-tauri-2644-real-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = 'C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live';
const DATA = `${ROOT}/data`;
const EVIDENCE = `${ROOT}/evidence`;
const EXE = process.env.REFRACT_2644_EXE || `${ROOT}/refract-tauri.exe`;
const PROFILE = 'refract-2644-verify';
const MODEL = 'probe-mock/probe-model';
const WIRE_LOG = `${EVIDENCE}/wire.jsonl`;
const MOCK_LOG = `${EVIDENCE}/mock-requests.jsonl`;
const J = JSON.stringify;
const SECTION = `document.querySelector('section[aria-label="Checklist"]')`;

const report = [];
const check = (ok, label, evidence) => {
  report.push({ step: label, ok: ok === true, evidence });
  console.log(`verify-2644-real: ${ok === true ? 'PASS' : 'FAIL'} ${label} ${evidence === undefined ? '' : J(evidence).slice(0, 700)}`);
  if (ok !== true) process.exitCode = 1;
};
const wire = () => (existsSync(WIRE_LOG) ? parseJsonl(readFileSync(WIRE_LOG, 'utf8')) : []);
const appLogText = () => ['app.log', 'app2.log'].map((n) => (existsSync(`${EVIDENCE}/${n}`) ? readFileSync(`${EVIDENCE}/${n}`, 'utf8') : '')).join('\n');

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

async function main() {
  for (const d of ['data', 'webview2', 'import', 'home', 'repo', 'shim', 'launcher', 'evidence']) mkdirSync(`${ROOT}/${d}`, { recursive: true });
  for (const f of [WIRE_LOG, MOCK_LOG]) writeFileSync(f, '');
  const ompExe = resolveOmp();
  if (!existsSync(EXE) || !existsSync(ompExe)) throw new Error(`exe ${EXE} or omp ${ompExe} missing`);
  const head = gitHead(REPO_ROOT);
  // Why: the app logs no git head, so the exe's own build head is declared by the person who built it and compared here.
  if (process.env.REFRACT_2644_EXE_HEAD !== head) throw new Error(`exe built from ${process.env.REFRACT_2644_EXE_HEAD ?? '(REFRACT_2644_EXE_HEAD unset)'}, repo HEAD is ${head}: rebuild`);
  const exeSha = sha256OfFile(EXE);
  report.push({ step: 'provenance', ok: true, evidence: { head, exe: EXE, exeSha256: exeSha, exeMtime: statSync(EXE).mtime.toISOString(), omp: ompExe, ompSha256: sha256OfFile(ompExe) } });

  const agentDir = `${ROOT}/home/.omp/profiles/${PROFILE}/agent`;
  mkdirSync(agentDir, { recursive: true });
  const mockPort = await getFreePort();
  writeFileSync(`${agentDir}/models.yml`, ['providers:', '  probe-mock:', `    baseUrl: http://127.0.0.1:${mockPort}/v1`, '    auth: none', '    api: openai-completions', '    models:', '      - id: probe-model', '        name: Probe Model', '        api: openai-completions', '        contextWindow: 8000', '        maxTokens: 1000', ''].join('\n'));
  writeFileSync(`${agentDir}/config.yml`, `modelRoles:\n  default: ${MODEL}\n`);
  const mock = await startMockModel({ port: mockPort, logFile: MOCK_LOG });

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
    REFRACT_2644_MODEL: MODEL,
    REFRACT_2644_PROFILE: PROFILE
  };

  let app;
  const launch = async (logName) => {
    const port = await getFreePort();
    const started = await launchBuiltExe(launcherExe, EXE, { port, dataDir: DATA, importSourceDir: `${ROOT}/import`, pathPrepend: `${ROOT}/shim`, logFile: `${EVIDENCE}/${logName}`, extraEnv });
    const cdp = await connectCdp(port, started.targetPid);
    assertExeMatchesProcess(started.targetPid, EXE, exeSha);
    await cdp.waitFor(`!!window.refract?.checklist`, { timeoutMs: 60_000, label: 'bridge mounted' });
    return { ...started, cdp };
  };

  const owned = [];
  try {
    app = await launch('app.log');
    let cdp = app.cdp;
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return !b || (b.getAttribute('aria-disabled') !== 'true' && !b.disabled); })()`, { timeoutMs: 90_000, label: 'Readiness green' });
    await addRepository(cdp, repoDir);
    const repoId = await cdp.evaluate(`window.refract.repositories.list().then((r) => r.value.find((x) => x.path === ${J(repoDir)} || x.name === ${J(repoName)})?.id)`);
    const trusted = await cdp.evaluate(`window.refract.repositories.setTrusted(${J(repoId)}, true)`);
    if (!repoId || !trusted?.ok) throw new Error(`repository ${repoName} not added or not trusted: ${J(trusted)}`);
    await cdp.send('Page.reload', {});
    await sleep(1500);
    await cdp.waitFor(`document.body.innerText.includes(${J(repoName)}) && !document.body.innerText.includes('Not trusted')`, { timeoutMs: 30_000, label: 'Project trusted' });
    await cdp.waitFor(`!!window.refract?.checklist`, { timeoutMs: 30_000, label: 'bridge after reload' });
    // Why: the app logs no data dir, so the log scan only catches an explicit mismatch; a Project list holding exactly the one this run added proves the registry is the scratch one.
    const repoIds = (await cdp.evaluate(`window.refract.repositories.list().then((r) => (r.ok ? r.value.map((x) => x.id) : null))`)) ?? [];
    const stray = dataDirMismatch(appLogText(), DATA);
    const isolated = stray === null && readdirSync(DATA).length > 0 && repoIds.length === 1 && repoIds[0] === repoId;
    check(isolated, 'Isolation: the app wrote to the scratch data dir, logged no other data dir and lists only the Project this run added', { dataDir: DATA, entries: readdirSync(DATA), stray, repoIds, repoId });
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

    // ---- 3. Busy steer: a held turn is running when the step comes due.
    await show(A);
    const busyAt = Date.now();
    await sendPrompt('HOLD count slowly until told to stop');
    const parked = await waitUntil(() => mock.heldCount() >= 1, 'held turn parked', 60_000);
    const dueBusy = wholeSecond(Date.now() + 60_000);
    const busyId = await addArmed('Count slowly (busy case)', dueBusy);
    const steerFrame = await waitUntil(() => promptFrames(wire(), { itemId: busyId, trigger: 'scheduled', since: busyAt })[0], 'steer prompt frame', dueBusy - Date.now() + 60_000);
    const stillHeld = mock.heldCount();
    await cdp.screenshot(`${EVIDENCE}/03-busy-steer.png`);
    check(!!parked && !!steerFrame && steerFrame.frame.streamingBehavior === 'steer' && stillHeld >= 1, '3. The due step reached the running turn as a prompt with streamingBehavior "steer" while the model reply was still held', { busyId, streamingBehavior: steerFrame?.frame.streamingBehavior, heldCount: stillHeld, message: steerFrame?.frame.message?.slice(0, 160) });
    mock.release();
    const delivered = await waitUntil(() => modelRequestsFor(mock.requests, busyId, 'scheduled', busyAt).length > 0, 'steer reached model', 60_000);
    console.log(`verify-2644-real: observation: after release the model ${delivered ? 'received' : 'never received'} the steered step`);
    await waitForSessionStatus(cdp, A, 'idle').catch(() => {});

    // ---- 4. Relaunch: armed, quit gracefully, relaunch on the same data dir; the step still fires.
    const dueRelaunch = wholeSecond(Date.now() + 200_000);
    const relaunchId = await addArmed('Fire after relaunch', dueRelaunch);
    const quitAt = Date.now();
    await sleep(1500);
    cdp.evaluate('window.close()').catch(() => {});
    // Why: closing the window is the app's own quit path; the launcher's job-object kill is only the fallback.
    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const quitDeadline = Date.now() + 15_000;
    while (alive(app.targetPid) && Date.now() < quitDeadline) await sleep(300);
    const quitGracefully = !alive(app.targetPid);
    cdp.close();
    await stopLauncher(app.child);
    await sleep(2500);
    app = await launch('app2.log');
    cdp = app.cdp;
    await cdp.waitFor(`!!document.querySelector('[data-session-open]')`, { timeoutMs: 60_000, label: 'Session rows after relaunch' });
    await show(A);
    const panel = await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 10_000, label: 'Checklist panel' }).then(() => true, () => false);
    const relaunchedBefore = dueRelaunch - Date.now();
    const fired = await waitUntil(async () => modelRequestsFor(mock.requests, relaunchId, 'scheduled', quitAt).length > 0, 'relaunch request', Math.max(0, relaunchedBefore) + 120_000);
    await cdp.screenshot(`${EVIDENCE}/04-after-relaunch.png`).catch(() => {});
    check(relaunchedBefore > 0 && !!fired, '4. The step armed before the quit fired after the relaunch (the model got its item + trigger="scheduled")', { relaunchId, dueRelaunch: isoZ(dueRelaunch), relaunchedMsBeforeDue: relaunchedBefore, quitGracefully, panelOpened: panel, row: await row(A), prompts: promptFrames(wire(), { itemId: relaunchId, since: quitAt }).length });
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
    mock.server.close();
    for (const sessionId of owned) writeFileSync(`${EVIDENCE}/reaper-${sessionId}.txt`, reaperLines(appLogText(), sessionId).map((l) => l.raw).join('\n'));
    // Why: the usage db is the only file here a later real run could read as its own.
    for (const name of ['usage.db', 'usage.db-wal', 'usage.db-shm']) rmSync(`${DATA}/${name}`, { force: true });
    writeFileSync(`${EVIDENCE}/report.json`, J(report, null, 2));
    const failed = report.filter((r) => !r.ok);
    console.log(`verify-2644-real: ${failed.length === 0 ? 'ALL PASS' : `${failed.length} FAILED`}; evidence in ${EVIDENCE}`);
  }
}

main().catch((err) => {
  console.error(`verify-2644-real: ${err?.stack ?? err}`);
  process.exitCode = 1;
});

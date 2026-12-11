#!/usr/bin/env node
// Live CDP check for #2644 (time-boxed checklist steps run themselves; quickstart.md). A fake omp answers every command and
// logs each `prompt`; the developer side is the real bridge and real CDP input. Cases: idle send at the moment (once, not
// before), turned off or completed sends nothing, busy steer, Missed after a restart then Run now, and the control at 100%/200%.
// What needs a real omp and model is listed in specs/151-checklist-auto-run-2644/quickstart.md.
// Usage: REFRACT_2644_ROOT=<task folder> REFRACT_2644_EXE=<private exe copy> node scripts/verify-tauri-2644.mjs (exit 0 on PASS).
// Isolation: skill refract-tauri-live-check-isolation.

import { mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus, pressRealEnter } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2644_ROOT;
const EXE = process.env.REFRACT_2644_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2644_ROOT and REFRACT_2644_EXE');
const EVIDENCE = path.join(ROOT, 'evidence');
for (const d of ['data', 'import', 'shim', 'launcher', 'repo', 'fake', 'serve']) mkdirSync(path.join(ROOT, d), { recursive: true });
mkdirSync(EVIDENCE, { recursive: true });

const transcript = [];
const failures = [];
const log = (step, value) => transcript.push({ step, value });
const check = (ok, what, detail) => {
  log(`${ok ? 'PASS' : 'FAIL'}: ${what}`, detail);
  if (!ok) failures.push(`${what}: ${JSON.stringify(detail)}`);
};
const J = (v) => JSON.stringify(v);
const SECTION = `document.querySelector('section[aria-label="Checklist"]')`;
const LATE_MS = 120_000;
const ARRIVE_MS = 5_000;
const START_MS = 30_000;
const pad2 = (n) => String(n).padStart(2, '0');
const hhmm = (ms) => `${pad2(new Date(ms).getHours())}:${pad2(new Date(ms).getMinutes())}`;
const isoZ = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const wholeSecond = (ms) => Math.ceil(ms / 1000) * 1000;

/** The Session's checklist file: the `<sid>.json` under the data dir that holds an `active` checklist. */
function findChecklistFile(dir, sid, depth = 0) {
  if (depth > 5) return null;
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      const hit = findChecklistFile(full, sid, depth + 1);
      if (hit) return hit;
    } else if (entry === `${sid}.json`) {
      try {
        if (JSON.parse(readFileSync(full, 'utf8'))?.active?.items) return full;
      } catch {
        // Not a checklist file, or mid-write: the next poll reads it again.
      }
    }
  }
  return null;
}

async function main() {
  const dataDir = path.join(ROOT, 'data');
  const recordFile = path.join(ROOT, 'fake', 'host-tools.jsonl');
  const callsFile = path.join(ROOT, 'fake', 'host-calls.jsonl');
  const debugLog = path.join(ROOT, 'fake', 'invocations.log');
  writeFileSync(recordFile, '');
  writeFileSync(callsFile, '');
  writeFileSync(debugLog, '');
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2644');
  const repoName = path.basename(repoDir);
  const shimDir = path.join(ROOT, 'shim');
  buildOmpShim(shimDir);
  const launcherExe = buildLauncher(path.join(ROOT, 'launcher'));
  const env = {
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath,
    REFRACT_FAKE_OMP_SCENARIO: 'conversations-1861',
    REFRACT_FAKE_OMP_SERVE_ROOT: path.join(ROOT, 'serve'),
    REFRACT_FAKE_OMP_DEBUG_LOG: debugLog,
    REFRACT_FAKE_OMP_HOST_TOOL_RECORD: recordFile,
    REFRACT_FAKE_OMP_HOST_TOOL_CALLS: callsFile
  };
  const exeSha = sha256OfFile(EXE);
  log('provenance', { gitHead: gitHead(REPO_ROOT), exe: EXE, exeSha256: exeSha, dataDir });

  const records = () => readFileSync(recordFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let n = 0;
  const call = async (args, pid) => {
    const id = `hc-${++n}`;
    appendFileSync(callsFile, `${J({ type: 'host_tool_call', id, toolCallId: `t-${n}`, toolName: 'refract_checklist', arguments: args, __pid: pid })}\n`);
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const hit = records().find((r) => r.frame.type === 'host_tool_result' && r.frame.id === id);
      if (hit) {
        const out = { id, isError: hit.frame.isError === true, body: JSON.parse(hit.frame.result.content[0].text) };
        log(`tool ${args.action}`, { args, result: out });
        return out;
      }
      await sleep(150);
    }
    throw new Error(`no host_tool_result for ${id} within 20s`);
  };
  const lastPid = () => {
    const hits = records().filter((r) => r.frame.type === 'set_host_tools');
    return hits.length ? hits.at(-1).pid : null;
  };
  const waitPid = async (notPid = null) => {
    const deadline = Date.now() + 40_000;
    while (Date.now() < deadline) {
      const pid = lastPid();
      if (pid !== null && pid !== notPid) return pid;
      await sleep(200);
    }
    throw new Error('omp never registered host tools');
  };

  /** Every `prompt` command the fake omp has been sent, in order, parsed from its debug log. */
  const prompts = () => {
    if (!existsSync(debugLog)) return [];
    const out = [];
    for (const line of readFileSync(debugLog, 'utf8').split('\n')) {
      const m = /RECV (\{.*\}) \(waitingFor=/.exec(line);
      if (!m) continue;
      try {
        const cmd = JSON.parse(m[1]);
        if (cmd.type === 'prompt') out.push(cmd);
      } catch {
        // A partial line is picked up on the next poll.
      }
    }
    return out;
  };
  const forItem = (itemId, trigger) => prompts().filter((c) => typeof c.message === 'string' && c.message.includes(`item="${itemId}"`) && c.message.includes(`trigger="${trigger}"`));
  /** Polls until a prompt for the item with the trigger exists; returns it with the time this poll first saw it. */
  const awaitTurn = async (itemId, trigger, timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const hit = forItem(itemId, trigger);
      if (hit.length) return { cmd: hit[0], seenAt: Date.now() };
      await sleep(100);
    }
    return null;
  };
  const sleepUntil = async (ms) => {
    while (Date.now() < ms) await sleep(Math.min(500, ms - Date.now()));
  };

  const launch = async (logName) => {
    const port = await getFreePort();
    const started = await launchBuiltExeWithEnv(launcherExe, EXE, { port, dataDir, importSourceDir: path.join(ROOT, 'import'), pathPrepend: shimDir, logFile: path.join(ROOT, logName), extraEnv: env });
    const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, started.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${started.targetPid}`);
    try {
      assertExeMatchesProcess(started.targetPid, EXE, exeSha);
      check(true, `the running process is the exe copy this run hashed (${logName})`, { pid: started.targetPid, exeSha });
    } catch (err) {
      check(false, `the running process is the exe copy this run hashed (${logName})`, String(err));
    }
    await cdp.waitFor(`!!window.refract?.checklist`, { timeoutMs: 30_000, label: 'bridge mounted' });
    return { ...started, cdp };
  };

  let app;
  try {
    app = await launch('app.log');
    let cdp = app.cdp;
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    await addRepository(cdp, repoDir);
    // An untrusted Project raises a "Trust this Project?" dialog on its first Session; trust the scratch repo (scratch data dir only) and reload so the dialog gate re-reads it.
    const repoId = await cdp.evaluate(`window.refract.repositories.list().then((r) => r.value.find((x) => x.path === ${J(repoDir)} || x.name === ${J(repoName)})?.id)`);
    if (!repoId) throw new Error(`added repository ${repoName} not found`);
    const trusted = await cdp.evaluate(`window.refract.repositories.setTrusted(${J(repoId)}, true)`);
    if (!trusted?.ok) throw new Error(`setTrusted failed: ${J(trusted)}`);
    await cdp.send('Page.reload', {});
    await sleep(1500);
    await cdp.waitFor(`document.body.innerText.includes(${J(repoName)}) && !document.body.innerText.includes('Not trusted')`, { timeoutMs: 30_000, label: 'Project trusted' });
    await cdp.waitFor(`!!window.refract?.checklist`, { timeoutMs: 30_000, label: 'bridge mounted after reload' });
    await createSessionViaQuickCreate(cdp, repoName);
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');
    let pid = await waitPid();
    const sid = session.id;

    const live = async () => (await cdp.evaluate(`window.refract.checklist.get(${J(sid)})`)).value;
    const liveItems = async () => (await live()).checklist.items;
    const itemById = async (id) => (await liveItems()).find((i) => i.id === id);
    const rowSel = (id) => `document.querySelector('[data-checklist-item=${J(id)}]')`;
    const chipSel = (id) => `${rowSel(id)}?.querySelector('[data-slot="checklist-run-chip"]')`;
    const chipOf = (id) => cdp.evaluate(`(() => { const c = ${chipSel(id)}; return c ? { state: c.getAttribute('data-run-state'), text: c.textContent.replace(/\\s+/g, ' ').trim() } : null; })()`);
    const shot = (name) => cdp.screenshot(path.join(EVIDENCE, name));
    /** A screenshot cropped to one row, so the chip reads at full size next to its step text. */
    const rowShot = async (name, id) => {
      const rect = await cdp.evaluate(`(() => { const r = ${rowSel(id)}?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);
      if (!rect) return;
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, rect.x - 4), y: Math.max(0, rect.y - 4), width: rect.width + 8, height: rect.height + 8, scale: 1 } });
      writeFileSync(path.join(EVIDENCE, name), Buffer.from(data, 'base64'));
    };
    const rowText = (id) => cdp.evaluate(`(() => { const r = ${rowSel(id)}; if (!r) return ''; return [r.textContent, ...Array.from(r.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'))].join(' | ').replace(/\\s+/g, ' '); })()`);
    const pageText = () => cdp.evaluate(`document.body.innerText.replace(/\\s+/g, ' ')`);

    let reqN = 0;
    /** The developer's own edit, through the real bridge: the same `checklist.mutate` the panel calls. */
    const mutate = async (op) => {
      const { checklist } = await live();
      const res = await cdp.evaluate(`window.refract.checklist.mutate(${J(sid)}, ${J(checklist.id)}, ${checklist.rev}, ${J(`live-2644-${++reqN}`)}, ${J(op)})`);
      const refused = res?.ok === false || !!res?.value?.error;
      log(`mutate ${op.op}`, { op, refused, res });
      return { refused, res };
    };
    const arm = (id, autoRun) => mutate({ op: 'setAutoRun', id, autoRun });
    const baseRev = async () => (await call({ action: 'get', full: true }, pid)).body.seenRev;
    const addStep = async (text, dueMs) => {
      const added = await call({ action: 'update', baseRev: await baseRev(), requestId: `live-2644-add-${++reqN}`, ops: [{ op: 'add', item: { text, owner: 'agent', agentCompletable: true, timeBox: { kind: 'due', at: isoZ(dueMs) } } }] }, pid);
      check(!added.isError && added.body.error === undefined, `agent added "${text}"`, added.body);
      const item = (await liveItems()).find((i) => i.text === text);
      if (!item) throw new Error(`step "${text}" not stored`);
      await cdp.waitFor(`!!${rowSel(item.id)}`, { timeoutMs: 15_000, label: `row ${item.id}` });
      return item.id;
    };

    // 1. Create the checklist with three timed steps due at the same moment M1 (idle, turned off, completed).
    await cdp.click(`document.querySelector('[aria-label="Message"]')`);
    const M1 = wholeSecond(Date.now() + 75_000);
    const T_IDLE = 'Run the migrations (idle case)';
    const T_OFF = 'Send the notes (turned off before)';
    const T_DONE = 'Tag the build (completed before)';
    const stepOf = (text, at) => ({ text, owner: 'agent', agentCompletable: true, timeBox: { kind: 'due', at: isoZ(at) } });
    const created = await call({ action: 'create', requestId: 'live-2644', title: 'Auto run 2644', items: [stepOf(T_IDLE, M1), stepOf(T_OFF, M1), stepOf(T_DONE, M1)] }, pid);
    check(!created.isError && created.body.error === undefined, 'agent created the checklist with three timed steps', created.body);
    await cdp.waitFor(`!!${SECTION} && !!${rowSel('i1')} && !!${rowSel('i3')}`, { timeoutMs: 15_000, label: 'panel opened with rows' });
    const [idle, off, done] = ['i1', 'i2', 'i3'];
    check((await itemById(idle))?.text === T_IDLE && (await itemById(off))?.text === T_OFF && (await itemById(done))?.text === T_DONE, 'i1, i2 and i3 are the idle, turned-off and completed steps', (await liveItems()).map((i) => [i.id, i.text]));

    // Arm all three At due time through the bridge; the chip appears on each.
    for (const id of [idle, off, done]) {
      const r = await arm(id, { when: 'due' });
      check(!r.refused, `setAutoRun due accepted on ${id}`, r.res);
    }
    for (const id of [idle, off, done]) await cdp.waitFor(`${chipSel(id)}?.getAttribute('data-run-state') === 'armed'`, { timeoutMs: 10_000, label: `armed chip on ${id}` });
    const armedChip = await chipOf(idle);
    const wantTime = await cdp.evaluate(`new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(${M1})`);
    check(armedChip?.text === `Runs at ${wantTime}`, 'the armed chip reads "Runs at <time>" for the due moment, in the panel\'s own time format', { armedChip, want: `Runs at ${wantTime}` });
    check((await rowText(idle)).includes(`runs automatically at ${wantTime}`), 'the row accessible text carries ", runs automatically at <time>"', await rowText(idle));
    await shot('chip-armed.png');
    await rowShot('chip-armed-row.png', idle);

    // The control at 100% and 200% zoom: the form of the idle step shows the switch on, the choice "At due time".
    await cdp.click(`document.querySelector('[aria-label=${J(`Ask or provide a value for ${T_IDLE}`)}]')`);
    await cdp.waitFor(`!!${rowSel(idle)}?.querySelector('[data-slot="checklist-auto-run"] [role="switch"]')`, { timeoutMs: 10_000, label: 'auto-run control shown' });
    const control = () =>
      cdp.evaluate(`(() => {
        const sec = ${SECTION};
        const slot = ${rowSel(idle)}.querySelector('[data-slot="checklist-auto-run"]');
        const sw = slot.querySelector('[role="switch"]');
        const r = slot.getBoundingClientRect();
        return {
          label: sw.getAttribute('aria-label') ?? slot.textContent.replace(/\\s+/g, ' ').trim().slice(0, 120),
          checked: sw.getAttribute('aria-checked'),
          text: slot.textContent.replace(/\\s+/g, ' ').trim(),
          inside: r.left >= sec.getBoundingClientRect().left - 1 && r.right <= sec.getBoundingClientRect().right + 1,
          overflowX: sec.scrollWidth > sec.clientWidth + 1,
          zoom: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio }
        };
      })()`);
    const c100 = await control();
    check(c100.checked === 'true' && /At due time/.test(c100.text), '100%: the switch is on and the choice reads "At due time"', c100);
    check(c100.inside && !c100.overflowX, '100%: the control sits inside the panel with no sideways scroll', c100);
    await shot('control-100.png');
    const base = c100.zoom;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: Math.round(base.w / 2), height: Math.round(base.h / 2), deviceScaleFactor: 2 * base.dpr, mobile: false });
    await sleep(700);
    const c200 = await control();
    check(c200.checked === 'true' && /At due time/.test(c200.text) && c200.zoom.w < base.w, '200%: the same control at half the CSS width still reads on and "At due time"', c200);
    check(c200.inside && !c200.overflowX, '200%: the control sits inside the panel with no sideways scroll', c200);
    await shot('control-200.png');
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await sleep(500);
    await cdp.click(`document.querySelector('[aria-label=${J(`Ask or provide a value for ${T_IDLE}`)}]')`);

    // 2. Off before the moment: turned off, the chip is gone and nothing will be sent.
    const turnedOff = await arm(off, null);
    check(!turnedOff.refused, 'setAutoRun null accepted on the turned-off step', turnedOff.res);
    await cdp.waitFor(`!${chipSel(off)}`, { timeoutMs: 10_000, label: 'chip gone after off' });
    check((await itemById(off))?.autoRun === undefined, 'store: the turned-off step has no autoRun', await itemById(off));

    // 3. Complete before the moment: a real tick on the third step.
    await cdp.click(`${rowSel(done)}.querySelector('[role="checkbox"]')`);
    const completeDeadline = Date.now() + 15_000;
    while (Date.now() < completeDeadline && (await itemById(done))?.status !== 'complete') await sleep(150);
    const doneItem = await itemById(done);
    check(doneItem.status === 'complete' && doneItem.autoRun === undefined, 'store: the tick completed the step and cleared its run', doneItem);

    // 4. The moment M1 with the agent idle: the Scheduled turn arrives within 5 s, not before.
    log('waiting for M1', { M1: isoZ(M1), now: isoZ(Date.now()) });
    const baseline = prompts().length;
    const t1 = await awaitTurn(idle, 'scheduled', M1 + ARRIVE_MS + 2_000 - Date.now());
    check(t1 !== null, 'idle: a scheduled turn for the armed step reached the agent', { forItem: forItem(idle, 'scheduled').length });
    if (t1) {
      const lateBy = t1.seenAt - M1;
      check(lateBy >= -1_000 && lateBy <= ARRIVE_MS, 'idle: the turn arrived within 5 s after the moment, and not before it', { lateByMs: lateBy });
      check(t1.cmd.streamingBehavior === undefined, 'idle: sent as a plain prompt (the agent was not running)', { streamingBehavior: t1.cmd.streamingBehavior });
      log('idle scheduled prompt message', t1.cmd.message);
    }
    await sleepUntil(M1 + ARRIVE_MS + 1_500);
    check(forItem(idle, 'scheduled').length === 1, 'idle: exactly one scheduled turn was sent for the step', forItem(idle, 'scheduled').length);
    check(forItem(off, 'scheduled').length === 0 && forItem(off, 'runNow').length === 0, 'off before the moment: nothing was sent', prompts().slice(baseline).map((c) => c.message));
    check(forItem(done, 'scheduled').length === 0 && forItem(done, 'runNow').length === 0, 'complete before the moment: nothing was sent', prompts().slice(baseline).map((c) => c.message));
    await cdp.waitFor(`${chipSel(idle)}?.getAttribute('data-run-state') === 'ran'`, { timeoutMs: 10_000, label: 'ran chip' }).catch(() => {});
    const ranChip = await chipOf(idle);
    check(ranChip?.state === 'ran' && /^Ran \d{1,2}:\d{2}( ?[AP]M)?$/i.test(ranChip.text), 'the chip reads "Ran <time>" after the run', ranChip);
    check((await rowText(idle)).includes('ran automatically at'), 'the row accessible text carries ", ran automatically at HH:MM"', await rowText(idle));
    check((await chipOf(off)) === null && (await chipOf(done)) === null, 'the turned-off and completed steps show no run chip', [await chipOf(off), await chipOf(done)]);
    const card1 = await pageText();
    check(card1.includes('Scheduled: asked the agent to complete this step'), 'the chat card says "Scheduled: asked the agent to complete this step"', card1.slice(-400));
    await shot('card-scheduled.png');
    await rowShot('chip-ran-row.png', idle);

    // 5. Busy: a held turn is running when the moment M2 arrives; the card arrives as a steer in that turn.
    const T_BUSY = 'Count slowly (busy case)';
    const M2 = wholeSecond(Date.now() + 50_000);
    const busyId = await addStep(T_BUSY, M2);
    const rb = await arm(busyId, { when: 'due' });
    check(!rb.refused, 'setAutoRun due accepted on the busy-case step', rb.res);
    await cdp.waitFor(`${chipSel(busyId)}?.getAttribute('data-run-state') === 'armed'`, { timeoutMs: 10_000, label: 'armed chip on busy step' });
    await cdp.click(`document.querySelector('[aria-label="Message"]')`);
    await cdp.send('Input.insertText', { text: 'HOLD this turn open' });
    await sleep(300);
    await pressRealEnter(cdp);
    const holdDeadline = Date.now() + 15_000;
    while (Date.now() < holdDeadline && !prompts().some((c) => typeof c.message === 'string' && c.message.includes('HOLD'))) await sleep(150);
    check(prompts().some((c) => typeof c.message === 'string' && c.message.includes('HOLD')), 'busy: the held turn reached the agent and is running', prompts().map((c) => c.message?.slice(0, 60)));
    await sleep(800);
    await shot('busy-running.png');
    const t2 = await awaitTurn(busyId, 'scheduled', M2 + ARRIVE_MS + 2_000 - Date.now());
    check(t2 !== null, 'busy: a scheduled turn reached the agent while the turn was running', { forItem: forItem(busyId, 'scheduled').length });
    if (t2) {
      const lateBy = t2.seenAt - M2;
      check(lateBy >= -1_000 && lateBy <= ARRIVE_MS, 'busy: the turn arrived within 5 s after the moment, and not before it', { lateByMs: lateBy });
      check(t2.cmd.streamingBehavior === 'steer', 'busy: the turn is a steer in the running turn, not queued after it', { streamingBehavior: t2.cmd.streamingBehavior, message: t2.cmd.message?.slice(0, 200) });
    }
    await sleepUntil(M2 + ARRIVE_MS + 1_500);
    check(forItem(busyId, 'scheduled').length === 1, 'busy: exactly one scheduled turn was sent for the step', forItem(busyId, 'scheduled').length);
    appendFileSync(callsFile, `${J({ __serve_settle__: true, __pid: pid })}\n`);
    await sleep(1_500);
    check((await chipOf(busyId))?.state === 'ran', 'busy: the chip reads Ran', await chipOf(busyId));
    await shot('card-scheduled-busy.png');

    // The file on disk: version 5 with the run stamps for both steps that ran.
    await sleep(800);
    const filePath = () => findChecklistFile(dataDir, sid);
    const readStored = () => (filePath() ? JSON.parse(readFileSync(filePath(), 'utf8')) : null);
    let stored = readStored();
    check(stored?.version === 5, 'the checklist file is version 5 on disk', stored?.version);
    const stamp = (s, id) => s?.timers?.find((t) => t.itemId === id)?.runFiredAt ?? null;
    check(!!stamp(stored, idle) && !!stamp(stored, busyId), 'the file holds runFiredAt for both steps that ran', stored?.timers);

    // 6. Missed: armed, app quit, the stored moment moved into the past while closed, app reopened.
    const T_MISS = 'Publish the docs (missed case)';
    const missId = await addStep(T_MISS, wholeSecond(Date.now() + 3_600_000));
    const rm = await arm(missId, { when: 'due' });
    check(!rm.refused, 'setAutoRun due accepted on the missed-case step', rm.res);
    await sleep(2_000);
    cdp.close();
    await stopLauncher(app.child);
    await sleep(2_500);
    const file = filePath();
    if (!file) throw new Error('checklist file not found for the Session');
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    const seeded = doc.active.items.find((i) => i.id === missId);
    const pastAt = wholeSecond(Date.now() - 10 * 60_000);
    seeded.timeBox = { ...seeded.timeBox, at: isoZ(pastAt) };
    writeFileSync(file, JSON.stringify(doc, null, 2));
    log('seeded the missed moment', { item: missId, at: isoZ(pastAt), lateMs: Date.now() - pastAt, requiredLateMs: LATE_MS });
    const offset = prompts().length;
    const oldPid = pid;
    app = await launch('app2.log');
    cdp = app.cdp;
    await cdp.waitFor(`!!document.querySelector('[data-session-open]')`, { timeoutMs: 60_000, label: 'session row rendered after restart' });
    await cdp.click(`document.querySelector('[data-session-open]')`);
    const opened = await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 10_000, label: 'Checklist panel after restart' }).then(() => true, () => false);
    if (!opened) {
      await cdp.click(`Array.from(document.querySelectorAll('[role="tab"], button')).find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Checklist'))`);
      await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 15_000, label: 'Checklist panel after the tab click' });
    }
    await cdp.waitFor(`!!${rowSel(missId)}`, { timeoutMs: 20_000, label: 'missed step row' });
    await cdp.waitFor(`${chipSel(missId)}?.getAttribute('data-run-state') === 'missed'`, { timeoutMs: 20_000, label: 'missed chip' }).catch(() => {});
    const missedChip = await chipOf(missId);
    check(missedChip?.state === 'missed' && missedChip.text === 'Missed', 'the missed step shows the chip "Missed"', missedChip);
    const runNowSel = `${rowSel(missId)}?.querySelector('button[aria-label=${J(`Run now: ${T_MISS}`)}]')`;
    check(await cdp.evaluate(`!!${runNowSel}`), 'the missed step shows the Run now button', await rowText(missId));
    check((await rowText(missId)).includes(', missed, Run now available') || (await rowText(missId)).includes('missed, Run now available'), 'the row accessible text carries ", missed, Run now available"', await rowText(missId));
    const ranAfter = [await chipOf(idle), await chipOf(busyId)];
    check(ranAfter.every((c) => c?.state === 'ran'), 'the two steps that ran still read Ran after the restart', ranAfter);
    await sleep(3_000);
    check(prompts().slice(offset).filter((c) => typeof c.message === 'string' && c.message.includes(`item="${missId}"`)).length === 0, 'missed: the agent got nothing for the step on reopen', prompts().slice(offset).map((c) => c.message?.slice(0, 80)));
    await shot('chip-missed.png');
    await rowShot('chip-missed-row.png', missId);

    // The reopened Session's agent is stopped (nothing starts it on open). Run now stays enabled for it and starts the agent itself.
    const runNowState = await cdp.evaluate(`(() => { const b = ${runNowSel}; return b ? { ariaDisabled: b.getAttribute('aria-disabled'), disabled: b.disabled } : null; })()`);
    check(runNowState !== null && runNowState.ariaDisabled !== 'true' && runNowState.disabled !== true, 'with the agent stopped, Run now is enabled', runNowState);
    const pressedAt = Date.now();
    await cdp.click(runNowSel);
    const t3 = await awaitTurn(missId, 'runNow', 30_000);
    check(t3 !== null, 'Run now: the agent was started and the turn reached it', { forItem: forItem(missId, 'runNow').length });
    if (t3) check(t3.seenAt - pressedAt <= START_MS, 'Run now: the turn arrived within 30 s of the press (includes starting the agent)', { ms: t3.seenAt - pressedAt });
    log('omp pids', { before: oldPid });
    await sleep(2_500);
    check(forItem(missId, 'runNow').length === 1 && forItem(missId, 'scheduled').length === 0, 'Run now: exactly one turn, trigger runNow, no scheduled turn for the step', { runNow: forItem(missId, 'runNow').length, scheduled: forItem(missId, 'scheduled').length });
    await cdp.waitFor(`document.body.innerText.includes('Run now: asked the agent to complete this step')`, { timeoutMs: 15_000, label: 'Run now chat card' }).catch(() => {});
    const card2 = await pageText();
    check(card2.includes('Run now: asked the agent to complete this step'), 'the chat card says "Run now: asked the agent to complete this step"', card2.slice(-400));
    await shot('card-run-now.png');
    log('missed step after Run now (observation)', { chip: await chipOf(missId), item: await itemById(missId) });
    stored = readStored();
    check(stored?.version === 5 && !!stamp(stored, missId), 'the file is version 5 and holds runFiredAt for the Run now step', stored?.timers);
    await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 5_000, label: 'panel still shown' }).catch(() => {});
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    log('exception', String(err?.stack ?? err));
    try {
      if (app?.cdp) await app.cdp.screenshot(path.join(EVIDENCE, 'zz-error.png'));
    } catch {
      // The page may already be gone.
    }
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    const verdict = failures.length ? 'FAILED' : 'PASSED';
    writeFileSync(path.join(EVIDENCE, 'transcript.json'), JSON.stringify({ verdict, failures, transcript }, null, 2));
    console.log(transcript.map((t) => `${t.step}${t.value === null || t.value === undefined ? '' : ` :: ${J(t.value)}`}`).join('\n'));
    console.log(`\nverify-2644: ${verdict}`);
    if (app?.targetPid) console.log(`launched pid: ${app.targetPid}`);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

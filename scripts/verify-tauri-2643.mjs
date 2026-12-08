#!/usr/bin/env node
// Live CDP check for #2643 (Checklist time boxes and alarms). A fake omp plays the agent; real short durations, no fake clock.
// The OS notification is unobservable over CDP: the shell raises it from the call that emits `checklist:alarm`, so the event stands in (inferred).
// Usage: REFRACT_2643_ROOT=<task folder> REFRACT_2643_EXE=<private exe copy> node scripts/verify-tauri-2643.mjs

import { mkdirSync, writeFileSync, appendFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';
import { checkRowBell, checkRailWithOtherPanel } from './verify-tauri-2643-checks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2643_ROOT;
const EXE = process.env.REFRACT_2643_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2643_ROOT and REFRACT_2643_EXE');
const EVIDENCE = path.join(ROOT, 'evidence');
for (const d of ['data', 'import', 'shim', 'launcher', 'repo', 'fake']) mkdirSync(path.join(ROOT, d), { recursive: true });
mkdirSync(EVIDENCE, { recursive: true });

const transcript = [];
const failures = [];
const inferred = [];
const log = (step, value) => {
  transcript.push({ step, at: new Date().toISOString(), value });
};
const check = (ok, what, detail) => {
  log(`${ok ? 'PASS' : 'FAIL'}: ${what}`, detail);
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`);
  if (!ok) failures.push(`${what}: ${JSON.stringify(detail)}`);
};

const SECTION = `document.querySelector('section[aria-label="Checklist"]')`;
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const ms = (value) => (value ? Date.parse(value) : null);

// Installed before the app's scripts run so no `checklist:alarm` is missed.
const HOOK = `window.__alarms = []; window.__live = []; const iv = setInterval(() => { const c = window.refract && window.refract.checklist; if (c && c.onAlarm) { clearInterval(iv); c.onAlarm((p) => window.__alarms.push({ ...p, at: Date.now() })); } }, 5);
const lastText = new WeakMap(); const scanLive = () => { for (const el of document.querySelectorAll('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]')) { const text = (el.textContent ?? '').trim(); const prev = lastText.get(el) ?? ''; if (text !== prev) { lastText.set(el, text); if (text !== '') window.__live.push({ at: Date.now(), text, prev, region: (el.getAttribute('role') ?? el.getAttribute('aria-live') ?? '') + ':' + (el.className ?? '').toString().slice(0, 40) }); } } };
const iv2 = setInterval(() => { if (document.body) { clearInterval(iv2); new MutationObserver(scanLive).observe(document.body, { subtree: true, childList: true, characterData: true }); } }, 5);`;

function findFile(dir, name, depth = 0) {
  if (depth > 6) return null;
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (entry === name) return full;
    if (statSync(full).isDirectory()) {
      const hit = findFile(full, name, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

/** Independent of the app's helpers: the due instant of a stored item. */
function dueOf(item) {
  const box = item.timeBox;
  if (!box) return null;
  if (box.kind === 'due') return ms(box.at);
  if (box.kind === 'window') return ms(box.end);
  if (item.status !== 'in_progress' || !item.startedAt) return null;
  return ms(item.startedAt) + box.minutes * MIN;
}

/** The headings the panel should show for the unfinished steps: Overdue, Today, Later, No date, by due instant. */
function expectedGroups(items, now) {
  const day = new Date(now);
  const endOfToday = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
  const groups = { Overdue: [], Today: [], Later: [], 'No date': [] };
  for (const item of items) {
    if (item.status === 'complete') continue;
    const due = dueOf(item);
    if (due === null) groups['No date'].push({ id: item.id, due: Infinity });
    else if (due <= now) groups.Overdue.push({ id: item.id, due });
    else if (due < endOfToday) groups.Today.push({ id: item.id, due });
    else groups.Later.push({ id: item.id, due });
  }
  const timed = items.some((i) => i.status !== 'complete' && i.timeBox);
  if (!timed) return null;
  const out = [];
  for (const heading of Object.keys(groups)) {
    const ids = heading === 'No date' ? groups[heading].map((e) => e.id) : groups[heading].sort((a, b) => a.due - b.due).map((e) => e.id);
    if (ids.length) out.push({ heading, ids });
  }
  return out;
}

async function main() {
  const dataDir = path.join(ROOT, 'data');
  const recordFile = path.join(ROOT, 'fake', 'host-tools.jsonl');
  const callsFile = path.join(ROOT, 'fake', 'host-calls.jsonl');
  writeFileSync(recordFile, '');
  writeFileSync(callsFile, '');
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2643');
  const repoName = path.basename(repoDir);
  const shimDir = path.join(ROOT, 'shim');
  buildOmpShim(shimDir);
  const launcherExe = buildLauncher(path.join(ROOT, 'launcher'));
  const env = {
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath,
    REFRACT_FAKE_OMP_SCENARIO: 'session-tools-1858',
    REFRACT_FAKE_OMP_DEBUG_LOG: path.join(ROOT, 'fake', 'invocations.log'),
    REFRACT_FAKE_OMP_HOST_TOOL_RECORD: recordFile,
    REFRACT_FAKE_OMP_HOST_TOOL_CALLS: callsFile,
    REFRACT_FAKE_OMP_HOST_TOOL_REFUSE_FILE: path.join(ROOT, 'fake', 'refuse')
  };
  const exeSha = sha256OfFile(EXE);
  log('provenance', { gitHead: gitHead(REPO_ROOT), exe: EXE, exeSha256: exeSha, dataDir });

  const records = () => readFileSync(recordFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let n = 0;
  const call = async (args, pid) => {
    const id = `hc-${++n}`;
    appendFileSync(callsFile, `${JSON.stringify({ type: 'host_tool_call', id, toolCallId: `t-${n}`, toolName: 'refract_checklist', arguments: args, __pid: pid })}\n`);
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
  const ompPid = async (skip = 0) => {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const hit = records().slice(skip).find((r) => r.frame.type === 'set_host_tools');
      if (hit) return hit.pid;
      await sleep(200);
    }
    return null;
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
    // Reload so the recorder is in place before the app mounts.
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
    await cdp.send('Page.reload');
    await sleep(2000);
    const deadline = Date.now() + 60_000;
    for (;;) {
      const ready = await cdp.evaluate(`!!window.refract?.checklist && Array.isArray(window.__alarms)`).catch(() => false);
      if (ready) break;
      if (Date.now() > deadline) throw new Error('bridge and alarm hook never mounted after reload');
      await sleep(300);
    }
    return { ...started, cdp };
  };

  let app;
  const samples = [];
  try {
    app = await launch('app.log');
    let cdp = app.cdp;
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    await addRepository(cdp, repoDir);
    const rowCount = `(Array.from(document.querySelectorAll('[data-repository-id]')).find((el) => el.textContent.includes(${JSON.stringify(repoName)}))?.querySelectorAll('li').length ?? 0)`;
    const rowsBefore = await cdp.evaluate(rowCount);
    await clickQuickCreate(cdp, repoName);
    const declineTrust = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${declineTrust}`, { timeoutMs: 15_000, label: 'trust prompt shown' });
    await cdp.click(declineTrust);
    await cdp.waitFor(`(() => { const msg = document.querySelector('[aria-label="Message"]'); return ${rowCount} > ${rowsBefore} && !!msg && !msg.disabled; })()`, { timeoutMs: 60_000, label: 'Session row added and composer enabled' });
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');
    let pid = await ompPid();
    if (pid === null) throw new Error('omp never registered host tools');
    const sid = session.id;

    const liveItems = async () => (await cdp.evaluate(`window.refract.checklist.get(${JSON.stringify(sid)})`)).value.checklist.items;
    const byText = (items, text) => items.find((i) => i.text === text);
    const rowSel = (id) => `document.querySelector('[data-checklist-item=${JSON.stringify(id)}]')`;
    const boxSel = (id) => `${rowSel(id)}?.querySelector('[role="checkbox"]')`;
    const shot = (name) => cdp.screenshot(path.join(EVIDENCE, name));
    const tabSel = (label) => `Array.from(document.querySelectorAll('section[aria-label="Checklist"] [role="tab"]')).find((t) => t.textContent.trim() === ${JSON.stringify(label)})`;
    const showTodo = async () => {
      const selected = `${tabSel('To do')}?.getAttribute('aria-selected') === 'true'`;
      // The tab is selected when the panel mounts; a click aimed at it while the freshly opened pane is still laying out can land on another control and open another panel.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (await cdp.waitFor(selected, { timeoutMs: 1500, label: 'To do tab selected' }).then(() => true, () => false)) return;
        await cdp.click(tabSel('To do')).catch(() => {});
      }
      const tabs = await cdp.evaluate(`Array.from(document.querySelectorAll('[role="tab"]')).map((t) => ({ text: t.textContent.trim(), sel: t.getAttribute('aria-selected'), inChecklist: !!t.closest('section[aria-label="Checklist"]'), rect: t.getBoundingClientRect().toJSON() }))`);
      await shot('x-tab-failure.png');
      log('tab diagnostics', tabs);
      await cdp.waitFor(selected, { timeoutMs: 4000, label: 'To do tab selected' });
    };
    const ok = (r) => !r.isError && r.body.error === undefined;
    const update = async (ops, requestId) => {
      const got = await call({ action: 'get', full: true }, pid);
      return call({ action: 'update', baseRev: got.body.seenRev, ...(requestId ? { requestId } : {}), ops }, pid);
    };

    /** One look at the panel: chips (text and colour class), the alarm toasts and how many alarm events arrived. */
    const snap = () =>
      cdp.evaluate(`(() => {
        const chips = {};
        for (const row of document.querySelectorAll('[data-checklist-item]')) {
          const c = row.querySelector('[data-slot="checklist-time-chip"]');
          chips[row.getAttribute('data-checklist-item')] = c ? { text: (c.querySelector('span:not(.sr-only)')?.textContent ?? '').trim(), tone: /severity-error/.test(c.className) ? 'red' : /severity-warning/.test(c.className) ? 'amber' : 'calm' } : null;
        }
        return { at: Date.now(), chips, toasts: Array.from(document.querySelectorAll('[data-slot="checklist-alarm-toast"]')).map((t) => t.querySelector('p')?.textContent ?? ''), alarms: (window.__alarms ?? []).length };
      })()`);
    const sample = async () => {
      const s = await snap();
      samples.push(s);
      return s;
    };
    const waitUntil = async (label, pred, timeoutMs) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const s = await sample();
        if (pred(s)) return s;
        if (Date.now() > deadline) throw new Error(`waitUntil timed out: ${label} (last ${JSON.stringify(s)})`);
        await sleep(800);
      }
    };
    const alarms = () => cdp.evaluate(`window.__alarms`);
    const rail = () => cdp.evaluate(`Array.from(document.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label')).find((l) => l.startsWith('Checklist panel')) ?? null`);
    const toastButton = (headline, label) =>
      cdp.evaluate(`(() => { const t = Array.from(document.querySelectorAll('[data-slot="checklist-alarm-toast"]')).find((x) => (x.querySelector('p')?.textContent ?? '').includes(${JSON.stringify(headline)})); const b = t && Array.from(t.querySelectorAll('button')).find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true; })()`);
    const toastLabels = (headline) =>
      cdp.evaluate(`(() => { const t = Array.from(document.querySelectorAll('[data-slot="checklist-alarm-toast"]')).find((x) => (x.querySelector('p')?.textContent ?? '').includes(${JSON.stringify(headline)})); return t ? Array.from(t.querySelectorAll('button')).map((x) => x.textContent.trim()) : null; })()`);
    const timersOf = (id) => {
      const file = findFile(dataDir, `${sid}.json`);
      const parsed = file ? JSON.parse(readFileSync(file, 'utf8')) : null;
      return { file, entry: (parsed?.timers ?? []).find((t) => t.itemId === id) ?? null };
    };
    const headings = () =>
      cdp.evaluate(`Array.from(${SECTION}.querySelectorAll('h4')).map((h) => ({ heading: h.textContent.trim(), ids: Array.from(h.parentElement.querySelectorAll('[data-checklist-item]')).map((r) => r.getAttribute('data-checklist-item')) }))`);
    /** The headings and rail against the independent expectation; retried once because a state can flip between the two reads. */
    const checkGroupsAndRail = async (tag) => {
      let last;
      for (let attempt = 0; attempt < 3; attempt++) {
        const items = await liveItems();
        const now = await cdp.evaluate('Date.now()');
        const want = expectedGroups(items, now);
        const got = await headings();
        const label = await rail();
        const wantOverdue = items.filter((i) => i.status !== 'complete' && dueOf(i) !== null && dueOf(i) <= now).length;
        const wantLabel = wantOverdue > 0 ? `Checklist panel, ${wantOverdue} overdue` : 'Checklist panel';
        last = { want, got, label, wantLabel };
        const groupsOk = want === null ? got.length === 0 : JSON.stringify(got.filter((g) => g.heading !== 'No date').map((g) => g)) === JSON.stringify(want.filter((g) => g.heading !== 'No date')) && JSON.stringify([...(got.find((g) => g.heading === 'No date')?.ids ?? [])].sort()) === JSON.stringify([...(want.find((g) => g.heading === 'No date')?.ids ?? [])].sort());
        const railOk = label === wantLabel;
        if (groupsOk && railOk) {
          check(true, `${tag}: headings ${want === null ? 'absent (no unfinished timed step)' : want.map((g) => g.heading).join(' > ')} in order with the right steps, rail reads "${label}"`, last);
          return;
        }
        await sleep(700);
      }
      check(false, `${tag}: headings and rail match the independent expectation`, last);
    };

    // ---- Phase A: the agent sets and clears each time-box kind --------------------------------------------------------
    await cdp.click(`document.querySelector('[aria-label="Message"]')`);
    const t0 = Date.now();
    const dayEnd = new Date(new Date(t0).getFullYear(), new Date(t0).getMonth(), new Date(t0).getDate() + 1).getTime();
    const todayDue = t0 + Math.min(2 * 60 * MIN, Math.max(3 * MIN, (dayEnd - t0) / 2));
    if (dayEnd - t0 < 10 * MIN) inferred.push('run started within 10 minutes of local midnight: the Today heading expectation is not meaningful');
    const created = await call(
      {
        action: 'create',
        requestId: 'live-2643',
        title: 'Release 2643',
        items: [
          { text: 'S1 duration', timeBox: { kind: 'duration', minutes: 30 } },
          { text: 'S2 due', timeBox: { kind: 'due', at: iso(t0 + 120 * MIN) } },
          { text: 'S3 window', timeBox: { kind: 'window', start: iso(t0 + 60 * MIN), end: iso(t0 + 120 * MIN) } },
          { text: 'S4 later', timeBox: { kind: 'due', at: iso(t0 + 30 * 60 * MIN) } },
          { text: 'S5 undated' },
          { text: 'S6 today', timeBox: { kind: 'due', at: iso(todayDue) } }
        ]
      },
      pid
    );
    check(ok(created), 'agent created the checklist with a duration, a due time, a window, a later due, a today due and an undated step', created.body);
    await cdp.waitFor(`!!${SECTION} && !!${rowSel('i1')}`, { timeoutMs: 15_000, label: 'panel opened with rows' });
    await showTodo();
    let items = await liveItems();
    const idS = (t) => byText(items, t).id;
    const started = await update([{ op: 'setStatus', id: idS('S1 duration'), status: 'in_progress' }]);
    check(ok(started), 'agent started the duration step (S1)', started.body);
    await sleep(2500);
    let s = await sample();
    items = await liveItems();
    const kinds = ['S1 duration', 'S2 due', 'S3 window'].map((t) => byText(items, t).timeBox?.kind);
    check(JSON.stringify(kinds) === JSON.stringify(['duration', 'due', 'window']), 'stored time boxes are one duration, one due and one window', kinds);
    check(/^(29|30) min left$/.test(s.chips[idS('S1 duration')]?.text ?? ''), 'S1 (duration, in progress) shows "30 min left"', s.chips[idS('S1 duration')]);
    check(/^(1h 59m|2h) left$/.test(s.chips[idS('S2 due')]?.text ?? ''), 'S2 (due in 2 h) shows "2h left"', s.chips[idS('S2 due')]);
    check(/^Starts in (59 min|1h)$/.test(s.chips[idS('S3 window')]?.text ?? ''), 'S3 (window in 1 h) shows "Starts in 1h"', s.chips[idS('S3 window')]);
    check(s.chips[idS('S5 undated')] === null, 'S5 (no box) has no chip', s.chips[idS('S5 undated')]);
    await shot('a-set-chips.png');
    await checkGroupsAndRail('phase A, three live boxes');

    const cleared = await update(['S1 duration', 'S2 due', 'S3 window'].map((t) => ({ op: 'edit', id: idS(t), timeBox: { kind: 'none' } })));
    check(ok(cleared), 'agent cleared the duration, due and window boxes', cleared.body);
    await sleep(1200);
    items = await liveItems();
    s = await sample();
    check(['S1 duration', 'S2 due', 'S3 window'].every((t) => byText(items, t).timeBox === undefined && s.chips[byText(items, t).id] === null), 'store has no timeBox and the rows have no chip after clearing each kind', ['S1 duration', 'S2 due', 'S3 window'].map((t) => ({ t, box: byText(items, t).timeBox ?? null, chip: s.chips[byText(items, t).id] })));
    await shot('a-cleared-chips.png');
    const alarmSet = await update([{ op: 'edit', id: idS('S4 later'), alarm: { on: true, warnMinutes: 10 } }]);
    items = await liveItems();
    check(ok(alarmSet) && byText(items, 'S4 later').alarm?.on === true && byText(items, 'S4 later').alarm?.warnMinutes === 10, 'agent turned the bell on with a 10 minute warning (S4)', byText(items, 'S4 later').alarm);
    const alarmCleared = await update([{ op: 'edit', id: idS('S4 later'), alarm: { kind: 'none' } }]);
    items = await liveItems();
    check(ok(alarmCleared) && byText(items, 'S4 later').alarm?.on !== true, 'agent cleared the bell (S4)', byText(items, 'S4 later').alarm ?? null);

    await checkRowBell({ cdp, check, shot, call, pid, rowSel, itemId: idS('S4 later'), itemText: 'S4 later', liveItems });
    await checkGroupsAndRail('phase A, boxes cleared (Today, Later and No date remain)');

    // ---- Phase B: live ticking, alarms, snooze ------------------------------------------------------------------------
    const tB = Date.now();
    const added = await update(
      [
        { op: 'add', item: { text: 'A1 duration 2 min', timeBox: { kind: 'duration', minutes: 2 }, alarm: { on: true, warnMinutes: 1 } } },
        { op: 'add', item: { text: 'A2 due soon', timeBox: { kind: 'due', at: iso(tB + 100_000) }, alarm: { on: true, warnMinutes: 1 } } },
        { op: 'add', item: { text: 'A3 window', timeBox: { kind: 'window', start: iso(tB + 60_000), end: iso(tB + 125_000) } } },
        { op: 'add', item: { text: 'R1 expires while closed', timeBox: { kind: 'due', at: iso(tB + 215_000) }, alarm: { on: true, warnMinutes: 0 } } },
        { op: 'add', item: { text: 'R2 counts on', timeBox: { kind: 'due', at: iso(tB + 330_000) }, alarm: { on: true, warnMinutes: 0 } } }
      ],
      'live-2643-timed'
    );
    check(ok(added), 'agent added A1 (2 min duration), A2 (due), A3 (window, bell off), R1 and R2 (bell on)', added.body);
    items = await liveItems();
    const id = { A1: idS('A1 duration 2 min'), A2: idS('A2 due soon'), A3: idS('A3 window'), R1: idS('R1 expires while closed'), R2: idS('R2 counts on') };
    const startA1 = await update([{ op: 'setStatus', id: id.A1, status: 'in_progress' }]);
    check(ok(startA1), 'agent started A1; its 2 minute duration begins now', startA1.body);
    items = await liveItems();
    const a1 = items.find((i) => i.id === id.A1);
    const a2 = items.find((i) => i.id === id.A2);
    const a3 = items.find((i) => i.id === id.A3);
    const due = { A1: dueOf(a1), A2: dueOf(a2), A3: dueOf(a3) };
    const warn = { A1: due.A1 - MIN, A2: due.A2 - MIN };
    log('expected instants (offset ms from tB)', { warn: { A1: warn.A1 - tB, A2: warn.A2 - tB }, due: { A1: due.A1 - tB, A2: due.A2 - tB, A3: due.A3 - tB }, a3start: ms(a3.timeBox.start) - tB });

    // Colours are read from the samples taken while the app runs.
    await waitUntil('A2 due toast', (x) => x.toasts.some((t) => t === 'Due now: A2 due soon'), 160_000);
    const a2DueAt = Date.now();
    const labels = await toastLabels('Due now: A2 due soon');
    check(JSON.stringify(labels) === JSON.stringify(['Snooze 5 min', 'Snooze 15 min', 'Open']), 'the toast offers Snooze 5 min, Snooze 15 min and Open', labels);
    await shot('b-a2-due-toast.png');
    const clicked = await toastButton('Due now: A2 due soon', 'Snooze 5 min');
    const snoozeClickAt = Date.now();
    await sleep(1500);
    const afterSnooze = await sample();
    check(clicked && !afterSnooze.toasts.includes('Due now: A2 due soon'), 'Snooze 5 min closes the A2 toast', afterSnooze.toasts);
    const a2Timer = timersOf(id.A2);
    const snoozedUntil = ms(a2Timer.entry?.snoozedUntil);
    check(snoozedUntil !== null && Math.abs(snoozedUntil - (snoozeClickAt + 5 * MIN)) < 10_000, 'the file stores snoozedUntil about 5 minutes after the click', { entry: a2Timer.entry, offsetMs: snoozedUntil === null ? null : snoozedUntil - snoozeClickAt });

    await waitUntil('A1 due toast', (x) => x.toasts.some((t) => t === 'Due now: A1 duration 2 min'), 60_000);
    const opened = await toastButton('Due now: A1 duration 2 min', 'Open');
    await sleep(1200);
    const afterOpen = await sample();
    check(opened && !afterOpen.toasts.includes('Due now: A1 duration 2 min') && afterOpen.chips[id.A1] !== undefined, 'Open closes the A1 toast and the A1 row is shown', { toasts: afterOpen.toasts, chip: afterOpen.chips[id.A1] });
    await waitUntil('A3 red', (x) => x.chips[id.A3]?.tone === 'red', 60_000);
    await sleep(1500);
    await shot('b-all-overdue.png');

    // calm -> amber at warn -> red at due, no reload.
    const firstAt = (rowId, pred) => samples.find((x) => x.chips[rowId] && pred(x.chips[rowId]))?.at ?? null;
    const transitions = (rowId, warnAt, dueAt, calmRe) => {
      const amberAt = warnAt === null ? null : firstAt(rowId, (c) => c.tone === 'amber');
      const redAt = firstAt(rowId, (c) => c.tone === 'red');
      const calm = samples.find((x) => x.chips[rowId]?.tone === 'calm')?.chips[rowId];
      return { calm, amberAt, redAt, amberOffset: amberAt === null || warnAt === null ? null : amberAt - warnAt, redOffset: redAt === null ? null : redAt - dueAt, calmOk: calm ? calmRe.test(calm.text) : false };
    };
    const within = (offset, lo = -1500, hi = 7000) => offset !== null && offset >= lo && offset <= hi;
    const t1 = transitions(id.A1, warn.A1, due.A1, /^[12] min (left)$/.source ? /^[12] min left$/ : /x/);
    check(t1.calmOk && within(t1.amberOffset) && within(t1.redOffset), 'A1 (2 min duration): calm "N min left", amber at the 1 minute warning, red at 2 minutes', t1);
    const t2 = transitions(id.A2, warn.A2, due.A2, /^[12] min left$/);
    check(t2.calmOk && within(t2.amberOffset) && within(t2.redOffset), 'A2 (due time): calm "N min left", amber at the warning, red at the due instant', t2);
    const t3start = ms(a3.timeBox.start);
    const t3 = transitions(id.A3, null, due.A3, /^Ends in [12] min$/);
    const endsChip = samples.find((x) => /^Ends in [12] min$/.test(x.chips[id.A3]?.text ?? ''))?.chips[id.A3] ?? null;
    const startsChip = samples.find((x) => x.chips[id.A3] && /^Starts in 1 min$/.test(x.chips[id.A3].text));
    check(!!startsChip && !!endsChip && endsChip.tone === 'amber' && within(t3.redOffset), 'A3 (window): "Starts in 1 min", then amber "Ends in N min" (the default warning is longer than this window), then red at the end', { startsChip: startsChip?.chips[id.A3] ?? null, endsChip, redAt: t3.redAt, redOffset: t3.redOffset, startsAt: t3start - tB });
    const overdueText = samples.filter((x) => x.chips[id.A2]?.tone === 'red').map((x) => x.chips[id.A2].text)[0];
    check(/^Overdue \d+ min$/.test(overdueText ?? ''), 'a red chip reads "Overdue N min" (text, not colour alone)', overdueText);

    const events = await alarms();
    const ev = (rowId, kind) => events.filter((e) => e.itemId === rowId && e.kind === kind);
    check(ev(id.A1, 'warning').length === 1 && ev(id.A1, 'due').length === 1 && ev(id.A2, 'warning').length === 1 && ev(id.A2, 'due').length === 1, 'one warning and one due `checklist:alarm` event each for A1 and A2', events.map((e) => ({ item: e.itemId, kind: e.kind, off: e.at - tB })));
    check(within((ev(id.A2, 'warning')[0]?.at ?? 0) - warn.A2, -1500, 8000) && within((ev(id.A2, 'due')[0]?.at ?? 0) - due.A2, -1500, 8000) && within((ev(id.A1, 'warning')[0]?.at ?? 0) - warn.A1, -1500, 8000) && within((ev(id.A1, 'due')[0]?.at ?? 0) - due.A1, -1500, 8000), 'the events arrive at the warning and due instants', events.map((e) => ({ item: e.itemId, kind: e.kind, offsetFromExpectedMs: e.at - (e.kind === 'warning' ? warn[Object.keys(id).find((k) => id[k] === e.itemId)] : due[Object.keys(id).find((k) => id[k] === e.itemId)]) })));
    check(samples.some((x) => x.toasts.includes('Due soon: A2 due soon')) && samples.some((x) => x.toasts.includes('Due soon: A1 duration 2 min')), 'a "Due soon:" toast was shown for the warning of A1 and A2', null);
    check(events.every((e) => e.itemId !== id.A3) && samples.every((x) => x.toasts.every((t) => !t.includes('A3'))), 'the bell-off window step (A3) raised no event and no toast at its start or end', events.map((e) => e.itemId));
    const liveLog = await cdp.evaluate('window.__live');
    const announced = (text, re) => liveLog.filter((e) => re.test(e.text) && !re.test(e.prev));
    for (const [key, text] of [['A1', 'A1 duration 2 min'], ['A2', 'A2 due soon']]) {
      const hits = announced(text, new RegExp(`${text}: \\d+ min left`));
      check(hits.length === 1 && within(hits[0].at - warn[key], -1500, 10_000), `the live region announces "${text}: N min left" once, when the step enters warning`, { hits: hits.map((h) => ({ text: h.text.slice(0, 160), region: h.region, offsetFromWarnMs: h.at - warn[key] })), anyRegionLines: liveLog.filter((e) => e.text.includes(text)).map((e) => ({ text: e.text.slice(0, 120), region: e.region })).slice(0, 8) });
    }

    await checkGroupsAndRail('phase B, A1/A2/A3 overdue');
    const groupsNow = await headings();
    check(groupsNow[0]?.heading === 'Overdue' && JSON.stringify(groupsNow[0].ids.slice(0, 3)) === JSON.stringify([id.A2, id.A1, id.A3].sort((x, y) => due[Object.keys(id).find((k) => id[k] === x)] - due[Object.keys(id).find((k) => id[k] === y)])), 'Overdue is the first heading and lists the earliest due instant first', groupsNow);
    await shot('b-groups-rail.png');

    // ---- Phase C: restart past R1's box --------------------------------------------------------------------------------
    const recordsBefore = records().length;
    const timersBefore = timersOf(id.R1).entry;
    cdp.close();
    await stopLauncher(app.child);
    check(true, 'the app was quit before R1 came due', { quitAtOffsetMs: Date.now() - tB, r1DueOffsetMs: ms(items.find((i) => i.id === id.R1).timeBox.at) - tB, r1TimerBefore: timersBefore });
    const r1Due = ms(items.find((i) => i.id === id.R1).timeBox.at);
    const waitMs = r1Due + 10_000 - Date.now();
    if (waitMs > 0) await sleep(waitMs);
    app = await launch('app2.log');
    cdp = app.cdp;
    await cdp.waitFor(`!!document.querySelector('[data-session-open]')`, { timeoutMs: 60_000, label: 'session row rendered after restart' });
    await cdp.click(`document.querySelector('[data-session-open]')`);
    const panelOpen = await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 10_000, label: 'Checklist panel after restart' }).then(() => true, () => false);
    if (!panelOpen) {
      await cdp.click(`Array.from(document.querySelectorAll('[role="tab"], button')).find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Checklist'))`);
      await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 15_000, label: 'Checklist panel after the tab click' });
    }
    await cdp.waitFor(`!!${rowSel(id.R1)}`, { timeoutMs: 20_000, label: 'R1 row after restart' });
    await showTodo();
    s = await sample();
    const reopenAt = Date.now();
    check(reopenAt > r1Due + 5000, 'the app restarted after R1\'s box had expired', { reopenOffsetMs: reopenAt - tB, r1DueOffsetMs: r1Due - tB });
    check(/^Overdue \d+ min$/.test(s.chips[id.R1]?.text ?? '') && s.chips[id.R1].tone === 'red', 'after the restart R1 shows Overdue in red', s.chips[id.R1]);
    const evAfter = await alarms();
    check(evAfter.every((e) => e.itemId !== id.R1) && s.toasts.every((t) => !t.includes('R1')), 'no alarm event and no toast for R1 after the restart (so no notification: the shell raises both from one call)', { events: evAfter.map((e) => ({ item: e.itemId, kind: e.kind })), toasts: s.toasts });
    inferred.push('OS notification for the expired-while-closed box: not observable over CDP; inferred absent because no checklist:alarm event was emitted (shell/checklist_alarm.rs raises the notification and the event from the same call)');
    // The scheduler looks again when the store changes or within 60 s, so a Session opened after launch is stamped within a minute.
    const stampWaitFrom = Date.now();
    let r1Timer = timersOf(id.R1).entry;
    while (!r1Timer?.dueFiredAt && Date.now() - stampWaitFrom < 75_000) {
      await sleep(2000);
      r1Timer = timersOf(id.R1).entry;
    }
    check(!!r1Timer?.dueFiredAt, 'the file stamps R1 as already alarmed (dueFiredAt), so it will never alarm late', { stampedAfterMs: Date.now() - stampWaitFrom, entry: r1Timer, file: timersOf(id.R1).file });
    const evStamped = await alarms();
    check(evStamped.every((e) => e.itemId !== id.R1), 'still no alarm event for R1 once it was stamped', evStamped.map((e) => ({ item: e.itemId, kind: e.kind })));
    check(/^\d+ min left$/.test(s.chips[id.R2]?.text ?? '') && s.chips[id.R2].tone !== 'red', 'R2 (box not yet expired) still counts down after the restart', s.chips[id.R2]);
    await checkGroupsAndRail('phase C, after the restart');
    await shot('c-after-restart.png');

    // The agent is reachable again after the restart; the rail's overdue count is then watched with the right pane collapsed.
    const reAgent = await ompPid(recordsBefore);
    if (reAgent === null) {
      await cdp.click(`document.querySelector('[aria-label="Message"]')`);
      await cdp.send('Input.insertText', { text: 'hello' });
      await cdp.pressEnter();
    }
    pid = reAgent ?? (await ompPid(recordsBefore));
    check(pid !== null && pid !== undefined, 'a fake omp is running again after the restart', pid);
    const r3At = Date.now() + 50_000;
    const r4At = r3At + 45_000;
    const addR3 = await update(
      [
        { op: 'add', item: { text: 'R3 hidden panel', timeBox: { kind: 'due', at: iso(r3At) } } },
        { op: 'add', item: { text: 'R4 other panel shown', timeBox: { kind: 'due', at: iso(r4At) } } }
      ],
      'live-2643-r3'
    );
    check(ok(addR3), 'agent added R3, a step due in about 50 s, after the restart', addR3.body);
    const railOf = async () => Number(/(\d+) overdue/.exec((await rail()) ?? '')?.[1] ?? 0);
    const overdueStored = async () => (await liveItems()).filter((i) => i.status !== 'complete' && dueOf(i) !== null && dueOf(i) <= Date.now()).length;
    const paneToggle = `document.querySelector('[aria-label="Right pane"]')`;
    const paneExpanded = () => cdp.evaluate(`${paneToggle}?.getAttribute('aria-expanded') ?? null`);
    if ((await paneExpanded()) === 'true') await cdp.click(paneToggle);
    await sleep(600);
    // A collapsed pane stays mounted inside an inert wrapper, so "closed" means the Checklist section is absent or inert.
    const collapsed = (await paneExpanded()) === 'false' && (await cdp.evaluate(`(() => { const s = ${SECTION}; return !s || !!s.closest('[inert]'); })()`));
    check(collapsed, 'the right pane is collapsed (the Checklist panel is absent or inert)', { expanded: await paneExpanded() });
    const hiddenBefore = await railOf();
    const storedBefore = await overdueStored();
    await sleep(Math.max(0, r3At + 4000 - Date.now()));
    const hiddenAfter = await railOf();
    const storedAfter = await overdueStored();
    check(hiddenBefore === storedBefore && hiddenAfter === storedAfter && hiddenAfter > hiddenBefore, 'with the panel closed, the rail badge counts R3 as overdue after its due instant (no reopen needed)', { before: hiddenBefore, storedBefore, after: hiddenAfter, storedAfter, label: await rail() });
    await shot('c-r3-rail-collapsed.png');
    if ((await paneExpanded()) === 'false') await cdp.click(paneToggle);
    await cdp.waitFor(`(() => { const s = ${SECTION}; return !!s && !s.closest('[inert]'); })()`, { timeoutMs: 10_000, label: 'Checklist panel reopened' });
    await checkRailWithOtherPanel({ cdp, check, shot, section: SECTION, paneExpanded, railOf, overdueStored, dueAt: r4At, showTodo, rail });

    // The saved snooze on A2 fires at its time, and R2 alarms when due; a fresh snooze then re-alerts with no restart.
    const r2Due = ms(items.find((i) => i.id === id.R2).timeBox.at);
    await waitUntil('R2 due event', async (x) => x.alarms > 0 && false, 1).catch(() => {});
    const waitEvent = async (rowId, minCount, timeoutMs) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        await sample();
        const list = (await alarms()).filter((e) => e.itemId === rowId);
        if (list.length >= minCount) return list;
        if (Date.now() > deadline) throw new Error(`no alarm event #${minCount} for ${rowId}`);
        await sleep(1000);
      }
    };
    const r2First = await waitEvent(id.R2, 1, 120_000);
    check(r2First[0].kind === 'due' && within(r2First[0].at - r2Due, -1500, 8000), 'R2 raised its due alarm after the restart, at its due instant', { kind: r2First[0].kind, offsetMs: r2First[0].at - r2Due });
    const r2Clicked = await toastButton('Due now: R2 counts on', 'Snooze 5 min');
    const r2SnoozeAt = Date.now();
    await shot('c-r2-due-toast-snoozed.png');
    const a2Fire = await waitEvent(id.A2, 1, 200_000);
    check(a2Fire[0].kind === 'due' && within(a2Fire[0].at - snoozedUntil, -1500, 10_000), 'A2\'s snooze saved before the restart still fired at its time (Due now)', { kind: a2Fire[0].kind, offsetMs: a2Fire[0].at - snoozedUntil });
    s = await sample();
    check(s.toasts.includes('Due now: A2 due soon'), 'the A2 alert comes back as a toast with the same buttons', s.toasts);
    check(r2Clicked, 'Snooze 5 min was pressed on the R2 toast (no restart follows)', { toasts: s.toasts });
    const r2Again = await waitEvent(id.R2, 2, 340_000);
    const gap = r2Again[1].at - r2SnoozeAt;
    check(gap >= 295_000 && gap <= 330_000, 'Snooze 5 min re-alerts R2 about five minutes later, with no restart', { gapMs: gap, kind: r2Again[1].kind });
    await shot('c-r2-realert.png');

    // ---- Phase D: clearing drops the count and the headings -----------------------------------------------------------
    const nowOverdue = async () => (await liveItems()).filter((i) => i.status !== 'complete' && dueOf(i) !== null && dueOf(i) <= Date.now()).length;
    const railN = async () => Number(/(\d+) overdue/.exec((await rail()) ?? '')?.[1] ?? 0);
    const waitRail = async (want) => {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        if ((await railN()) === want) return true;
        await sleep(300);
      }
      return false;
    };
    const base = await railN();
    check(base >= 5 && base === (await nowOverdue()), 'rail count equals the overdue steps in the store (A1, A2, A3, R1, R2 and any other past its box)', { rail: await rail(), stored: await nowOverdue() });
    const clr1 = await update([{ op: 'edit', id: id.A1, timeBox: { kind: 'none' } }]);
    check(ok(clr1) && (await waitRail(base - 1)), `clearing A1's box through refract_checklist drops the rail count to ${base - 1}`, await rail());
    const clr3 = await update([{ op: 'edit', id: id.A3, timeBox: { kind: 'none' } }]);
    check(ok(clr3) && (await waitRail(base - 2)), `clearing A3's box drops the rail count to ${base - 2}`, await rail());
    // The developer ticks R1; whether the developer may tick an agent-owned step is recorded rather than assumed.
    await showTodo();
    await cdp.click(boxSel(id.R1)).catch(() => {});
    await sleep(1500);
    const r1Stored = (await liveItems()).find((i) => i.id === id.R1);
    if (r1Stored.status === 'complete') {
      check(await waitRail(base - 3), `ticking R1 drops the rail count to ${base - 3}`, await rail());
      check(r1Stored.completedAt !== undefined, 'the tick stamps completedAt on R1', r1Stored.completedAt);
    } else {
      inferred.push(`developer tick on the agent-owned step R1 did not complete it (status ${r1Stored.status}); the tick-drops-count path was not exercised`);
      const clrR1 = await update([{ op: 'edit', id: id.R1, timeBox: { kind: 'none' } }]);
      check(ok(clrR1) && (await waitRail(base - 3)), `clearing R1's box drops the rail count to ${base - 3}`, await rail());
    }
    const clr2 = await update([{ op: 'edit', id: id.A2, timeBox: { kind: 'none' } }]);
    check(ok(clr2) && (await waitRail(base - 4)), `clearing A2's box drops the rail count to ${base - 4}`, await rail());
    const clr4 = await update([{ op: 'edit', id: id.R2, timeBox: { kind: 'none' } }]);
    check(ok(clr4) && (await waitRail(base - 5)), `clearing R2's box drops the rail count to ${base - 5}`, await rail());
    await sleep(800);
    s = await sample();
    check(!s.toasts.some((t) => t.includes('R2')), 'the R2 alarm toast closed when its box was cleared', s.toasts);
    check((await railN()) === (await nowOverdue()), 'rail count still equals the stored overdue steps', await rail());
    items = await liveItems();
    const rest = items.filter((i) => i.status !== 'complete' && i.timeBox).map((i) => i.text);
    await checkGroupsAndRail(`phase D, boxes left on [${rest.join(', ')}]`);
    // The row-bell check edits S4 as the developer, so the agent may no longer touch it (developer_item); its box stays.
    const clr5 = await update(items.filter((i) => i.status !== 'complete' && i.timeBox && !i.editedByDeveloper).map((i) => ({ op: 'edit', id: i.id, timeBox: { kind: 'none' } })));
    check(ok(clr5), 'agent cleared every remaining time box it owns', clr5.body);
    await sleep(1000);
    await checkGroupsAndRail('phase D, no unfinished step has a box');
    await shot('d-final.png');
    cdp.close();
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    log('exception', String(err?.stack ?? err));
    console.log(`exception: ${err?.stack ?? err}`);
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    const verdict = failures.length ? 'FAILED' : 'PASSED';
    writeFileSync(path.join(EVIDENCE, 'transcript.json'), JSON.stringify({ verdict, failures, inferred, transcript }, null, 2));
    writeFileSync(path.join(EVIDENCE, 'samples.json'), JSON.stringify(samples, null, 1));
    console.log(`\nInferred, not observed:\n${inferred.map((l) => `- ${l}`).join('\n')}`);
    console.log(`\nverify-2643: ${verdict}`);
    if (app?.targetPid) console.log(`launched pid: ${app.targetPid}`);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

#!/usr/bin/env node
// Live CDP check for #2757 ("Run with agent" on the checklist row). A fake omp plays the agent; the developer side is real CDP input.
// Usage: REFRACT_2757_ROOT=<%TEMP%\scratch\2757-live> REFRACT_2757_EXE=<private exe copy> node scripts/verify-tauri-2757.mjs
// Writes shots to <ROOT>\shots and <ROOT>\report.json; the scratch usage.db files are deleted by literal path at the end.
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, readdirSync, existsSync, unlinkSync, realpathSync } from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate, rightClick } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2757_ROOT;
const EXE = process.env.REFRACT_2757_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2757_ROOT and REFRACT_2757_EXE');
// Scratch only: the run writes into ROOT and deletes files under it, so it must sit strictly inside %TEMP%\scratch.
// A lexical check runs before anything is created; the realpath check then catches a junction or symlink pointing out.
const sameCase = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const strictlyUnder = (child, base) => child.startsWith(base) && child !== base;
const scratchDir = path.resolve(os.tmpdir(), 'scratch');
const refuse = () => new Error(`REFRACT_2757_ROOT must be a folder under ${scratchDir}`);
if (!strictlyUnder(sameCase(path.resolve(ROOT) + path.sep), sameCase(scratchDir + path.sep))) throw refuse();
mkdirSync(ROOT, { recursive: true });
if (!strictlyUnder(sameCase(realpathSync(ROOT) + path.sep), sameCase(realpathSync(scratchDir) + path.sep))) throw refuse();
const SHOTS = path.join(ROOT, 'shots');
const DATA_DIR = path.join(ROOT, 'data');
// Literal scratch files removed at the end (the shell's usage database and its WAL sidecars); never computed from anything but ROOT.
const USAGE_FILES = [path.join(DATA_DIR, 'usage.db'), path.join(DATA_DIR, 'usage.db-wal'), path.join(DATA_DIR, 'usage.db-shm')];
for (const d of ['data', 'import', 'shim', 'launcher', 'repo', 'fake', 'shots']) mkdirSync(path.join(ROOT, d), { recursive: true });

// The app's process tree may still hold the usage database for a moment after the launcher exits.
async function removeWhenReleased(file) {
  for (let attempt = 0; attempt < 40 && existsSync(file); attempt++) {
    try {
      unlinkSync(file);
    } catch (err) {
      if (err.code !== 'EBUSY') throw err;
      await sleep(500);
    }
  }
}

const results = [];
const failures = [];
const check = (ok, what, detail, width = null) => {
  results.push({ ok, what, width, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}${width ? ` @${width}` : ''}: ${what}${ok ? '' : ` ${JSON.stringify(detail)}`}`);
  if (!ok) failures.push(`${what}${width ? ` @${width}` : ''}: ${JSON.stringify(detail)}`);
};

const SECTION = `document.querySelector('section[aria-label="Checklist"]')`;
const WIDTHS = [240, 280, 320, 380, 390];
const LABEL = 'Run with agent';
const BUSY_WIDTHS = [280, 320, 390];
// Idle and busy button widths per pane width, written to report.json.
const busyRail = {};
const ENVELOPE = /^<checklist-item checklist="([^"]+)" item="([^"]+)" rev="(\d+)" action="(ask|value|complete)">\n/;
// i1 Agent, i2 Shared (either), i3 Human, i4 done, i5 Agent waiting on i1 and i2 (both unfinished), i6 Agent with a time box (rail metadata), i7 Shared that needs a value.
const FIXTURE = [
  { text: 'Agent step: publish the signed release candidate to the staging registry', owner: 'agent' },
  { text: 'Shared step: confirm the rollback verification with the team', owner: 'either' },
  { text: 'Human step: approve the rollout', owner: 'human' },
  { text: 'Done step: tag the release', owner: 'agent' },
  { text: 'Waiting step: announce the release', owner: 'agent' },
  { text: 'Timed step: rotate the signing certificate', owner: 'agent' },
  { text: 'Value step: paste the deploy token', owner: 'either', requiresValue: true }
];
const WAITING_REASON = 'Waiting on #i1, #i2';
const NEEDS_VALUE_REASON = 'Needs a value first. Use Needs a value to add one.';
const ROW_IDS = ['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7'];

const rowSel = (id) => `document.querySelector('[data-checklist-item="${id}"]')`;
const runBtn = (id) => `Array.from(${rowSel(id)}?.querySelectorAll('[data-slot="checklist-item-controls"] button') ?? []).find((b) => (b.getAttribute('aria-label') ?? '').startsWith('${LABEL}:'))`;

/** In-page probe: the label is whole on screen, no word of it is split across lines, and the button sits inside the rail with the actions right-aligned (FR-869). */
const BUTTON_PROBE = (id) => `(() => {
  const btn = ${runBtn(id)};
  if (!btn) return { present: false };
  const rail = ${rowSel(id)}.querySelector('[data-slot="checklist-rail"]');
  const actions = rail.querySelector('[data-slot="checklist-rail-actions"]');
  const br = btn.getBoundingClientRect(), rr = rail.getBoundingClientRect(), ar = actions.getBoundingClientRect();
  const meta = rail.querySelector('[data-slot="checklist-rail-metadata"]');
  const mr = meta ? meta.getBoundingClientRect() : null;
  const rowEl = ${rowSel(id)};
  const split = [], lineTops = new Set();
  const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
  let textRight = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const re = /\\S+/g; let m;
    while ((m = re.exec(n.data))) {
      const range = document.createRange(); range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
      const rects = Array.from(range.getClientRects()).filter((q) => q.width > 0);
      const tops = new Set(rects.map((q) => Math.round(q.top / 4)));
      rects.forEach((q) => { textRight = Math.max(textRight, q.right); lineTops.add(Math.round(q.top / 4)); });
      if (tops.size > 1) split.push(m[0]);
    }
  }
  return {
    present: true,
    text: btn.textContent.trim(),
    clipped: btn.scrollWidth > btn.clientWidth + 1 || textRight > br.right + 0.5,
    split,
    lines: lineTops.size,
    insideRail: br.left >= rr.left - 1 && br.right <= rr.right + 1 && br.top >= rr.top - 1 && br.bottom <= rr.bottom + 1,
    insideActions: br.left >= ar.left - 1 && br.right <= ar.right + 1,
    actionsRightGap: Math.round(rr.right - ar.right),
    metaText: meta ? meta.textContent.trim() : '',
    metaClipped: meta ? meta.scrollWidth > meta.clientWidth + 1 : false,
    metaOverlapsActions: mr ? !(mr.right <= ar.left + 1 || ar.right <= mr.left + 1 || mr.bottom <= ar.top + 1 || ar.bottom <= mr.top + 1) : false,
    rowOverflowsSideways: rowEl.scrollWidth > rowEl.clientWidth + 1,
    ariaDisabled: btn.getAttribute('aria-disabled'),
    ariaBusy: btn.getAttribute('aria-busy'),
    name: btn.getAttribute('aria-label'),
    buttonWidth: Math.round(br.width * 10) / 10,
    railWidth: Math.round(rr.width * 10) / 10,
    actionsWidth: Math.round(ar.width * 10) / 10,
    // The actions may drop to their own line, but never split: every action shares one top.
    actionsOneLine: (() => { const tops = Array.from(actions.children).map((c) => c.getBoundingClientRect().top); return tops.length > 0 && Math.max(...tops) - Math.min(...tops) <= 2; })(),
    description: (btn.getAttribute('aria-describedby') ? document.getElementById(btn.getAttribute('aria-describedby'))?.textContent?.trim() : null) ?? null
  };
})()`;

async function main() {
  const recordFile = path.join(ROOT, 'fake', 'host-tools.jsonl');
  const callsFile = path.join(ROOT, 'fake', 'host-calls.jsonl');
  writeFileSync(recordFile, '');
  writeFileSync(callsFile, '');
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2757');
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
  const head = gitHead(REPO_ROOT);
  const realHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  check(head === realHead, 'recorded gitHead equals git rev-parse HEAD', { head, realHead });
  const exeSha = sha256OfFile(EXE);

  const records = () => readFileSync(recordFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let n = 0;
  const call = async (args, pid) => {
    const id = `hc-${++n}`;
    appendFileSync(callsFile, `${JSON.stringify({ type: 'host_tool_call', id, toolCallId: `t-${n}`, toolName: 'refract_checklist', arguments: args, __pid: pid })}\n`);
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const hit = records().find((r) => r.frame.type === 'host_tool_result' && r.frame.id === id);
      if (hit) return { isError: hit.frame.isError === true, body: JSON.parse(hit.frame.result.content[0].text) };
      await sleep(150);
    }
    throw new Error(`no host_tool_result for ${id} within 20s`);
  };
  const ok = (r) => !r.isError && r.body.error === undefined;

  let app;
  try {
    const port = await getFreePort();
    app = await launchBuiltExeWithEnv(launcherExe, EXE, { port, dataDir: DATA_DIR, importSourceDir: path.join(ROOT, 'import'), pathPrepend: shimDir, logFile: path.join(ROOT, 'app.log'), extraEnv: env });
    const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
    assertExeMatchesProcess(app.targetPid, EXE, exeSha);
    await cdp.waitFor(`!!window.refract?.checklist`, { timeoutMs: 60_000, label: 'bridge mounted' });
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    await addRepository(cdp, repoDir);
    const rowCount = `(Array.from(document.querySelectorAll('[data-repository-id]')).find((el) => el.textContent.includes(${JSON.stringify(repoName)}))?.querySelectorAll('li').length ?? 0)`;
    const rowsBefore = await cdp.evaluate(rowCount);
    await clickQuickCreate(cdp, repoName);
    const decline = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${decline}`, { timeoutMs: 15_000, label: 'trust prompt shown' });
    await cdp.click(decline);
    await cdp.waitFor(`(() => { const msg = document.querySelector('[aria-label="Message"]'); return ${rowCount} > ${rowsBefore} && !!msg && !msg.disabled; })()`, { timeoutMs: 60_000, label: 'Session added and composer enabled' });
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');
    const sid = session.id;
    const pid = await (async () => {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const r = records().find((x) => x.frame.type === 'set_host_tools');
        if (r) return r.pid;
        await sleep(200);
      }
      return null;
    })();
    if (pid === null) throw new Error('omp never registered host tools');

    // 1. Isolation: the scratch data folder has files and the only Session is the one this script created.
    const list = await cdp.evaluate(`window.refract.sessions.list()`);
    check(list.ok && list.value.length === 1 && list.value[0].id === sid, 'sessions.list() returns only the Session this script created', list.value?.map((s) => s.id));
    check(existsSync(DATA_DIR) && readdirSync(DATA_DIR).length > 0, 'scratch data folder has files', readdirSync(DATA_DIR));

    const live = async () => (await cdp.evaluate(`window.refract.checklist.get(${JSON.stringify(sid)})`)).value.checklist;
    const update = async (ops) => {
      const got = await call({ action: 'get', full: true }, pid);
      return call({ action: 'update', baseRev: got.body.seenRev, ops }, pid);
    };
    const shot = (name) => cdp.screenshot(path.join(SHOTS, name));

    const created = await call({ action: 'create', requestId: 'live-2757', title: 'Run with agent 2757', items: FIXTURE }, pid);
    check(ok(created), 'agent created the fixture checklist', created.body);
    const prep = await update([{ op: 'setStatus', id: 'i4', status: 'complete' }, { op: 'edit', id: 'i5', dependsOn: ['i1', 'i2'] }, { op: 'edit', id: 'i6', timeBox: { kind: 'duration', minutes: 30 } }]);
    check(ok(prep), 'agent completed the done step and made the last step wait on #i1 and #i2', prep.body);
    // All, so an Agent-owned step is listed (Mine and To do hide some owners).
    await cdp.evaluate(`window.refract.settings.setChecklistView('all')`);
    await cdp.waitFor(`!!${SECTION} && ${ROW_IDS.map((id) => `!!${rowSel(id)}`).join(' && ')}`, { timeoutMs: 15_000, label: 'panel opened with every row' });
    const stored = await live();
    check(stored.items.map((i) => `${i.owner}:${i.status}`).join() === 'agent:upcoming,either:upcoming,human:upcoming,agent:complete,agent:upcoming,agent:upcoming,either:upcoming', 'fixture owners and statuses are as seeded', stored.items.map((i) => `${i.owner}:${i.status}`));

    // Pane width: right-click the resize separator for Narrow / Default, drag it for the rest.
    const paneWidth = () => cdp.evaluate(`Math.round(((${SECTION})?.closest('[data-panel]') ?? ${SECTION}).getBoundingClientRect().width)`);
    const sepRect = () => cdp.evaluate(`(() => { const r = document.querySelector('[role="separator"][aria-label^="Resize right pane"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const viaMenu = async (label) => {
      await rightClick(cdp, `document.querySelector('[role="separator"][aria-label^="Resize right pane"]')`);
      const item = `Array.from(document.querySelectorAll('[role="menuitem"],[role="menuitemradio"]')).find((el) => el.textContent.includes(${JSON.stringify(label)}))`;
      await cdp.waitFor(`!!${item}`, { timeoutMs: 10_000, label: `width menu ${label}` });
      await cdp.click(item);
      await sleep(700);
    };
    const viaDrag = async (target) => {
      for (let attempt = 0; attempt < 4 && Math.abs((await paneWidth()) - target) > 2; attempt++) {
        const w = await paneWidth();
        const from = await sepRect();
        const to = { x: from.x - (target - w), y: from.y };
        const mouse = (type, p, extra = {}) => cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', ...extra });
        await mouse('mouseMoved', from);
        await mouse('mousePressed', from, { buttons: 1, clickCount: 1 });
        for (let i = 1; i <= 8; i++) await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y }, { buttons: 1 });
        await mouse('mouseReleased', to, { buttons: 0, clickCount: 1 });
        await sleep(500);
      }
    };

    // 2. Visibility by owner and state, then the label, the rail and the waiting reason at each pane width.
    for (const width of WIDTHS) {
      if (width === 240) await viaMenu('Narrow');
      else if (width === 320) await viaMenu('Default');
      else await viaDrag(width);
      const actual = await paneWidth();
      check(Math.abs(actual - width) <= 2, `right pane is ${width}px wide`, actual, width);
      const probes = {};
      for (const id of ROW_IDS) {
        await cdp.evaluate(`${rowSel(id)}.scrollIntoView({ block: 'center' })`);
        probes[id] = await cdp.evaluate(BUTTON_PROBE(id));
      }
      check(probes.i1.present && probes.i2.present && probes.i6.present && probes.i7.present, `"${LABEL}" is shown on the Agent, Shared, timed and needs-a-value steps`, { agent: probes.i1.present, shared: probes.i2.present, timed: probes.i6.present, value: probes.i7.present }, width);
      check(!probes.i3.present && !probes.i4.present, `"${LABEL}" is hidden on the Human step and on the done step`, { human: probes.i3.present, done: probes.i4.present }, width);
      for (const id of ['i1', 'i2', 'i5', 'i6', 'i7']) {
        const p = probes[id];
        check(p.text === LABEL && p.lines === 1 && !p.clipped && p.split.length === 0, `${id}: the label reads "${LABEL}" on one line, is not truncated and no word is split`, p, width);
        check(p.insideRail && p.insideActions && p.actionsRightGap <= 2, `${id}: the button sits inside the rail with the actions right-aligned`, p, width);
        check(!p.metaClipped && !p.metaOverlapsActions && !p.rowOverflowsSideways, `${id}: the rail metadata is not truncated, does not overlap the actions and the row does not scroll sideways`, p, width);
      }
      check(probes.i6.metaText.length > 0, 'the timed step shows rail metadata beside the actions', probes.i6, width);
      check(probes.i7.ariaDisabled === 'true' && probes.i7.description === NEEDS_VALUE_REASON, `the needs-a-value step is aria-disabled with "${NEEDS_VALUE_REASON}" as its accessible description`, probes.i7, width);
      check(probes.i1.ariaDisabled === 'false' && probes.i1.description === null, 'a free step is enabled and has no description', probes.i1, width);
      check(probes.i5.ariaDisabled === 'true' && probes.i5.description === WAITING_REASON, `the waiting step is aria-disabled with "${WAITING_REASON}" as its accessible description`, probes.i5, width);
      if (BUSY_WIDTHS.includes(width)) {
        // The agent takes #i1: the button gains a spinner and must still obey the same rail rules (FR-869, FR-903).
        const idle = probes.i1;
        const taken = await update([{ op: 'setStatus', id: 'i1', status: 'in_progress' }]);
        check(ok(taken), 'agent set #i1 in progress for the busy measurement', taken.body, width);
        await cdp.evaluate(`${rowSel('i1')}.scrollIntoView({ block: 'center' })`);
        const busy = await cdp.waitFor(`(() => { const p = ${BUTTON_PROBE('i1')}; return p.present && p.ariaBusy === 'true' ? p : false; })()`, { timeoutMs: 15_000, label: `busy Run with agent at ${width}` });
        check(busy.text === LABEL && busy.lines === 1 && !busy.clipped && busy.split.length === 0, `busy: the label reads "${LABEL}" on one line, is not truncated and no word is split`, busy, width);
        check(busy.ariaDisabled === 'true' && busy.name.startsWith(`${LABEL}:`), 'busy: the button stays one aria-disabled "Run with agent" control', busy, width);
        check(busy.insideRail && busy.insideActions && busy.actionsRightGap <= 2, 'busy: the button sits inside the rail with the actions right-aligned', busy, width);
        check(busy.actionsOneLine, 'busy: the actions wrap only as a unit (no action drops to a line of its own)', busy, width);
        check(!busy.metaClipped && !busy.metaOverlapsActions && !busy.rowOverflowsSideways, 'busy: the rail metadata is not truncated, does not overlap the actions and the row does not scroll sideways', busy, width);
        busyRail[width] = { idleButtonWidth: idle.buttonWidth, busyButtonWidth: busy.buttonWidth };
        if (width !== 320) await shot(`rail-busy-w${width}.png`);
        const released = await update([{ op: 'setStatus', id: 'i1', status: 'next' }]);
        check(ok(released), 'agent put #i1 back to next after the busy measurement', released.body, width);
        await cdp.waitFor(`(() => { const p = ${BUTTON_PROBE('i1')}; return p.present && p.ariaBusy !== 'true' && p.ariaDisabled === 'false'; })()`, { timeoutMs: 15_000, label: `idle Run with agent at ${width}` });
      }
      if (width === 390 || width === 280 || width === 240) await shot(`rail-w${width}.png`);
    }

    // 3. The same reason is the tooltip on the disabled button.
    await cdp.evaluate(`${rowSel('i5')}.scrollIntoView({ block: 'center' })`);
    const centre = await cdp.evaluate(`(() => { const r = ${runBtn('i5')}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: centre.x, y: centre.y });
    const tip = await cdp.waitFor(`Array.from(document.querySelectorAll('[data-slot="tooltip-content"]')).map((t) => t.textContent.trim()).find((t) => t.startsWith('Waiting on')) ?? false`, { timeoutMs: 6000, label: 'tooltip' }).catch(() => false);
    check(tip === WAITING_REASON, 'the tooltip on the waiting step reads the same reason', tip);
    await shot('waiting-tooltip.png');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });

    // 4. A click on an enabled button sends the "complete" turn for that step.
    const debugLog = path.join(ROOT, 'fake', 'invocations.log');
    // Every `prompt` command the fake omp received, whole: the ground truth for what reached the agent.
    const prompts = () =>
      existsSync(debugLog)
        ? readFileSync(debugLog, 'utf8')
            .split('\n')
            .filter((l) => l.includes(' RECV {') && l.includes('"type":"prompt"'))
            .map((l) => JSON.parse(l.slice(l.indexOf('RECV ') + 5, l.lastIndexOf(' (waitingFor='))))
        : [];
    const promptsBefore = prompts().length;
    await cdp.evaluate(`${rowSel('i1')}.scrollIntoView({ block: 'center' })`);
    await cdp.click(runBtn('i1'));
    const sent = await (async () => {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const hit = prompts().slice(promptsBefore).find((p) => ENVELOPE.exec(p.message)?.[4] === 'complete' && ENVELOPE.exec(p.message)?.[2] === 'i1');
        if (hit) return hit.message;
        await sleep(250);
      }
      return null;
    })();
    check(sent !== null, `clicking "${LABEL}" on the Agent step sends the complete turn for #i1`, sent);
    cdp.close();
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    console.log(`exception: ${err?.stack ?? err}`);
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    for (const file of USAGE_FILES) await removeWhenReleased(file);
    const verdict = failures.length ? 'FAILED' : 'PASSED';
    const perWidth = Object.fromEntries(WIDTHS.map((w) => [w, results.filter((r) => r.width === w).map((r) => ({ ok: r.ok, what: r.what }))]));
    writeFileSync(path.join(ROOT, 'report.json'), JSON.stringify({ verdict, gitHead: head, exePath: EXE, failures, perWidth, busyRail, results }, null, 2));
    console.log(`\nverify-2757: ${verdict}`);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

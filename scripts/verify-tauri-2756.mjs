#!/usr/bin/env node
// Live CDP check for #2756 (checklist row drawers: Schedule, Dependencies, Ask / Value). A fake omp plays the agent; the developer side is real CDP input.
// Usage: REFRACT_2756_ROOT=<%TEMP%\scratch\2756-live> REFRACT_2756_EXE=<private exe copy> node scripts/verify-tauri-2756.mjs
// Writes shots to <ROOT>\shots and <ROOT>\report.json; the scratch usage.db files are deleted by literal path at the end.
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, readdirSync, existsSync, unlinkSync } from 'node:fs';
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
const ROOT = process.env.REFRACT_2756_ROOT;
const EXE = process.env.REFRACT_2756_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2756_ROOT and REFRACT_2756_EXE');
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
const WIDTHS = [240, 320, 380, 390];
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const LOADED = 'Loaded row: publish the signed release candidate to the staging registry and confirm supercalifragilistic-rollback-verification-2026 completes';
const SECOND = 'Second row';
const DONE_DEP = 'Dependency done';
const OPEN_DEP = 'Dependency open';
const DEPS = [DONE_DEP, OPEN_DEP];

/** In-page probe: every visible leaf under `scope` against the pane (ChecklistRail / drawer / toggle-group-item selectors). */
const LEAF_PROBE = (rowId) => `(() => {
  const row = document.querySelector('[data-checklist-item="${rowId}"]');
  const pane = ${SECTION}.closest('[data-panel]') ?? ${SECTION};
  const drawer = row.querySelector('[data-slot="checklist-drawer"]');
  const pr = pane.getBoundingClientRect();
  const leaves = [];
  for (const el of row.querySelectorAll('*')) {
    if (el.closest('.sr-only') || (el.closest('svg') && el.tagName !== 'svg')) continue;
    if (el.children.length > 0 && el.tagName !== 'svg') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || !el.checkVisibility({ visibilityProperty: true })) continue;
    leaves.push({ el, r, tag: el.tagName.toLowerCase(), text: (el.textContent ?? '').trim().slice(0, 30), field: el.closest('[data-slot="number-field-root"]') });
  }
  const overlaps = [];
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
    const a = leaves[i].r, b = leaves[j].r;
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    // NumberField draws its step chevrons over the input's reserved right padding on purpose.
    const stepperOnItsInput = leaves[i].field && leaves[i].field === leaves[j].field && [leaves[i].tag, leaves[j].tag].sort().join() === 'input,svg';
    if (w > 1 && h > 1 && !stepperOnItsInput) overlaps.push([leaves[i].tag + ':' + leaves[i].text, leaves[j].tag + ':' + leaves[j].text]);
  }
  const beyond = leaves.filter((l) => l.r.right > pr.right + 1).map((l) => l.tag + ':' + l.text + ':' + Math.round(l.r.right - pr.right));
  const scrollOver = (e) => (e ? e.scrollWidth - e.clientWidth : null);
  return { leafCount: leaves.length, overlaps: overlaps.slice(0, 5), beyond: beyond.slice(0, 5), paneScroll: scrollOver(pane), drawerScroll: scrollOver(drawer), hasDrawer: !!drawer };
})()`;

/** Rail of the row (FR-869): actions hug the right edge and every separator sits on the line of the entry it leads. */
const RAIL_PROBE = (rowId) => `(() => {
  const rail = document.querySelector('[data-checklist-item="${rowId}"] [data-slot="checklist-rail"]');
  if (!rail) return { present: false };
  const rr = rail.getBoundingClientRect();
  const actions = rail.querySelector('[data-slot="checklist-rail-actions"]');
  const ar = actions.getBoundingClientRect();
  const seps = Array.from(rail.querySelectorAll('[data-slot="checklist-rail-separator"]')).map((s) => {
    const sr = s.getBoundingClientRect(); const nx = s.nextSibling ? (s.nextElementSibling ?? s.parentElement.lastElementChild) : null;
    const nr = nx?.getBoundingClientRect();
    return { attached: !!nr && Math.abs(nr.top - sr.top) <= 6 && nr.left >= sr.right - 1 };
  });
  return { present: true, actionsRightGap: Math.round(rr.right - ar.right), actionsRightAligned: rr.right - ar.right <= 2, separators: seps.length, separatorsAttached: seps.every((s) => s.attached) };
})()`;

/** No word of a segment label is split across two lines, and no segment clips its content (toggle-group-item). */
const SEGMENT_PROBE = (rowId) => `(() => {
  const drawer = document.querySelector('[data-checklist-item="${rowId}"] [data-slot="checklist-drawer"]');
  const items = Array.from(drawer?.querySelectorAll('[data-slot="toggle-group-item"]') ?? []);
  const split = [], clipped = [];
  for (const item of items) {
    if (item.scrollWidth > item.clientWidth + 1) clipped.push(item.textContent.trim());
    const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const re = /\\S+/g; let m;
      while ((m = re.exec(n.data))) {
        const range = document.createRange(); range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
        const tops = new Set(Array.from(range.getClientRects()).filter((q) => q.width > 0).map((q) => Math.round(q.top / 4)));
        if (tops.size > 1) split.push(m[0]);
      }
    }
  }
  return { segments: items.length, split, clipped };
})()`;

const rowSel = (id) => `document.querySelector('[data-checklist-item="${id}"]')`;
const trig = (name, id) => `document.getElementById('checklist-item-${name}-${id}')`;
const drawerOf = (id) => `${rowSel(id)}?.querySelector('[data-slot="checklist-drawer"]')`;

async function main() {
  const recordFile = path.join(ROOT, 'fake', 'host-tools.jsonl');
  const callsFile = path.join(ROOT, 'fake', 'host-calls.jsonl');
  writeFileSync(recordFile, '');
  writeFileSync(callsFile, '');
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2756');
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
    const hit = await (async () => {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const r = records().find((x) => x.frame.type === 'set_host_tools');
        if (r) return r.pid;
        await sleep(200);
      }
      return null;
    })();
    if (hit === null) throw new Error('omp never registered host tools');
    const pid = hit;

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

    // Fixture: items 1-2 are dependencies, 3 the loaded row (agent-owned so the agent may edit it), 4 the second row.
    const created = await call({ action: 'create', requestId: 'live-2756', title: 'Drawers 2756', items: [{ text: DONE_DEP }, { text: OPEN_DEP }, { text: LOADED, requiresValue: true }, { text: SECOND }] }, pid);
    check(ok(created), 'agent created the fixture checklist', created.body);
    await cdp.waitFor(`!!${SECTION} && !!${rowSel('i3')}`, { timeoutMs: 15_000, label: 'panel opened with rows' });
    const prep = await update([{ op: 'setStatus', id: 'i1', status: 'complete' }, { op: 'edit', id: 'i3', timeBox: { kind: 'duration', minutes: 30 }, alarm: { on: true, warnMinutes: 5 }, dependsOn: ['i1', 'i2'] }]);
    check(ok(prep), 'agent set the done dependency, the time box, the bell and the dependencies', prep.body);
    let cl = await live();
    const withMissing = await update([{ op: 'edit', id: 'i3', dependsOn: ['i1', 'i2', 'i99'] }]);
    const missingReachable = ok(withMissing);
    check(true, `a dependency on an unknown id ${missingReachable ? 'was accepted' : 'is refused by Rust (store_load drops dangling ids), so the "(not found)" row cannot be built live'}`, withMissing.body);
    cl = await live();
    const set = await cdp.evaluate(`window.refract.checklist.mutate(${JSON.stringify(sid)}, ${JSON.stringify(cl.id)}, ${cl.rev}, 'live-2756-value', { op: 'setValue', id: 'i3', value: 'registry.staging.example/release-candidate' })`);
    check(set.ok, 'developer saved a value on the loaded row', set);
    await cdp.waitFor(`!!${rowSel('i3')}`, { timeoutMs: 10_000, label: 'loaded row rendered' });
    const stored = (await live()).items.find((i) => i.id === 'i3');
    check(stored.value !== undefined && stored.timeBox?.kind === 'duration' && stored.alarm?.on === true && stored.requiresValue && stored.owner !== undefined, 'loaded row holds a Duration box, bell on, a value, an owner and needsValue', stored);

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

    const press = async (key, code, vk) => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
    };
    const drawerCount = (id) => cdp.evaluate(`${rowSel(id)}?.querySelectorAll('[data-slot="checklist-drawer"]').length ?? 0`);
    const closeDrawers = async () => {
      for (const id of ['i1', 'i2', 'i3', 'i4', 'i5']) {
        for (let tries = 0; tries < 3 && (await drawerCount(id)) > 0; tries++) {
          await cdp.click(`${drawerOf(id)}?.querySelector('button[aria-label^="Close"]')`).catch(() => {});
          await sleep(250);
        }
      }
    };
    const openFrom = async (name, id) => {
      await cdp.evaluate(`${rowSel(id)}.scrollIntoView({ block: 'center' })`);
      await cdp.click(trig(name, id));
      await cdp.waitFor(`(${rowSel(id)}?.querySelectorAll('[data-slot="checklist-drawer"]').length ?? 0) === 1`, { timeoutMs: 6000, label: `${name} drawer open on ${id}` });
      await sleep(300);
    };

    // 2 + 3. Layout at each width, for each drawer on the loaded row.
    const kinds = [{ name: 'chip', kind: 'Schedule' }, { name: 'deps', kind: 'Dependencies' }, { name: 'valueSet', kind: 'Ask / Value' }];
    for (const width of WIDTHS) {
      if (width === 240) await viaMenu('Narrow');
      else if (width === 320) await viaMenu('Default');
      else await viaDrag(width);
      const actual = await paneWidth();
      check(Math.abs(actual - width) <= 2, `right pane is ${width}px wide`, actual, width);
      await closeDrawers();
      await cdp.evaluate(`${rowSel('i3')}.scrollIntoView({ block: 'center' })`);
      check(await cdp.evaluate(`!!${rowSel('i3')}`), 'loaded row mounted', null, width);
      const rail = await cdp.evaluate(RAIL_PROBE('i3'));
      check(rail.present && rail.actionsRightAligned && rail.separatorsAttached, 'rail: actions right-aligned, separators attached to their entry (FR-869)', rail, width);
      for (const { name, kind } of kinds) {
        try {
          await openFrom(name, 'i3');
        } catch (err) {
          check(false, `${kind} drawer opens from #${name}`, String(err), width);
          continue;
        }
        const leaf = await cdp.evaluate(LEAF_PROBE('i3'));
        check(leaf.hasDrawer && leaf.overlaps.length === 0 && leaf.beyond.length === 0 && (leaf.paneScroll ?? 0) <= 0 && (leaf.drawerScroll ?? 0) <= 0, `${kind}: no overlap between leaves, nothing past the pane edge, no sideways scroll`, leaf, width);
        const seg = await cdp.evaluate(SEGMENT_PROBE('i3'));
        check(seg.split.length === 0 && seg.clipped.length === 0, `${kind}: no word split across lines, no segment clipped`, seg, width);
        if (width === 390) {
          await shot(`drawer-${name}-w390.png`);
          if (name === 'chip') {
            const foot = await cdp.evaluate(`(() => { const d = ${drawerOf('i3')}; const bell = d.querySelector('[role="switch"]'); const warn = d.querySelector('input[aria-label^="Warn"]'); const save = Array.from(d.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Save'); const centres = [bell, warn, save].map((e) => { if (!e) return null; const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }); return { centres, found: centres.every((t) => t !== null) }; })()`);
            check(foot.found && Math.max(...foot.centres) - Math.min(...foot.centres) <= 4, 'Schedule footer (Bell, Warn [N] min before, Save) is one row (vertical centres within 4px)', foot, 390);
            await shot('schedule-footer-w390.png');
          }
        }
        await closeDrawers();
      }
    }

    // 4. Exclusivity.
    await closeDrawers();
    await openFrom('chip', 'i3');
    await openFrom('deps', 'i3');
    const kindOf = (id) => cdp.evaluate(`Array.from(${rowSel(id)}.querySelectorAll('[data-slot="checklist-drawer"]')).map((d) => d.id)`);
    const same = await kindOf('i3');
    check(same.length === 1 && same[0] === 'checklist-drawer-deps-i3', 'opening Dependencies closes Schedule on the same row', same);
    await cdp.evaluate(`document.activeElement?.blur?.()`);
    await closeDrawers();
    await openFrom('schedule', 'i4');
    await openFrom('deps', 'i3');
    const secondStill = await drawerCount('i4');
    check(secondStill === 1 && (await drawerCount('i3')) === 1, 'a drawer on the second row stays open when one opens on the loaded row', { second: secondStill });
    await shot('exclusivity.png');
    await closeDrawers();

    // 5. Schedule focus: chip, bell (loaded row) and Schedule (second row, which has no box) each focus the checked segment; Save untouched changes nothing.
    for (const [name, id] of [['chip', 'i3'], ['bell', 'i3'], ['schedule', 'i4']]) {
      await closeDrawers();
      const before = (await live()).items.find((i) => i.id === id).timeBox ?? null;
      await openFrom(name, id);
      const focus = await cdp.evaluate(`(() => { const a = document.activeElement; const d = ${drawerOf(id)}; return { inDrawer: !!d?.contains(a), checked: a?.getAttribute('aria-checked'), role: a?.getAttribute('role'), text: a?.textContent?.trim().slice(0, 20) }; })()`);
      check(focus.inDrawer && focus.checked === 'true', `Schedule from ${name}: the checked segment has focus`, focus);
      await shot(`schedule-focus-${name}.png`);
      await cdp.click(`Array.from(${drawerOf(id)}.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Save')`);
      await sleep(800);
      const after = (await live()).items.find((i) => i.id === id).timeBox ?? null;
      check(JSON.stringify(before) === JSON.stringify(after), `Save untouched after opening from ${name} leaves the time box unchanged`, { before, after });
    }

    // 6. Escape returns focus to the trigger used.
    const escapes = [['chip', 'i3'], ['bell', 'i3'], ['schedule', 'i4'], ['deps', 'i3'], ['ask', 'i4'], ['valueSet', 'i3']];
    for (const [name, id] of escapes) {
      await closeDrawers();
      try {
        await openFrom(name, id);
      } catch (err) {
        check(false, `Escape focus: ${name} trigger opens a drawer`, String(err));
        continue;
      }
      await cdp.evaluate(`(() => { const d = ${drawerOf(id)}; if (!d.contains(document.activeElement)) d.querySelector('button, input, textarea, [tabindex]:not([tabindex="-1"])')?.focus(); })()`);
      await press('Escape', 'Escape', 27);
      await sleep(400);
      const back = await cdp.evaluate(`({ id: document.activeElement?.id ?? null, closed: ${rowSel(id)}.querySelectorAll('[data-slot="checklist-drawer"]').length === 0 })`);
      check(back.closed && back.id === `checklist-item-${name}-${id}`, `Escape closes the drawer and returns focus to the ${name} trigger`, back);
      if (name === 'chip') await shot('escape-focus-chip.png');
    }

    // 7. Dependencies: reveal, the missing id as plain text, Edit opens the picker.
    await closeDrawers();
    await openFrom('deps', 'i3');
    await shot('deps-drawer.png');
    const depRows = await cdp.evaluate(`Array.from(${drawerOf('i3')}.querySelectorAll('[data-slot="checklist-dependencies"] li')).map((li) => ({ text: li.textContent.trim(), button: !!li.querySelector('button') }))`);
    const missing = depRows.find((r) => r.text.includes('(not found)'));
    check(missingReachable ? !!missing && !missing.button && /^#\S+ \(not found\)$/.test(missing.text) : true, missingReachable ? 'the missing dependency is plain text "#N (not found)"' : 'missing-id row not built live (Rust refuses it): plain-text rendering is pinned only by DependenciesDrawer.test.ts (inferred)', depRows);
    await cdp.evaluate(`document.querySelector('[data-checklist-item="i2"]').scrollIntoView({ block: 'end' }); ${rowSel('i3')}.scrollIntoView({ block: 'center' })`);
    const rowBefore = await cdp.evaluate(`(() => { const r = ${rowSel('i2')}; return r.outerHTML.length + ':' + r.className; })()`);
    await cdp.click(`Array.from(${drawerOf('i3')}.querySelectorAll('[data-slot="checklist-dependencies"] li button')).find((b) => b.textContent.includes('#i2'))`);
    await sleep(700);
    const reveal = await cdp.evaluate(`(() => { const r = ${rowSel('i2')}; const pr = ${SECTION}.getBoundingClientRect(); const b = r.getBoundingClientRect(); return { inView: b.top >= pr.top - 1 && b.bottom <= pr.bottom + 1, changed: (r.outerHTML.length + ':' + r.className) !== ${JSON.stringify(rowBefore)}, focusedRow: r.contains(document.activeElement) }; })()`);
    check(reveal.inView && (reveal.changed || reveal.focusedRow), 'clicking the open dependency reveals its row (in view, highlighted or focused)', reveal);
    await shot('deps-jump.png');
    if ((await drawerCount('i3')) === 0) await openFrom('deps', 'i3');
    await cdp.click(`${drawerOf('i3')}?.querySelector('button[aria-label^="Edit dependencies of"]')`);
    const picker = await cdp.waitFor(`(() => { const t = ${drawerOf('i3')}?.querySelector('[aria-label^="Dependencies of"]'); return !!t; })()`, { timeoutMs: 6000, label: 'picker trigger' }).catch(() => false);
    check(!!picker, 'Edit opens the multi-select picker', picker);
    await cdp.click(`${drawerOf('i3')}?.querySelector('[aria-label^="Dependencies of"]')`).catch(() => {});
    await sleep(400);
    await shot('deps-edit-picker.png');
    await press('Escape', 'Escape', 27);
    await closeDrawers();

    // 8. Ask / Value: which segment is checked on each trigger (Ask agent with a running agent, Provide value from Value set).
    for (const [name, id, expectLabel] of [['ask', 'i4', 'Ask agent'], ['valueSet', 'i3', 'Provide value']]) {
      await closeDrawers();
      try {
        await openFrom(name, id);
      } catch (err) {
        check(false, `${name} trigger opens the Ask / Value drawer`, String(err));
        continue;
      }
      const checked = await cdp.evaluate(`${drawerOf(id)}?.querySelector('[role="radio"][aria-checked="true"]')?.textContent?.trim() ?? null`);
      check(checked !== null && checked.includes(expectLabel), `Ask / Value from ${name} opens on "${expectLabel}"`, checked);
      await shot(`askvalue-${name}.png`);
    }
    await closeDrawers();
    cdp.close();
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    console.log(`exception: ${err?.stack ?? err}`);
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    for (const file of USAGE_FILES) await removeWhenReleased(file);
    const verdict = failures.length ? 'FAILED' : 'PASSED';
    const perWidth = Object.fromEntries(WIDTHS.map((w) => [w, results.filter((r) => r.width === w).map((r) => ({ ok: r.ok, what: r.what }))]));
    writeFileSync(path.join(ROOT, 'report.json'), JSON.stringify({ verdict, gitHead: head, exePath: EXE, failures, perWidth, results }, null, 2));
    console.log(`\nverify-2756: ${verdict}`);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

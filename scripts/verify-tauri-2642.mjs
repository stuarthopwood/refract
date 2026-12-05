#!/usr/bin/env node
// Live CDP check for #2642 (Checklist owner avatars, the Next badge, the Mine tab; T1644, SC-147).
// A fake omp replays `refract_checklist` host_tool_call frames (the agent); the developer side is real CDP input on the panel.
// Covers: avatar names in the accessibility tree and the tooltip; one Next badge in the lists and the graph that moves on a real
// tick and goes to an agent-set `next`; Mine and its persistence across a restart; the four tabs at 240, 320 and 380 px; no badge
// once every step is complete.
// Usage: REFRACT_2642_ROOT=<task folder> REFRACT_2642_EXE=<private exe copy> node scripts/verify-tauri-2642.mjs

import { mkdirSync, writeFileSync, appendFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate, rightClick } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2642_ROOT;
const EXE = process.env.REFRACT_2642_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2642_ROOT and REFRACT_2642_EXE');
const EVIDENCE = path.join(ROOT, 'evidence');
for (const d of ['data', 'import', 'shim', 'launcher', 'repo', 'fake']) mkdirSync(path.join(ROOT, d), { recursive: true });
mkdirSync(EVIDENCE, { recursive: true });

const transcript = [];
const failures = [];
const log = (step, value) => transcript.push({ step, value });
const check = (ok, what, detail) => {
  log(`${ok ? 'PASS' : 'FAIL'}: ${what}`, detail);
  if (!ok) failures.push(`${what}: ${JSON.stringify(detail)}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const SECTION = `document.querySelector('section[aria-label="Checklist"]')`;
const OWNER_LABEL = { human: 'Yours', agent: "Agent's", either: 'Either of you' };
const TABS = [['To do', 'todo'], ['Mine', 'mine'], ['All', 'all'], ['Graph', 'graph']];

/** Independent of the app's helpers on purpose: layer = longest path from a root over the whole list; order = (layer, creation index). */
function ordered(items) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const memo = new Map();
  const layerOf = (id, trail = new Set()) => {
    if (memo.has(id)) return memo.get(id);
    if (trail.has(id)) return 0;
    trail.add(id);
    let layer = 0;
    for (const parent of byId.get(id).dependsOn ?? []) if (byId.has(parent)) layer = Math.max(layer, layerOf(parent, trail) + 1);
    trail.delete(id);
    memo.set(id, layer);
    return layer;
  };
  return items.map((item, index) => ({ item, index, layer: layerOf(item.id) })).sort((a, b) => a.layer - b.layer || a.index - b.index).map((e) => e.item);
}
const inView = (item, view) => view === 'all' || view === 'graph' || (view === 'todo' && item.status !== 'complete') || (view === 'mine' && item.owner !== 'agent');
const viewIds = (items, view) => ordered(items).filter((item) => inView(item, view)).map((item) => item.id);
/** The one Next step: the first ready step in order, a stored `next` beating an earlier `upcoming`; null when none is left. */
function expectedNext(items) {
  const done = new Set(items.filter((i) => i.status === 'complete').map((i) => i.id));
  const ready = ordered(items).filter((i) => (i.status === 'next' || i.status === 'upcoming') && (i.dependsOn ?? []).every((p) => done.has(p) || !items.some((x) => x.id === p)));
  return (ready.find((i) => i.status === 'next') ?? ready[0])?.id ?? null;
}

/** Role, name and description of the accessibility subtree under `selector`, keeping the nodes a screen reader announces. */
async function axOutline(cdp, selector) {
  await cdp.send('Accessibility.enable');
  await cdp.send('DOM.enable');
  const { result } = await cdp.send('Runtime.evaluate', { expression: selector, returnByValue: false });
  if (!result.objectId) return [];
  const { node } = await cdp.send('DOM.describeNode', { objectId: result.objectId });
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const start = nodes.find((n) => n.backendDOMNodeId === node.backendNodeId);
  const keep = new Set(['list', 'listitem', 'group', 'checkbox', 'tab', 'tablist', 'region', 'status', 'heading', 'image', 'img', 'button']);
  const lines = [];
  const walk = (n, depth) => {
    const role = n.role?.value;
    const shown = !n.ignored && keep.has(role);
    if (shown) lines.push({ depth, role, name: n.name?.value ?? '', description: n.description?.value ?? '' });
    for (const child of n.childIds ?? []) if (byId.has(child)) walk(byId.get(child), depth + (shown ? 1 : 0));
  };
  if (start) walk(start, 0);
  return lines;
}

function findFile(dir, name, depth = 0) {
  if (depth > 5) return null;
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

async function drag(cdp, from, to) {
  const mouse = (type, p, extra = {}) => cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', ...extra });
  await mouse('mouseMoved', from);
  await mouse('mousePressed', from, { buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }, { buttons: 1 });
  await mouse('mouseReleased', to, { buttons: 0, clickCount: 1 });
  await sleep(500);
}

// Under the 200-byte step cap and still long, with a long hyphenated token.
const LONG_STEP = 'Run the full regression suite on staging and confirm supercalifragilistic-migration-2026-12-05-rollback-snapshot-verification completes without data loss, then tag the release candidate';

async function main() {
  const dataDir = path.join(ROOT, 'data');
  const recordFile = path.join(ROOT, 'fake', 'host-tools.jsonl');
  const callsFile = path.join(ROOT, 'fake', 'host-calls.jsonl');
  writeFileSync(recordFile, '');
  writeFileSync(callsFile, '');
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2642');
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
  const pidOfOmp = async () => {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const hit = records().find((r) => r.frame.type === 'set_host_tools');
      if (hit) return hit.pid;
      await sleep(200);
    }
    throw new Error('omp never registered host tools');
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
    // A new Project asks to be trusted before its first Session starts; decline, which keeps the scratch data free of a trust record.
    const rowCount = `(Array.from(document.querySelectorAll('[data-repository-id]')).find((el) => el.textContent.includes(${JSON.stringify(repoName)}))?.querySelectorAll('li').length ?? 0)`;
    const rowsBefore = await cdp.evaluate(rowCount);
    await clickQuickCreate(cdp, repoName);
    const declineTrust = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${declineTrust}`, { timeoutMs: 15_000, label: 'trust prompt shown' });
    await cdp.click(declineTrust);
    await cdp.waitFor(`(() => { const msg = document.querySelector('[aria-label="Message"]'); return ${rowCount} > ${rowsBefore} && !!msg && !msg.disabled; })()`, { timeoutMs: 60_000, label: 'Session row added and composer enabled' });
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');
    const pid = await pidOfOmp();
    const sid = session.id;

    const liveItems = async () => (await cdp.evaluate(`window.refract.checklist.get(${JSON.stringify(sid)})`)).value.checklist.items;
    const rowSel = (id) => `document.querySelector('[data-checklist-item=${JSON.stringify(id)}]')`;
    const boxSel = (id) => `${rowSel(id)}?.querySelector('[role="checkbox"]')`;
    const shot = (name) => cdp.screenshot(path.join(EVIDENCE, name));
    const tabSel = (label) => `Array.from(document.querySelectorAll('section[aria-label="Checklist"] [role="tab"]')).find((t) => t.textContent.trim() === ${JSON.stringify(label)})`;

    const showView = async (label) => {
      await cdp.click(tabSel(label));
      await cdp.waitFor(`${tabSel(label)}?.getAttribute('aria-selected') === 'true'`, { timeoutMs: 10_000, label: `${label} tab selected` });
      const ready = label === 'Graph' ? `!!${SECTION}.querySelector('svg') || ${SECTION}.innerText.includes('No dependencies yet.')` : `!!${SECTION}.querySelector('[data-checklist-item]') || ${SECTION}.innerText.includes('None of the steps are yours.') || ${SECTION}.innerText.includes('All items are complete.')`;
      await cdp.waitFor(ready, { timeoutMs: 10_000, label: `${label} view rendered` });
      await sleep(300);
    };
    const paneWidth = () => cdp.evaluate(`(() => { const s = ${SECTION}; const p = s?.closest('[data-panel]'); return Math.round((p ?? s)?.getBoundingClientRect().width ?? 0); })()`);
    const listDom = () =>
      cdp.evaluate(`(() => {
        const sec = ${SECTION};
        const rows = Array.from(sec.querySelectorAll('[data-checklist-item]'));
        return {
          ids: rows.map((r) => r.getAttribute('data-checklist-item')),
          avatars: rows.map((r) => { const a = r.querySelector('[data-slot="owner-avatar"]'); return a ? { role: a.getAttribute('role'), label: a.getAttribute('aria-label'), owner: a.getAttribute('data-owner'), faces: a.querySelectorAll('[data-slot="avatar"]').length, tabindex: a.getAttribute('tabindex'), box: a.getBoundingClientRect().width } : null; }),
          badges: rows.filter((r) => r.querySelector('[data-slot="next-badge"]')).map((r) => r.getAttribute('data-checklist-item')),
          badgeText: Array.from(sec.querySelectorAll('[data-slot="next-badge"]')).map((b) => b.textContent.trim()),
          current: rows.filter((r) => r.getAttribute('aria-current') === 'step').map((r) => r.getAttribute('data-checklist-item'))
        };
      })()`);

    // A list view: the owner avatar on every row (DOM and accessibility tree), the one Next badge on the expected row, if that row is shown.
    const checkList = async (tag, label, view) => {
      await showView(label);
      const items = await liveItems();
      const dom = await listDom();
      const outline = await axOutline(cdp, SECTION);
      writeFileSync(path.join(EVIDENCE, `ax-${tag}.txt`), outline.map((l) => `${'  '.repeat(l.depth)}${l.role} "${l.name}"${l.description ? ` [${l.description}]` : ''}`).join('\n'));
      await shot(`${tag}.png`);
      const byId = new Map(items.map((i) => [i.id, i]));
      const want = viewIds(items, view);
      const nextId = expectedNext(items);
      check(same(dom.ids, want), `${tag}: rows are the ${label} steps in order`, { dom: dom.ids, want });
      const wantNames = dom.ids.map((id) => OWNER_LABEL[byId.get(id).owner]);
      check(dom.avatars.every((a) => a && a.role === 'img' && a.tabindex !== '0') && same(dom.avatars.map((a) => a?.label), wantNames), `${tag}: every row has an owner avatar, role img, named by its owner, no tab stop`, { names: dom.avatars.map((a) => a?.label), wantNames });
      check(dom.avatars.every((a, i) => a && a.faces === (byId.get(dom.ids[i]).owner === 'either' ? 2 : 1) && a.box > 0), `${tag}: Either shows two overlapped faces, the others one`, dom.avatars.map((a) => ({ owner: a?.owner, faces: a?.faces })));
      const axImgs = outline.filter((l) => l.role === 'image' || l.role === 'img').map((l) => l.name);
      check(same(axImgs, wantNames), `${tag}: the accessibility tree lists the same avatar names in row order`, { axImgs, wantNames });
      const boxes = outline.filter((l) => l.role === 'checkbox');
      check(boxes.length === dom.ids.length && boxes.every((b, i) => b.description.includes(wantNames[i])), `${tag}: each checkbox is described by its owner name`, boxes.map((b) => b.description));
      const wantBadge = nextId !== null && want.includes(nextId) ? [nextId] : [];
      check(same(dom.badges, wantBadge) && same(dom.current, wantBadge) && dom.badgeText.every((t) => t === 'Next'), `${tag}: the Next badge and aria-current are on ${JSON.stringify(wantBadge)} only`, { dom, nextId });
      if (wantBadge.length > 0) check(boxes[dom.ids.indexOf(nextId)]?.description.includes('Next'), `${tag}: the Next row's checkbox description says Next`, boxes[dom.ids.indexOf(nextId)]);
      return { dom, items };
    };

    const checkGraph = async (tag) => {
      await showView('Graph');
      const items = await liveItems();
      const nextId = expectedNext(items);
      const probe = await cdp.evaluate(`(() => {
        const sec = ${SECTION};
        const nodes = Array.from(sec.querySelectorAll('button[aria-label^="Open #"]'));
        return {
          nodes: nodes.map((b) => ({ label: b.getAttribute('aria-label'), marker: /\\bNext\\b/.test(b.innerText) })),
          lines: Array.from(sec.querySelectorAll('ul > li')).map((li) => li.textContent.trim())
        };
      })()`);
      await shot(`${tag}.png`);
      const markerIds = probe.nodes.filter((x) => x.marker).map((x) => /^Open #(i\d+)/.exec(x.label)?.[1]);
      const labelled = probe.nodes.filter((x) => x.label.endsWith(', next')).map((x) => /^Open #(i\d+)/.exec(x.label)?.[1]);
      check(same(markerIds, nextId ? [nextId] : []) && same(labelled, nextId ? [nextId] : []), `${tag}: exactly one graph node carries the Next marker and ", next", on ${nextId}`, probe.nodes);
      const nextLines = probe.lines.filter((l) => l.startsWith('Next:'));
      check(nextLines.length === (nextId ? 1 : 0) && (!nextId || nextLines[0].includes(`#${nextId}`)), `${tag}: the text alternative has one "Next:" line for the same step`, probe.lines);
    };

    // 1. Created flat (a step cannot depend on a later one at create), then wired: i1 agent -> i2 human -> i3 either, and i4 agent after i1.
    await cdp.click(`document.querySelector('[aria-label="Message"]')`);
    const created = await call(
      { action: 'create', requestId: 'live-2642', title: 'Release 2642', items: [{ text: 'Draft the plan', owner: 'agent' }, { text: 'Review the plan', owner: 'human' }, { text: 'Sign off together', owner: 'either' }, { text: 'Prepare the notes', owner: 'agent' }] },
      pid
    );
    check(!created.isError && created.body.error === undefined, 'agent created the checklist', created.body);
    await cdp.waitFor(`!!${SECTION} && !!${rowSel('i1')}`, { timeoutMs: 15_000, label: 'panel opened with rows' });
    const wired = await call({ action: 'update', baseRev: created.body.seenRev, ops: [{ op: 'edit', id: 'i2', dependsOn: ['i1'] }, { op: 'edit', id: 'i3', dependsOn: ['i2'] }, { op: 'edit', id: 'i4', dependsOn: ['i1'] }] }, pid);
    check(!wired.isError && wired.body.error === undefined, 'agent wired the chain', wired.body);
    check(same((await liveItems()).map((i) => i.owner), ['agent', 'human', 'either', 'agent']), 'the stored owners are agent, human, either, agent', await liveItems());
    log('pane width at start', await paneWidth());

    // 2. Avatars and the first Next badge (#i1: the first step with nothing open before it).
    await checkList('start-todo', 'To do', 'todo');
    await checkList('start-all', 'All', 'all');
    await checkGraph('start-graph');
    await showView('All');
    const faces = await cdp.evaluate(`(() => { const r = ${rowSel('i3')}.querySelector('[data-slot="owner-avatar"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: faces.x, y: faces.y });
    await cdp.waitFor(`document.querySelector('[data-slot="tooltip-content"]')?.textContent.includes('Either of you')`, { timeoutMs: 8_000, label: 'tooltip for the Either avatar' }).then(
      () => check(true, 'hovering the Either avatar shows the tooltip "Either of you"', null),
      async () => check(false, 'hovering the Either avatar shows the tooltip "Either of you"', await cdp.evaluate(`document.querySelector('[data-slot="tooltip-content"]')?.textContent ?? null`))
    );
    await shot('tooltip-either.png');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });

    // 3. A real tick on the Next step: the badge moves to the next ready step in the order.
    await showView('To do');
    await cdp.click(boxSel('i1'));
    await cdp.waitFor(`!${rowSel('i1')}`, { timeoutMs: 15_000, label: 'ticked step leaves To do' });
    const ticked = (await liveItems()).find((i) => i.id === 'i1');
    check(ticked.status === 'complete' && ticked.completedBy === 'developer', 'store: the tick completed #i1 by the developer', ticked);
    check(expectedNext(await liveItems()) === 'i2', 'after the tick the independent rule puts Next on #i2', expectedNext(await liveItems()));
    await checkList('ticked-todo', 'To do', 'todo');
    await checkList('ticked-all', 'All', 'all');
    await checkGraph('ticked-graph');

    // 4. An agent-set `next` on #i4 takes the badge from #i2, which reads as Upcoming.
    const set = await call({ action: 'update', baseRev: (await call({ action: 'get', full: true }, pid)).body.seenRev, ops: [{ op: 'setStatus', id: 'i4', status: 'next' }] }, pid);
    check(!set.isError && set.body.error === undefined, 'agent set #i4 to next', set.body);
    await cdp.waitFor(`${rowSel('i4')} !== null || true`, { timeoutMs: 1000, label: 'settle' }).catch(() => {});
    await sleep(600);
    check(expectedNext(await liveItems()) === 'i4', 'with an agent-set next the independent rule puts Next on #i4', expectedNext(await liveItems()));
    await checkList('agentnext-todo', 'To do', 'todo');
    await checkList('agentnext-all', 'All', 'all');
    await checkGraph('agentnext-graph');
    await showView('All');
    const i2 = (await liveItems()).find((i) => i.id === 'i2');
    const i2Row = await cdp.evaluate(`({ badge: !!${rowSel('i2')}?.querySelector('[data-slot="next-badge"]'), current: ${rowSel('i2')}?.getAttribute('aria-current') ?? null, described: (${boxSel('i2')}).getAttribute('aria-describedby') })`);
    check(i2.status === 'upcoming' && !i2Row.badge && i2Row.current === null && !/-next\b/.test(i2Row.described ?? ''), '#i2 is still Upcoming in the store and has no Next badge or aria-current', { status: i2.status, ...i2Row });

    // 5. A long Either step for the narrow widths, then Mine: only the steps that are yours or either of yours, in order.
    const added = await call({ action: 'update', baseRev: (await call({ action: 'get', full: true }, pid)).body.seenRev, requestId: 'live-2642-long', ops: [{ op: 'add', item: { text: LONG_STEP, owner: 'either' } }] }, pid);
    check(!added.isError && added.body.error === undefined, 'agent added the long Either step', added.body);
    await showView('To do');
    await cdp.waitFor(`!!${rowSel('i5')}`, { timeoutMs: 15_000, label: 'long step row' });
    const mine = await checkList('mine-before-restart', 'Mine', 'mine');
    check(!mine.dom.ids.some((id) => mine.items.find((i) => i.id === id).owner === 'agent') && mine.dom.ids.includes('i2') && mine.dom.ids.includes('i3'), 'Mine shows no agent-only step', mine.dom.ids);
    await sleep(800);
    const settingsFile = findFile(dataDir, 'settings.json');
    const stored = settingsFile ? JSON.parse(readFileSync(settingsFile, 'utf8')) : null;
    check(stored?.checklistView === 'mine', 'settings.json holds checklistView "mine"', stored);

    // 6. Restart on the same data: Mine is still the chosen tab.
    cdp.close();
    await stopLauncher(app.child);
    await sleep(2000);
    app = await launch('app2.log');
    cdp = app.cdp;
    await cdp.waitFor(`!!document.querySelector('[data-session-open]')`, { timeoutMs: 60_000, label: 'session row rendered after restart' });
    await cdp.click(`document.querySelector('[data-session-open]')`);
    const opened = await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 10_000, label: 'Checklist panel after restart' }).then(() => true, () => false);
    if (!opened) {
      await cdp.click(`Array.from(document.querySelectorAll('[role="tab"], button')).find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Checklist'))`);
      await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 15_000, label: 'Checklist panel after the tab click' });
    }
    await cdp.waitFor(`!!${SECTION}.querySelector('[role="tab"]')`, { timeoutMs: 15_000, label: 'tabs rendered after restart' });
    const afterRestart = await cdp.evaluate(`Array.from(${SECTION}.querySelectorAll('[role="tab"]')).map((t) => ({ label: t.textContent.trim(), selected: t.getAttribute('aria-selected') }))`);
    check(afterRestart.length === 4 && same(afterRestart.filter((t) => t.selected === 'true').map((t) => t.label), ['Mine']), 'after the restart Mine is the only selected tab', afterRestart);
    await cdp.waitFor(`!!${SECTION}.querySelector('[data-checklist-item]')`, { timeoutMs: 15_000, label: 'rows after restart' });
    const reopened = await listDom();
    check(same(reopened.ids, viewIds(await liveItems(), 'mine')), 'after the restart the list is the Mine steps in order', reopened.ids);
    await shot('mine-after-restart.png');
    await checkList('mine-after-restart', 'Mine', 'mine');

    // 7. The four tabs and every view at 240, 320 and 380 px.
    const fit = () =>
      cdp.evaluate(`(() => {
        const sec = ${SECTION};
        const sr = sec.getBoundingClientRect();
        const scroller = sec.querySelector(':scope > div.overflow-y-auto');
        const list = sec.querySelector('[role="tablist"]');
        const tabs = Array.from(sec.querySelectorAll('[role="tab"]'));
        const graphBox = sec.querySelector('svg')?.closest('div.overflow-x-auto') ?? null;
        const offenders = [];
        for (const el of sec.querySelectorAll('*')) {
          if (el.closest('.sr-only') || el.closest('svg')) continue;
          if (graphBox && graphBox.contains(el) && el !== graphBox) continue;
          const r = el.getBoundingClientRect();
          if (!r.width && !r.height) continue;
          const cs = getComputedStyle(el);
          const clips = ['auto', 'scroll', 'hidden'].includes(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
          if (r.right > sr.right + 0.5 || r.left < sr.left - 0.5 || (clips && el !== graphBox)) offenders.push((el.getAttribute('data-slot') ?? el.tagName) + ':' + (el.id || el.className.toString().slice(0, 40)));
        }
        const row = sec.querySelector('[data-checklist-item="i5"]');
        const text = row?.querySelector('[id$="-text"]');
        const lineHeight = text ? parseFloat(getComputedStyle(text).lineHeight) || 16 : 16;
        return {
          sectionW: Math.round(sr.width),
          scrollerOverflow: scroller ? scroller.scrollWidth - scroller.clientWidth : null,
          tabs: tabs.map((t) => { const r = t.getBoundingClientRect(); return { label: t.textContent.trim(), inside: r.left >= sr.left - 0.5 && r.right <= sr.right + 0.5, clipped: t.scrollWidth > t.clientWidth + 1, w: Math.round(r.width) }; }),
          tabListOverflow: list ? list.scrollWidth - list.clientWidth : null,
          offenders: offenders.slice(0, 8),
          graphScroll: graphBox ? [graphBox.scrollWidth, graphBox.clientWidth] : null,
          longRow: row ? { rowOverflow: row.scrollWidth - row.clientWidth, textInside: text ? text.getBoundingClientRect().right <= row.getBoundingClientRect().right + 0.5 : null, lines: text ? Math.round(text.getBoundingClientRect().height / lineHeight) : null } : null
        };
      })()`);
    const setWidthViaMenu = async (label) => {
      await rightClick(cdp, `document.querySelector('[role="separator"][aria-label^="Resize right pane"]')`);
      const item = `Array.from(document.querySelectorAll('[role="menuitem"],[role="menuitemradio"]')).find((el) => el.textContent.includes(${JSON.stringify(label)}))`;
      await cdp.waitFor(`!!${item}`, { timeoutMs: 10_000, label: `width menu ${label}` });
      await cdp.click(item);
      await sleep(700);
    };
    const setWidthByDrag = async (target) => {
      const sep = `document.querySelector('[role="separator"][aria-label^="Resize right pane"]')`;
      for (let attempt = 0; attempt < 4 && Math.abs((await paneWidth()) - target) > 2; attempt++) {
        const w = await paneWidth();
        const c = await cdp.evaluate(`(() => { const r = ${sep}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        await drag(cdp, c, { x: c.x - (target - w), y: c.y });
      }
    };
    for (const [width, setter] of [[240, () => setWidthViaMenu('Narrow')], [320, () => setWidthViaMenu('Default')], [380, () => setWidthByDrag(380)]]) {
      await setter();
      const actual = await paneWidth();
      check(Math.abs(actual - width) <= 2, `right pane is ${width}px wide`, actual);
      for (const [label, view] of TABS) {
        await showView(label);
        const probe = await fit();
        await shot(`w${width}-${view}.png`);
        check((probe.scrollerOverflow ?? 0) <= 1 && probe.offenders.length === 0, `${width}px ${label}: nothing clipped, no sideways scroll`, probe);
        check(probe.tabs.length === 4 && same(probe.tabs.map((t) => t.label), TABS.map(([l]) => l)) && probe.tabs.every((t) => t.inside && !t.clipped) && (probe.tabListOverflow ?? 0) <= 1, `${width}px ${label}: the four tabs To do, Mine, All, Graph fit unclipped`, probe.tabs);
        if (view === 'graph') {
          log(`${width}px graph: the drawing scrolls inside its own box (observation)`, probe.graphScroll);
          await checkGraph(`w${width}-graph-marker`);
          continue;
        }
        const items = await liveItems();
        const dom = await listDom();
        const nextId = expectedNext(items);
        check(same(dom.badges, nextId && viewIds(items, view).includes(nextId) ? [nextId] : []) && dom.avatars.every((a) => a && a.box > 0), `${width}px ${label}: avatars visible on every row and the Next badge is where it belongs`, { badges: dom.badges, nextId, boxes: dom.avatars.map((a) => a?.box) });
        if (dom.ids.includes('i5')) check(probe.longRow?.textInside === true && probe.longRow.rowOverflow <= 1 && probe.longRow.lines >= 2, `${width}px ${label}: the long step wraps inside its row`, probe.longRow);
      }
    }
    // The default width again for the last step.
    await setWidthViaMenu('Default');

    // 8. Tick every step with real clicks under All: once none is left, no badge and no graph marker.
    await showView('All');
    for (const id of viewIds(await liveItems(), 'all')) {
      if ((await liveItems()).find((i) => i.id === id).status === 'complete') continue;
      await cdp.click(boxSel(id));
      await cdp.waitFor(`${rowSel(id)}?.getAttribute('data-status') === 'complete' || ${rowSel(id)}?.querySelector('[role="checkbox"]')?.getAttribute('aria-checked') === 'true'`, { timeoutMs: 10_000, label: `#${id} ticked` });
      await sleep(300);
    }
    check((await liveItems()).every((i) => i.status === 'complete'), 'every step is complete after the real ticks', await liveItems());
    check(expectedNext(await liveItems()) === null, 'with every step complete there is no Next step', expectedNext(await liveItems()));
    await checkList('done-all', 'All', 'all');
    await checkGraph('done-graph');
    cdp.close();
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    log('exception', String(err?.stack ?? err));
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    const verdict = failures.length ? 'FAILED' : 'PASSED';
    writeFileSync(path.join(EVIDENCE, 'transcript.json'), JSON.stringify({ verdict, failures, transcript }, null, 2));
    console.log(transcript.map((t) => `${t.step}${t.value === null || t.value === undefined ? '' : ` :: ${JSON.stringify(t.value)}`}`).join('\n'));
    console.log(`\nverify-2642: ${verdict}`);
    if (app?.targetPid) console.log(`launched pid: ${app.targetPid}`);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

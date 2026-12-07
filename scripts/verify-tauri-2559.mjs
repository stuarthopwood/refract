#!/usr/bin/env node
// Live CDP check for #2559 (Checklist dependency order, step numbers, "Can run in parallel" brackets; T1706).
// A fake omp replays `refract_checklist` host_tool_call frames (the agent); the developer side is real CDP input on the panel.
// Covers: the demo checklist (#i5 waits on #i7; #i5 and #i6 wait on #i3 and #i4) in To do, All and Graph (order, numbers, bracket
// and its group name, read from the DOM and the accessibility tree); a real-click tick; an agent dependency edit that reorders a
// focused row; the stored file and the agent's read-back keeping creation order; 240, 320 and 380 px with a long step; a flat checklist.
// Usage: REFRACT_2559_ROOT=<task folder> REFRACT_2559_EXE=<private exe copy> node scripts/verify-tauri-2559.mjs

import { mkdirSync, writeFileSync, appendFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate, getAccessibleName, rightClick } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2559_ROOT;
const EXE = process.env.REFRACT_2559_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2559_ROOT and REFRACT_2559_EXE');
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
const groupName = (ids) => `Can run in parallel: ${ids.map((id) => `#${id}`).join(', ')}`;

/** Independent of the app's helper on purpose: layers are the longest path from a root over the whole list, order is (layer, creation index). */
function expectedView(items, view) {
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
  const shown = items
    .map((item, index) => ({ id: item.id, index, layer: layerOf(item.id) }))
    .sort((a, b) => a.layer - b.layer || a.index - b.index)
    .filter((entry) => view === 'all' || byId.get(entry.id).status !== 'complete');
  const groups = [];
  for (const entry of shown) {
    const last = groups.at(-1);
    if (last && last.layer === entry.layer) last.ids.push(entry.id);
    else groups.push({ layer: entry.layer, ids: [entry.id] });
  }
  const wired = items.some((item) => (item.dependsOn ?? []).some((parent) => byId.has(parent)));
  // A checklist with no dependency has no layers to share, so no run is a group.
  return { ids: shown.map((entry) => entry.id), groups: wired ? groups.filter((g) => g.ids.length > 1).map((g) => g.ids) : [] };
}

/** Role and name of the accessibility subtree under `selector`, keeping the nodes a screen reader announces as structure. */
async function axOutline(cdp, selector) {
  await cdp.send('Accessibility.enable');
  await cdp.send('DOM.enable');
  const { result } = await cdp.send('Runtime.evaluate', { expression: selector, returnByValue: false });
  if (!result.objectId) return [];
  const { node } = await cdp.send('DOM.describeNode', { objectId: result.objectId });
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const start = nodes.find((n) => n.backendDOMNodeId === node.backendNodeId);
  const keep = new Set(['list', 'listitem', 'group', 'checkbox', 'tab', 'tablist', 'region', 'status', 'heading']);
  const lines = [];
  const walk = (n, depth) => {
    const role = n.role?.value;
    const shown = !n.ignored && keep.has(role);
    if (shown) lines.push({ depth, role, name: n.name?.value ?? '' });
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

function findItemIds(node) {
  if (Array.isArray(node)) {
    if (node.length > 0 && node.every((x) => x && typeof x.id === 'string' && /^i\d+$/.test(x.id) && typeof x.text === 'string')) return node;
    for (const child of node) {
      const hit = findItemIds(child);
      if (hit) return hit;
    }
  } else if (node && typeof node === 'object') {
    for (const child of Object.values(node)) {
      const hit = findItemIds(child);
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

// Under the 200-byte step cap (`CHECKLIST_CAPS.maxTextBytes`) and still long, with a long hyphenated token.
const LONG_STEP = 'Run the full regression suite on staging and confirm supercalifragilistic-migration-2026-12-05-rollback-snapshot-verification completes without data loss, then tag the release candidate';

async function main() {
  const dataDir = path.join(ROOT, 'data');
  const recordFile = path.join(ROOT, 'fake', 'host-tools.jsonl');
  const callsFile = path.join(ROOT, 'fake', 'host-calls.jsonl');
  writeFileSync(recordFile, '');
  writeFileSync(callsFile, '');
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2559');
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
  const pidOfNewestSession = async () => {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const hit = records().find((r) => r.frame.type === 'set_host_tools');
      if (hit) return hit.pid;
      await sleep(200);
    }
    throw new Error('omp never registered host tools');
  };

  let app;
  try {
    const port = await getFreePort();
    app = await launchBuiltExeWithEnv(launcherExe, EXE, { port, dataDir, importSourceDir: path.join(ROOT, 'import'), pathPrepend: shimDir, logFile: path.join(ROOT, 'app.log'), extraEnv: env });
    const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
    try {
      assertExeMatchesProcess(app.targetPid, EXE, exeSha);
      check(true, 'the running process is the exe copy this run hashed', { pid: app.targetPid, exeSha });
    } catch (err) {
      check(false, 'the running process is the exe copy this run hashed', String(err));
    }
    await cdp.waitFor(`!!window.refract?.checklist`, { timeoutMs: 30_000, label: 'bridge mounted' });
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    await addRepository(cdp, repoDir);
    // A new Project asks to be trusted before its first Session starts; decline, which still starts the Session and keeps the scratch data free of a trust record.
    const rowCount = `(Array.from(document.querySelectorAll('[data-repository-id]')).find((el) => el.textContent.includes(${JSON.stringify(repoName)}))?.querySelectorAll('li').length ?? 0)`;
    const rowsBefore = await cdp.evaluate(rowCount);
    await clickQuickCreate(cdp, repoName);
    const declineTrust = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${declineTrust}`, { timeoutMs: 15_000, label: 'trust prompt shown' });
    await cdp.click(declineTrust);
    await cdp.waitFor(`(() => { const msg = document.querySelector('[aria-label="Message"]'); return ${rowCount} > ${rowsBefore} && !!msg && !msg.disabled; })()`, { timeoutMs: 60_000, label: 'Session row added and composer enabled' });
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');
    const pid = await pidOfNewestSession();
    const sid = session.id;

    const live = async () => (await cdp.evaluate(`window.refract.checklist.get(${JSON.stringify(sid)})`)).value;
    const liveItems = async () => (await live()).checklist.items;
    const rowSel = (id) => `document.querySelector('[data-checklist-item=${JSON.stringify(id)}]')`;
    const boxSel = (id) => `${rowSel(id)}?.querySelector('[role="checkbox"]')`;
    const shot = (name) => cdp.screenshot(path.join(EVIDENCE, name));

    const showView = async (label) => {
      await cdp.click(`Array.from(document.querySelectorAll('section[aria-label="Checklist"] [role="tab"]')).find((t) => t.textContent.trim() === ${JSON.stringify(label)})`);
      await cdp.waitFor(`Array.from(document.querySelectorAll('section[aria-label="Checklist"] [role="tab"]')).find((t) => t.textContent.trim() === ${JSON.stringify(label)})?.getAttribute('aria-selected') === 'true'`, { timeoutMs: 10_000, label: `${label} tab selected` });
      const ready = label === 'Graph' ? `!!${SECTION}.querySelector('svg') || ${SECTION}.innerText.includes('No dependencies yet.')` : `!!${SECTION}.querySelector('[data-checklist-item]')`;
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
          tops: rows.map((r) => Math.round(r.getBoundingClientRect().top)),
          numbers: rows.map((r) => r.querySelector('[id$="-number"]')?.textContent ?? null),
          brackets: Array.from(sec.querySelectorAll('[data-slot="parallel-bracket"]')).map((b) => ({
            role: b.getAttribute('role'),
            label: b.getAttribute('aria-label'),
            words: b.querySelector(':scope > p')?.innerText ?? null,
            ids: Array.from(b.querySelectorAll('[data-checklist-item]')).map((r) => r.getAttribute('data-checklist-item')),
            tabStop: b.hasAttribute('tabindex')
          }))
        };
      })()`);

    // List views: dependency order, a number on every row, brackets with their group name, in the DOM and the accessibility tree.
    const checkList = async (tag, label, view, literal) => {
      await showView(label);
      const items = await liveItems();
      const want = expectedView(items, view);
      const dom = await listDom();
      const outline = await axOutline(cdp, SECTION);
      writeFileSync(path.join(EVIDENCE, `ax-${tag}.txt`), outline.map((l) => `${'  '.repeat(l.depth)}${l.role} "${l.name}"`).join('\n'));
      await shot(`${tag}.png`);
      check(same(dom.ids, want.ids), `${tag}: rows are in dependency order`, { dom: dom.ids, want: want.ids });
      if (literal) check(same(dom.ids, literal.ids) && same(want.groups, literal.groups), `${tag}: matches the demo order and groups`, { dom: dom.ids, groups: want.groups, literal });
      check(dom.tops.every((t, i) => i === 0 || t > dom.tops[i - 1]), `${tag}: DOM order is visual order`, dom.tops);
      check(same(dom.numbers, dom.ids.map((id) => `#${id}`)), `${tag}: every row shows its #iN number`, dom.numbers);
      check(
        same(dom.brackets.map((b) => b.ids), want.groups) &&
          dom.brackets.every((b) => b.role === 'group' && b.label === groupName(b.ids) && b.words?.includes('Can run in parallel') && !b.tabStop),
        `${tag}: brackets are the expected groups, role group, named by their ids, visible words, not a tab stop`,
        dom.brackets
      );
      const axGroups = outline.filter((l) => l.role === 'group').map((l) => l.name);
      check(same(axGroups, want.groups.map(groupName)), `${tag}: the accessibility tree has the same groups with the same names`, axGroups);
      const axBoxes = outline.filter((l) => l.role === 'checkbox');
      const textById = new Map(items.map((i) => [i.id, i.text]));
      check(
        same(axBoxes.length, dom.ids.length) && axBoxes.every((b, i) => b.name === `#${dom.ids[i]} ${textById.get(dom.ids[i])}`),
        `${tag}: each checkbox name is its number then its text, in list order`,
        axBoxes.map((b) => b.name)
      );
      check(dom.brackets.length > 0 || want.groups.length === 0, `${tag}: story marker: a bracket is on screen when the checklist has a parallel group`, dom.brackets.length);
      return { dom, want, outline };
    };

    const checkGraph = async (tag, items) => {
      await showView('Graph');
      const probe = await cdp.evaluate(`(() => {
        const sec = ${SECTION};
        return {
          lines: Array.from(sec.querySelectorAll('ul > li')).map((li) => li.textContent.trim()),
          brackets: Array.from(sec.querySelectorAll('[data-slot="parallel-bracket"]')).map((b) => b.getAttribute('aria-hidden')),
          nodes: Array.from(sec.querySelectorAll('button[aria-label^="Open #"]')).map((b) => b.getAttribute('aria-label')),
          empty: sec.innerText.includes('No dependencies yet.')
        };
      })()`);
      const outline = await axOutline(cdp, SECTION);
      writeFileSync(path.join(EVIDENCE, `ax-${tag}.txt`), outline.map((l) => `${'  '.repeat(l.depth)}${l.role} "${l.name}"`).join('\n'));
      await shot(`${tag}.png`);
      const groups = expectedView(items, 'all').groups;
      if (groups.length === 0) {
        check(probe.empty && probe.brackets.length === 0, `${tag}: a checklist with no dependencies shows no graph and no bracket`, probe);
        return;
      }
      check(groups.every((ids) => probe.lines.includes(groupName(ids))), `${tag}: the text alternative names each parallel group`, { lines: probe.lines, groups: groups.map(groupName) });
      check(probe.brackets.length === groups.length, `${tag}: the graph draws one bracket per group`, probe.brackets);
      check(probe.nodes.length === items.length, `${tag}: every step is a node`, probe.nodes);
      log(`${tag}: graph bracket hidden state and AX groups (observation)`, { ariaHidden: probe.brackets, axGroups: outline.filter((l) => l.role === 'group').map((l) => l.name) });
    };

    // 1. The demo checklist. Created flat (a step cannot depend on a later one at create), then wired with edits.
    await cdp.click(`document.querySelector('[aria-label="Message"]')`);
    const created = await call(
      {
        action: 'create',
        requestId: 'live-2559-demo',
        title: 'Release 2559',
        items: [
          { text: 'Write the migration', owner: 'either' },
          { text: 'Review the diff', owner: 'either' },
          { text: 'Run the tests', owner: 'either' },
          { text: 'Lint the change', owner: 'either' },
          { text: 'Tag the release', owner: 'either' },
          { text: 'Write the changelog', owner: 'either' },
          { text: 'Fetch the signing key', owner: 'either' }
        ]
      },
      pid
    );
    const ids = created.body.addedIds ?? created.body.createdIds ?? created.body.ids;
    check(!created.isError && same(ids, ['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7']), 'agent created the demo checklist with ids i1 to i7', created.body);
    await cdp.waitFor(`!!${SECTION} && !!${rowSel('i1')}`, { timeoutMs: 15_000, label: 'panel opened with rows' });
    const flatBefore = await listDom();
    check(same(flatBefore.ids, ids) && flatBefore.brackets.length === 0, 'before any dependency the list keeps creation order and shows no bracket', flatBefore);
    const wired = await call(
      {
        action: 'update',
        baseRev: created.body.seenRev,
        ops: [
          { op: 'edit', id: 'i2', dependsOn: ['i1'] },
          { op: 'edit', id: 'i3', dependsOn: ['i2'] },
          { op: 'edit', id: 'i4', dependsOn: ['i2'] },
          { op: 'edit', id: 'i5', dependsOn: ['i3', 'i4', 'i7'] },
          { op: 'edit', id: 'i6', dependsOn: ['i3', 'i4'] }
        ]
      },
      pid
    );
    check(!wired.isError && wired.body.error === undefined, 'agent wired the dependencies', wired.body);
    await cdp.waitFor(`!!${SECTION}.querySelector('[data-slot="parallel-bracket"]')`, { timeoutMs: 15_000, label: 'brackets appear once dependencies exist' });
    log('pane width at demo time', await paneWidth());

    const DEMO = { ids: ['i1', 'i7', 'i2', 'i3', 'i4', 'i5', 'i6'], groups: [['i1', 'i7'], ['i3', 'i4'], ['i5', 'i6']] };
    await checkList('demo-todo', 'To do', 'todo', DEMO);
    await checkList('demo-all', 'All', 'all', DEMO);
    await checkGraph('demo-graph', await liveItems());
    const afterWire = await liveItems();
    check(same(afterWire.map((i) => i.id), ids), 'the stored items stay in creation order after the dependencies were set', afterWire.map((i) => i.id));

    // 2. A real click ticks #i1; its layer is read over the whole checklist, so #i7 stays above #i2 and the [i1, i7] bracket shrinks to a run of one.
    await showView('To do');
    await cdp.click(boxSel('i1'));
    await cdp.waitFor(`!${rowSel('i1')}`, { timeoutMs: 15_000, label: 'ticked step leaves To do' });
    const ticked = (await liveItems()).find((i) => i.id === 'i1');
    check(ticked.status === 'complete' && ticked.completedBy === 'developer', 'store: the tick completed #i1 by the developer', ticked);
    await checkList('ticked-todo', 'To do', 'todo', { ids: ['i7', 'i2', 'i3', 'i4', 'i5', 'i6'], groups: [['i3', 'i4'], ['i5', 'i6']] });
    const tickedAll = await checkList('ticked-all', 'All', 'all', DEMO);
    const completeRow = await cdp.evaluate(`(() => { const r = ${rowSel('i1')}; const b = r.querySelector('[role="checkbox"]'); return { checked: b.getAttribute('aria-checked'), text: r.innerText }; })()`);
    check(completeRow.checked === 'true' && /Completed by you/.test(completeRow.text) && tickedAll.dom.ids[0] === 'i1', 'All keeps the complete step in its place, checked, with its number and "Completed by you"', completeRow);

    // 3. An agent dependency edit reorders a focused row (#i3 now waits on #i4): the row moves, its focus stays.
    await showView('To do');
    await cdp.evaluate(`${boxSel('i3')}.focus(); 1`);
    const focusedBefore = await cdp.evaluate(`document.activeElement?.closest('[data-checklist-item]')?.getAttribute('data-checklist-item') ?? null`);
    check(focusedBefore === 'i3' && (await cdp.evaluate(`document.activeElement?.getAttribute('role')`)) === 'checkbox', '#i3 tick holds keyboard focus before the edit', focusedBefore);
    const liveBefore = await cdp.evaluate(`document.querySelector('section[aria-label="Checklist"] [role="status"]')?.innerText ?? null`);
    const orderBefore = (await listDom()).ids;
    const got = await call({ action: 'get', full: true }, pid);
    const reorder = await call({ action: 'update', baseRev: got.body.seenRev, ops: [{ op: 'edit', id: 'i3', dependsOn: ['i2', 'i4'] }] }, pid);
    check(!reorder.isError && reorder.body.error === undefined, 'agent edit accepted: #i3 now waits on #i2 and #i4', reorder.body);
    const reordered = expectedView(await liveItems(), 'todo');
    await cdp.waitFor(`JSON.stringify(Array.from(${SECTION}.querySelectorAll('[data-checklist-item]')).map((r) => r.getAttribute('data-checklist-item'))) === ${JSON.stringify(JSON.stringify(reordered.ids))}`, { timeoutMs: 15_000, label: 'list reordered' });
    await sleep(600);
    const focusedAfter = await cdp.evaluate(`({ row: document.activeElement?.closest('[data-checklist-item]')?.getAttribute('data-checklist-item') ?? null, role: document.activeElement?.getAttribute('role') ?? null })`);
    const liveAfter = await cdp.evaluate(`document.querySelector('section[aria-label="Checklist"] [role="status"]')?.innerText ?? null`);
    check(!same(orderBefore, reordered.ids) && reordered.ids.indexOf('i3') > reordered.ids.indexOf('i4'), '#i3 moved below #i4 in the list', { orderBefore, orderAfter: reordered.ids });
    check(focusedAfter.row === 'i3' && focusedAfter.role === 'checkbox', 'the reordered row keeps keyboard focus', focusedAfter);
    log('live region before and after the reorder (the move itself must not be announced)', { liveBefore, liveAfter });
    check(!/mov|reorder|below|above/i.test(liveAfter ?? ''), 'the live region does not announce the move', liveAfter);
    await checkList('reordered-todo', 'To do', 'todo', null);
    await checkList('reordered-all', 'All', 'all', null);
    await checkGraph('reordered-graph', await liveItems());

    // 4. The stored file and the agent's read-back keep creation order; no Rust, IPC or file-version change.
    const readBack = await call({ action: 'get', full: true }, pid);
    check(same((readBack.body.items ?? []).map((i) => i.id), ids), "the agent's refract_checklist read-back lists the steps in stored (creation) order", (readBack.body.items ?? []).map((i) => i.id));
    await sleep(500);
    const file = findFile(dataDir, `${sid}.json`);
    check(file !== null, 'the checklist file for the Session exists in the scratch data dir', file);
    if (file) {
      const stored = JSON.parse(readFileSync(file, 'utf8'));
      const storedItems = findItemIds(stored) ?? [];
      check(stored.version === 2, 'FILE_VERSION stays 2 on disk', stored.version);
      check(same(storedItems.map((i) => i.id), ids), 'the file holds the steps in creation order', storedItems.map((i) => i.id));
      check(same(storedItems.find((i) => i.id === 'i3')?.dependsOn, ['i2', 'i4']) && storedItems.every((i) => !('layer' in i) && !('order' in i)), 'the file stores the edited dependsOn and no layer or order field', storedItems.find((i) => i.id === 'i3'));
    }
    try {
      const changed = execFileSync('git', ['-C', REPO_ROOT, 'diff', '--name-only', 'origin/main...HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean);
      const touched = changed.filter((f) => f.startsWith('src-tauri/'));
      check(touched.length === 0, 'no Rust file changed against origin/main on this branch', { changedCount: changed.length, touched });
    } catch (err) {
      check(false, 'could not read the branch diff for the no-Rust-change check', String(err));
    }

    // 5. 240, 320 and 380 px with a long step: no clipping, no sideways scroll, the long text wraps inside its row.
    const added = await call({ action: 'update', baseRev: (await call({ action: 'get', full: true }, pid)).body.seenRev, requestId: 'live-2559-long', ops: [{ op: 'add', item: { text: LONG_STEP, owner: 'either' } }] }, pid);
    check(!added.isError && added.body.error === undefined, 'agent added the long step', added.body);
    await showView('To do');
    await cdp.waitFor(`!!${rowSel('i8')}`, { timeoutMs: 15_000, label: 'long step row' });
    const fit = () =>
      cdp.evaluate(`(() => {
        const sec = ${SECTION};
        const sr = sec.getBoundingClientRect();
        const scroller = sec.querySelector(':scope > div.overflow-y-auto');
        const wrap = sec.querySelector('[role="tablist"]')?.parentElement;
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
        const row = sec.querySelector('[data-checklist-item="i8"]');
        const text = row?.querySelector('[id$="-text"]');
        const lineHeight = text ? parseFloat(getComputedStyle(text).lineHeight) || 16 : 16;
        return {
          sectionW: Math.round(sr.width),
          scrollerOverflow: scroller ? scroller.scrollWidth - scroller.clientWidth : null,
          tabsFit: wrap ? wrap.scrollWidth <= wrap.clientWidth + 1 : null,
          graphScroll: graphBox ? [graphBox.scrollWidth, graphBox.clientWidth] : null,
          offenders: offenders.slice(0, 8),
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
      for (const [label, view] of [['To do', 'todo'], ['All', 'all'], ['Graph', 'graph']]) {
        await showView(label);
        const probe = await fit();
        await shot(`w${width}-${view}.png`);
        const sideways = (probe.scrollerOverflow ?? 0) <= 1;
        check(sideways && probe.offenders.length === 0 && probe.tabsFit !== false, `${width}px ${label}: nothing clipped, no sideways scroll, all tabs fit`, probe);
        if (view !== 'graph') check(probe.longRow !== null && probe.longRow.textInside === true && probe.longRow.rowOverflow <= 1 && probe.longRow.lines >= 2, `${width}px ${label}: the long step wraps inside its row`, probe.longRow);
        if (view === 'graph') log(`${width}px graph: the drawing scrolls inside its own box (observation)`, probe.graphScroll);
        if (view !== 'graph') {
          const dom = await listDom();
          check(dom.brackets.length > 0 && dom.brackets.every((b) => b.words?.includes('Can run in parallel')) && dom.numbers.every((t) => /^#i\d+$/.test(t ?? '')), `${width}px ${label}: bracket words and every number are present`, { brackets: dom.brackets.length, numbers: dom.numbers });
        }
      }
    }

    // 6. A flat checklist: creation order, numbers, no bracket, no graph.
    const flat = await call(
      { action: 'create', requestId: 'live-2559-flat', title: 'Flat plan', replace: true, items: [{ text: 'First flat step', owner: 'either' }, { text: 'Second flat step', owner: 'either' }, { text: 'Third flat step', owner: 'either' }, { text: 'Fourth flat step', owner: 'either' }] },
      pid
    );
    check(!flat.isError && flat.body.error === undefined, 'agent replaced the checklist with a flat one', flat.body);
    await showView('To do');
    await cdp.waitFor(`${SECTION}.innerText.includes('Flat plan') && !!${rowSel('i4')}`, { timeoutMs: 15_000, label: 'flat checklist rendered' });
    for (const [label, view] of [['To do', 'todo'], ['All', 'all']]) await checkList(`flat-${view}`, label, view, { ids: ['i1', 'i2', 'i3', 'i4'], groups: [] });
    await checkGraph('flat-graph', await liveItems());
    const flatText = await cdp.evaluate(`${SECTION}.innerText`);
    check(!flatText.includes('Can run in parallel'), 'a checklist with no dependencies never says "Can run in parallel"', flatText.slice(0, 200));
    cdp.close();
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    log('exception', String(err?.stack ?? err));
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    const verdict = failures.length ? 'FAILED' : 'PASSED';
    writeFileSync(path.join(EVIDENCE, 'transcript.json'), JSON.stringify({ verdict, failures, transcript }, null, 2));
    console.log(transcript.map((t) => `${t.step}${t.value === null || t.value === undefined ? '' : ` :: ${JSON.stringify(t.value)}`}`).join('\n'));
    console.log(`\nverify-2559: ${verdict}`);
    if (app?.targetPid) console.log(`launched pid: ${app.targetPid}`);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

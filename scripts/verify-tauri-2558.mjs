#!/usr/bin/env node
// Live CDP check for #2558 (Checklist Graph polish: highlight on hover and focus, node states, step cards, parallel boxes; T1912).
// A fake omp replays `refract_checklist` host_tool_call frames (the agent); the developer side is real CDP pointer input and element focus.
// Covers: hover and focus on #i3 (lit ids, edge widths, dimmed rest), pointer leave with focus inside, each node's name, icon and tooltip,
// the cards with their waits-on lines and the Other steps card, opening a row from a card id, the parallel pair in the list, the box
// and the card, 240/320/380 px with a long step, the real registry.json mtime, and screenshots in four themes plus forced colours.
// Usage: REFRACT_2558_ROOT=<task folder> REFRACT_2558_EXE=<private exe copy> node scripts/verify-tauri-2558.mjs

import { mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile, switchTheme } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate, rightClick } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2558_ROOT;
const EXE = process.env.REFRACT_2558_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2558_ROOT and REFRACT_2558_EXE');
const SHOTS = path.join(ROOT, 'shots');
for (const d of ['data', 'import', 'shim', 'launcher', 'repo', 'fake', 'shots']) mkdirSync(path.join(ROOT, d), { recursive: true });

const findings = [];
const failures = [];
const log = (step, value) => findings.push({ step, value });
const check = (ok, what, detail) => {
  log(`${ok ? 'PASS' : 'FAIL'}: ${what}`, detail);
  if (!ok) failures.push(`${what}: ${JSON.stringify(detail)}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (a) => [...a].sort();

const SECTION = `document.querySelector('section[aria-label="Checklist"]')`;
const REAL_REGISTRY = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
const registryMtime = () => (existsSync(REAL_REGISTRY) ? statSync(REAL_REGISTRY).mtimeMs : null);
const groupName = (ids) => `Can run in parallel: ${ids.map((id) => `#${id}`).join(', ')}`;
const LONG_STEP = 'Run the full regression suite on staging and confirm supercalifragilistic-migration-2026-12-05-rollback-snapshot-verification completes without data loss, then tag the release candidate';

// The demo: #i3 and #i4 and #i7 are roots, #i5 waits on all three, #i6 on #i3 and #i4, so hovering #i3 lights #i3, #i5, #i6.
const DEMO_ITEMS = [
  { text: 'Write the migration', owner: 'either', group: 'Build' },
  { text: 'Confirm the schema name', owner: 'human', requiresValue: true, group: 'Build' },
  { text: 'Review the diff', owner: 'either', group: 'Build' },
  { text: 'Run the tests', owner: 'either', group: 'Build' },
  { text: 'Tag the release', owner: 'either', group: 'Ship' },
  { text: 'Write the changelog', owner: 'either', group: 'Ship' },
  { text: 'Fetch the signing key', owner: 'either', group: 'Ship' },
  { text: 'Ask legal about the licence', owner: 'either' }
];
// Six states: complete #i1, awaiting you #i2, open #i3, agent working #i4 (in progress while the agent runs), blocked #i5 and #i6 (waiting) and #i8 (set blocked).
// A plain in-progress node needs the agent to be idle, which this script never reaches while the session stays attached, so that case stays with the unit tests.
const STATE_WORD = { i1: 'Complete', i2: 'Waiting on you', i3: 'Open', i4: 'Agent working', i5: 'Blocked', i6: 'Blocked', i7: 'Open', i8: 'Blocked' };
const STATE_ID = { Complete: 'complete', 'Waiting on you': 'awaiting_you', Open: 'open', 'Agent working': 'agent_working', Blocked: 'blocked' };
const CHAIN_I3 = ['i3', 'i5', 'i6'];

async function drag(cdp, from, to) {
  const mouse = (type, p, extra = {}) => cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', ...extra });
  await mouse('mouseMoved', from);
  await mouse('mousePressed', from, { buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }, { buttons: 1 });
  await mouse('mouseReleased', to, { buttons: 0, clickCount: 1 });
  await sleep(500);
}

async function main() {
  const dataDir = path.join(ROOT, 'data');
  const recordFile = path.join(ROOT, 'fake', 'host-tools.jsonl');
  const callsFile = path.join(ROOT, 'fake', 'host-calls.jsonl');
  writeFileSync(recordFile, '');
  writeFileSync(callsFile, '');
  const registryBefore = registryMtime();
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2558');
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
  const head = gitHead(REPO_ROOT);
  log('provenance', { gitHead: head, exe: EXE, exeSha256: exeSha, dataDir, registryMtimeBefore: registryBefore });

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
    const pid = await pidOfNewestSession();
    const sid = session.id;
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });

    const liveItems = async () => (await cdp.evaluate(`window.refract.checklist.get(${JSON.stringify(sid)})`)).value.checklist.items;
    const shot = (name) => cdp.screenshot(path.join(SHOTS, name));
    const showView = async (label) => {
      const tab = `Array.from(document.querySelectorAll('section[aria-label="Checklist"] [role="tab"]')).find((t) => t.textContent.trim() === ${JSON.stringify(label)})`;
      await cdp.click(tab);
      await cdp.waitFor(`${tab}?.getAttribute('aria-selected') === 'true'`, { timeoutMs: 10_000, label: `${label} tab selected` });
      await cdp.waitFor(label === 'Graph' ? `!!${SECTION}.querySelector('svg')` : `!!${SECTION}.querySelector('[data-checklist-item]')`, { timeoutMs: 10_000, label: `${label} view rendered` });
      await sleep(300);
    };
    const nodeSel = (id) => `${SECTION}.querySelector('button[aria-label^="Open #${id}:"]')`;
    const nodeCentre = (id) => cdp.evaluate(`(() => { const r = ${nodeSel(id)}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const moveTo = (p) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
    const hoverNode = async (id) => { await moveTo(await nodeCentre(id)); await sleep(250); };
    // CDP Tab key events do not move WebView2 focus, so keyboard focus is driven with element.focus().
    const focusNode = async (id) => { await cdp.evaluate(`${nodeSel(id)}.focus()`); await sleep(250); };
    const blurAll = async () => { await cdp.evaluate(`document.activeElement?.blur()`); await moveTo({ x: 2, y: 2 }); await sleep(250); };
    // Radix keeps a closing tooltip mounted until the next pointer move after the pointer left (its grace area), and ignores a trigger entered
    // meanwhile; so move the pointer a second time after each jump, then wait for the old tooltip to unmount.
    const closeTips = async () => {
      await blurAll();
      await moveTo({ x: 6, y: 6 });
      await moveTo({ x: 2, y: 2 });
      await cdp.waitFor(`!document.querySelector('[data-slot="tooltip-content"]')`, { timeoutMs: 5_000, label: 'tooltips unmounted' }).catch(() => {});
    };
    const readGraph = () =>
      cdp.evaluate(`(() => {
        const sec = ${SECTION};
        const nodes = Array.from(sec.querySelectorAll('button[aria-label^="Open #"]'));
        const idOf = (b) => b.getAttribute('aria-label').match(/^Open #(i\\d+):/)[1];
        const paths = Array.from(sec.querySelectorAll('svg path[stroke]')).map((p) => ({ width: Number(p.getAttribute('stroke-width')), dim: p.getAttribute('class')?.includes('opacity-40') ?? false }));
        return {
          lit: nodes.filter((b) => b.hasAttribute('data-lit')).map(idOf),
          faded: nodes.filter((b) => b.hasAttribute('data-faded')).map(idOf),
          active: nodes.filter((b) => b.hasAttribute('data-active')).map(idOf),
          thick: paths.filter((p) => p.width === 2).length,
          dimmed: paths.filter((p) => p.dim).length,
          edges: paths.length
        };
      })()`);

    // 1. The demo checklist with group labels and a step in each reachable state.
    await cdp.click(`document.querySelector('[aria-label="Message"]')`);
    const created = await call({ action: 'create', requestId: 'live-2558-demo', title: 'Release 2558', items: DEMO_ITEMS }, pid);
    const ids = created.body.addedIds ?? created.body.createdIds ?? created.body.ids;
    check(!created.isError && same(ids, ['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7', 'i8']), 'agent created the demo checklist with group labels', created.body);
    const wired = await call(
      {
        action: 'update',
        baseRev: created.body.seenRev,
        ops: [
          { op: 'edit', id: 'i5', dependsOn: ['i3', 'i4', 'i7'] },
          { op: 'edit', id: 'i6', dependsOn: ['i3', 'i4'] },
          { op: 'setStatus', id: 'i1', status: 'complete' },
          { op: 'setStatus', id: 'i4', status: 'in_progress' },
          { op: 'setStatus', id: 'i8', status: 'blocked' }
        ]
      },
      pid
    );
    check(!wired.isError && wired.body.error === undefined, 'agent wired the dependencies and set the states', wired.body);
    await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 15_000, label: 'panel open' });
    await showView('Graph');
    await shot('graph-dark-rest.png');

    // 2. Rest: nothing lit, no edge thick or dimmed.
    await blurAll();
    const rest = await readGraph();
    check(rest.lit.length === 0 && rest.faded.length === 0 && rest.thick === 0 && rest.dimmed === 0 && rest.edges >= 4, 'no hover or focus: nothing highlighted, no edge thick or dimmed', rest);

    // 3. Hover #i3, then keyboard focus #i3: the same chain, thick edges, dimmed rest.
    await hoverNode('i3');
    const hov = await readGraph();
    await shot('graph-dark-hover-i3.png');
    check(same(sorted(hov.lit), CHAIN_I3) && same(hov.active, ['i3']), 'hover #i3: #i3, #i5 and #i6 are lit and #i3 is the active node', hov);
    check(hov.thick === 2 && hov.dimmed === hov.edges - 2 && same(sorted(hov.faded), sorted(Object.keys(STATE_WORD).filter((id) => !CHAIN_I3.includes(id)))), 'hover #i3: two edges are thick, every other edge and node is dimmed', hov);
    await blurAll();
    await focusNode('i3');
    const foc = await readGraph();
    await shot('graph-dark-focus-i3.png');
    check(same(sorted(foc.lit), CHAIN_I3) && same(foc.active, ['i3']) && foc.thick === 2 && foc.dimmed === foc.edges - 2, 'keyboard focus on #i3 lights the same chain and edges as hover', foc);

    // 4. Pointer leaves with focus inside: the chain falls back to the focused node, then nothing when focus leaves.
    await hoverNode('i4');
    const over = await readGraph();
    check(same(over.active, ['i3']) && same(sorted(over.lit), CHAIN_I3), 'hovering #i4 while #i3 is focused: focus wins, so the chain stays on #i3', over);
    await moveTo({ x: 2, y: 2 });
    await sleep(250);
    const left = await readGraph();
    check(same(sorted(left.lit), CHAIN_I3) && same(left.active, ['i3']), 'pointer leaves with focus inside: the chain stays on the focused #i3', left);
    await blurAll();
    const after = await readGraph();
    check(after.lit.length === 0 && after.dimmed === 0, 'focus and pointer both gone: nothing is dimmed', after);

    // 5. Each node's accessible name, icon and tooltip.
    const items = await liveItems();
    const next = await cdp.evaluate(`Array.from(${SECTION}.querySelectorAll('button[aria-label^="Open #"]')).filter((b) => b.textContent.includes('Next')).map((b) => b.getAttribute('aria-label'))`);
    log('node marked Next', next);
    for (const item of items) {
      const word = STATE_WORD[item.id];
      const node = await cdp.evaluate(`(() => { const b = ${nodeSel(item.id)}; return b && { label: b.getAttribute('aria-label'), icon: b.querySelector('[data-slot="node-status-icon"]')?.getAttribute('data-state'), svg: b.querySelector('svg')?.getAttribute('aria-hidden') }; })()`);
      const nameOk = node?.label === `Open #${item.id}: ${item.text}, ${word}` || node?.label === `Open #${item.id}: ${item.text}, ${word}, next`;
      check(nameOk && node.icon === STATE_ID[word] && node.svg === 'true', `node #${item.id}: name has number, text and "${word}"; icon is ${STATE_ID[word]}`, node);
      await closeTips();
      await hoverNode(item.id);
      const centre = await nodeCentre(item.id);
      await moveTo({ x: centre.x + 2, y: centre.y + 1 });
      const expected = `${item.text} (${word})`;
      const tip = await cdp
        .waitFor(`Array.from(document.querySelectorAll('[data-slot="tooltip-content"]')).some((t) => /^(delayed|instant)-open$/.test(t.getAttribute('data-state') ?? '') && t.textContent.trim().includes(${JSON.stringify(expected)}))`, { timeoutMs: 5_000, label: `tooltip for #${item.id}` })
        .then(() => true, () => false);
      const shown = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-slot="tooltip-content"]')).map((t) => ({ state: t.getAttribute('data-state'), text: t.textContent.trim() }))`);
      check(tip, `node #${item.id}: tooltip reads "${expected}"`, shown);
    }
    await blurAll();

    // 6. The cards: headings, rows in order, waits-on lines, the Other steps card; a long group stays inside its card.
    const cards = await cdp.evaluate(`Array.from(${SECTION}.querySelectorAll('[data-slot="step-card"]')).map((c) => ({
      heading: c.querySelector('h4')?.textContent ?? null,
      text: c.innerText.replace(/\\s+/g, ' '),
      rows: c.querySelectorAll('li').length,
      tabStops: Array.from(c.querySelectorAll('[tabindex]')).filter((e) => e.tabIndex >= 0 && !['BUTTON', 'A', 'INPUT'].includes(e.tagName)).length
    }))`);
    await shot('graph-dark-cards.png');
    log('cards', cards);
    check(same(cards.map((c) => c.heading), ['Build', 'Ship', 'Other steps']), 'cards: Build, Ship, then Other steps, in first-appearance order', cards.map((c) => c.heading));
    const card = (h) => cards.find((c) => c.heading === h)?.text ?? '';
    check(DEMO_ITEMS.slice(0, 4).every((i) => card('Build').includes(i.text)) && DEMO_ITEMS.slice(4, 7).every((i) => card('Ship').includes(i.text)) && card('Other steps').includes(DEMO_ITEMS[7].text), 'cards: every step is in its own group card and the unlabelled one is in Other steps', cards);
    const waitsOn = card('Ship').match(/#i5 Tag the release Waits on (.*?)(?= (?:Blocked|Open|Complete|Waiting on you|Agent working) #i\d|$)/)?.[1] ?? '';
    check(waitsOn !== '' && ['#i3', '#i4', '#i7'].every((id) => waitsOn.includes(id)), 'cards: #i5 says it waits on #i3, #i4 and #i7', waitsOn);
    check(cards.every((c) => c.tabStops === 0), 'cards add no tab stop beyond their buttons', cards.map((c) => c.tabStops));

    // 7. Open a row from a card id.
    await cdp.click(`Array.from(document.querySelectorAll('[data-slot="step-card"] button')).find((b) => /^Go to #i3/.test(b.getAttribute('aria-label') ?? ''))`);
    await cdp.waitFor(`!!document.querySelector('[data-checklist-item="i3"]')`, { timeoutMs: 10_000, label: 'row #i3 revealed' }).then(
      () => check(true, 'clicking #i3 in a card opens the #i3 row', null),
      (err) => check(false, 'clicking #i3 in a card opens the #i3 row', String(err))
    );
    await shot('graph-dark-open-row.png');

    // 8. The parallel pair: the list bracket, the graph box and the card bracket all name #i5 and #i6.
    await showView('All');
    const listPair = await cdp.evaluate(`Array.from(${SECTION}.querySelectorAll('[data-slot="parallel-bracket"]')).map((b) => ({ label: b.getAttribute('aria-label'), ids: Array.from(b.querySelectorAll('[data-checklist-item]')).map((r) => r.getAttribute('data-checklist-item')) }))`);
    check(listPair.some((b) => same(b.ids, ['i5', 'i6']) && b.label === groupName(['i5', 'i6'])), 'list: #i5 and #i6 sit in one bracket named "Can run in parallel: #i5, #i6"', listPair);
    await showView('Graph');
    const box = await cdp.evaluate(`(() => {
      const brackets = Array.from(${SECTION}.querySelectorAll('[data-slot="parallel-bracket"]'));
      const inGraph = brackets.filter((b) => b.getAttribute('aria-hidden') === 'true' && !b.closest('[data-slot="step-card"]'));
      const r5 = ${nodeSel('i5')}.getBoundingClientRect();
      const r6 = ${nodeSel('i6')}.getBoundingClientRect();
      return {
        graphBoxes: inGraph.map((b) => { const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, around56: r.left <= Math.min(r5.left, r6.left) && r.right >= Math.max(r5.right, r6.right) && r.top <= Math.min(r5.top, r6.top) && r.bottom >= Math.max(r5.bottom, r6.bottom) }; }),
        cardBrackets: Array.from(${SECTION}.querySelectorAll('[data-slot="step-card"] [data-slot="parallel-bracket"]')).map((b) => b.getAttribute('aria-label'))
      };
    })()`);
    check(box.graphBoxes.some((b) => b.around56) && box.cardBrackets.includes(groupName(['i5', 'i6'])), 'graph: a box surrounds #i5 and #i6 and the Ship card brackets the same pair', box);

    // 9. 240, 320 and 380 px with a long step: no clipping and no sideways scroll outside the drawing's own box.
    const sidAfter = await liveItems();
    const added = await call({ action: 'update', baseRev: (await call({ action: 'get', full: true }, pid)).body.seenRev, requestId: 'live-2558-long', ops: [{ op: 'add', item: { text: LONG_STEP, owner: 'either', group: 'Ship' } }] }, pid);
    check(!added.isError && added.body.error === undefined && sidAfter.length === 8, 'agent added the long step to Ship', added.body);
    const paneWidth = () => cdp.evaluate(`(() => { const s = ${SECTION}; const p = s?.closest('[data-panel]'); return Math.round((p ?? s)?.getBoundingClientRect().width ?? 0); })()`);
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
    const fit = () =>
      cdp.evaluate(`(() => {
        const sec = ${SECTION};
        const sr = sec.getBoundingClientRect();
        const scroller = sec.querySelector(':scope > div.overflow-y-auto');
        const graphBox = sec.querySelector('svg')?.closest('div.overflow-x-auto') ?? null;
        const offenders = [];
        for (const el of sec.querySelectorAll('[data-slot="step-card"] *')) {
          if (el.closest('.sr-only')) continue;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && (r.right > sr.right + 1 || r.left < sr.left - 1)) offenders.push({ tag: el.tagName, text: (el.textContent ?? '').slice(0, 40), right: Math.round(r.right), secRight: Math.round(sr.right) });
        }
        const cardLong = Array.from(sec.querySelectorAll('[data-slot="step-card"] li')).find((li) => li.textContent.includes('supercalifragilistic'));
        const lr = cardLong?.getBoundingClientRect();
        return { offenders: offenders.slice(0, 5), scrollerOverflow: scroller ? scroller.scrollWidth - scroller.clientWidth : null, graphScroll: graphBox ? graphBox.scrollWidth - graphBox.clientWidth : null, longRowInside: lr ? lr.right <= sr.right + 1 && lr.height > 24 : null };
      })()`);
    for (const [width, setter] of [[240, () => setWidthViaMenu('Narrow')], [320, () => setWidthViaMenu('Default')], [380, () => setWidthByDrag(380)]]) {
      await setter();
      const actual = await paneWidth();
      check(Math.abs(actual - width) <= 2, `right pane is ${width}px wide`, actual);
      await showView('Graph');
      const probe = await fit();
      await shot(`graph-dark-w${width}.png`);
      check(probe.offenders.length === 0 && (probe.scrollerOverflow ?? 0) <= 1 && probe.longRowInside === true, `${width}px: cards clip nothing, the panel does not scroll sideways, the long step wraps inside its card`, probe);
      log(`${width}px: the drawing scrolls inside its own box (observation)`, probe.graphScroll);
    }
    await setWidthViaMenu('Default');

    // 10. Themes and forced colours: screenshots of the hovered chain and the cards in each.
    await showView('Graph');
    for (const [id, name] of [['light', 'Light'], ['dark-high-contrast', 'Dark (high contrast)'], ['light-high-contrast', 'Light (high contrast)'], ['dark', 'Dark']]) {
      await switchTheme(cdp, id, name);
      await showView('Graph');
      await hoverNode('i3');
      const themed = await readGraph();
      check(same(sorted(themed.lit), CHAIN_I3) && themed.thick === 2, `${name}: hovering #i3 still lights the chain and two thick edges`, themed);
      await shot(`graph-${id}-hover-i3.png`);
      await blurAll();
      await shot(`graph-${id}-rest.png`);
    }
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    await sleep(500);
    await hoverNode('i3');
    const forced = await cdp.evaluate(`(() => { const b = ${nodeSel('i3')}; const s = getComputedStyle(b); return { outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, matches: matchMedia('(forced-colors: active)').matches }; })()`);
    await shot('graph-forced-colors-hover-i3.png');
    log('forced colours (observation: CDP may not emulate it in WebView2; the compiled rule is the proof otherwise)', forced);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: '' }] });
    await blurAll();

    // 11. The real registry is untouched.
    const registryAfter = registryMtime();
    check(registryAfter === registryBefore, 'the real %APPDATA%\\refract-tauri\\registry.json mtime is unchanged', { before: registryBefore, after: registryAfter });
    cdp.close();
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    log('exception', String(err?.stack ?? err));
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    const exitCode = failures.length ? 1 : 0;
    writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify({ gitHead: gitHead(REPO_ROOT), exitCode, findings, failures }, null, 2));
    console.log(findings.map((t) => `${t.step}${t.value === null || t.value === undefined ? '' : ` :: ${JSON.stringify(t.value)}`}`).join('\n'));
    console.log(`\nverify-2558: ${exitCode === 0 ? 'PASSED' : 'FAILED'}`);
    if (app?.targetPid) console.log(`launched pid: ${app.targetPid}`);
    process.exitCode = exitCode;
  }
}

main();

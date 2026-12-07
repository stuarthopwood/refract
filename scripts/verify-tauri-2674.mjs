#!/usr/bin/env node
// Live CDP check for one checklist per Session tree (#2674, T1804): quickstart "One checklist per Session tree" steps 1 to 6
// against the fake omp. A Director Session (the fake omp) starts two Managers and a plain child, then creates a list with
// assignees through the host-tool call file; each Manager and the Director call refract_checklist the same way, and the
// checks read the panels and the IPC. Unit tests only (the fake omp cannot show them): a real Staff subagent with no tool,
// the model turn that reads userChanges, and the Ended Manager label after an archive.
// Usage: REFRACT_2674_ROOT=<task folder> REFRACT_2674_EXE=<private exe copy> node scripts/verify-tauri-2674.mjs


import { mkdirSync, writeFileSync, readFileSync, appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2674_ROOT;
const EXE = process.env.REFRACT_2674_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2674_ROOT and REFRACT_2674_EXE');
const EVIDENCE = path.join(ROOT, 'evidence');
for (const d of ['data', 'import', 'shim', 'launcher', 'repo', 'fake', 'evidence']) mkdirSync(path.join(ROOT, d), { recursive: true });

const FULL_LIST = 'read,grep,glob,find,ast_grep,web_search,task,wait,todo';
const WRITE_TOOLS = ['edit', 'write', 'ast_edit', 'bash'];
const SIDE_LABEL = 'Ask without steering';
const REFUSAL = 'Managers take side questions only. Use Tell the Director to give an instruction.';

const transcript = [];
const failures = [];
let passes = 0;
const log = (step, value) => transcript.push({ step, at: new Date().toISOString(), value });
const check = (ok, what, detail) => {
  log(`${ok ? 'PASS' : 'FAIL'}: ${what}`, detail);
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`);
  if (ok) passes++;
  else failures.push(`${what}: ${JSON.stringify(detail)}`);
};

const MODE_CHIP = `document.querySelector('button[aria-label$="working mode"], button[aria-label*="working mode."]')`;
const COMPOSER = `document.querySelector('[aria-label=${JSON.stringify(SIDE_LABEL)}], [aria-label="Message"]')`;
const TELL_BUTTON = `Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Tell the Director')`;
const APPROVE = `Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Approve')`;
const toastTexts = `Array.from(document.querySelectorAll('[data-sonner-toast]')).map((t) => t.textContent)`;

async function main() {
  const dataDir = path.join(ROOT, 'data');
  const debugLog = path.join(ROOT, 'fake', 'invocations.log');
  const recordFile = path.join(ROOT, 'fake', 'host-tools.jsonl');
  const callsFile = path.join(ROOT, 'fake', 'host-calls.jsonl');
  const storeFile = path.join(ROOT, 'fake', 'config-store.json');
  const catalogFile = path.join(__dirname, 'fixtures', 'model-catalogs', 'chat-1069.json');
  for (const f of [debugLog, recordFile, callsFile]) writeFileSync(f, '');
  writeFileSync(storeFile, JSON.stringify({ modelRoles: { default: 'github-copilot/claude-fable-5' } }));
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo', 'verify-2674'), 'verify-2674');
  const repoName = path.basename(repoDir);
  const shimDir = path.join(ROOT, 'shim');
  buildOmpShim(shimDir);
  const launcherExe = buildLauncher(path.join(ROOT, 'launcher'));
  const env = {
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath,
    REFRACT_FAKE_OMP_SCENARIO: 'conversations-1861',
    REFRACT_FAKE_OMP_SERVE_ROOT: path.join(ROOT, 'fake', 'serve'),
    REFRACT_FAKE_OMP_DEBUG_LOG: debugLog,
    REFRACT_FAKE_OMP_HOST_TOOL_RECORD: recordFile,
    REFRACT_FAKE_OMP_HOST_TOOL_CALLS: callsFile,
    REFRACT_FAKE_OMP_CONFIG_STORE: storeFile,
    REFRACT_FAKE_OMP_MODEL_CATALOG: catalogFile
  };
  const exeSha = sha256OfFile(EXE);
  log('provenance', { gitHead: gitHead(REPO_ROOT), exe: EXE, exeSha256: exeSha, dataDir });

  /** Every Session launch of the fake omp: one-shot `config`/`models` calls and the readiness probe are not launches. */
  const launches = () =>
    readFileSync(debugLog, 'utf8')
      .split('\n')
      .map((l) => /^pid=(\d+) argv=(\[.*\]) cwd=/.exec(l))
      .filter(Boolean)
      .map((m) => ({ pid: Number(m[1]), argv: JSON.parse(m[2]) }))
      .filter((l) => l.argv.includes('rpc-ui') && !l.argv.includes('--no-session'));
  const toolsOf = (launch) => {
    const at = launch.argv.indexOf('--tools');
    return at < 0 ? null : launch.argv[at + 1];
  };
  const records = () => readFileSync(recordFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const hostToolNames = (pid) => {
    const frame = records().find((r) => r.pid === pid && r.frame.type === 'set_host_tools')?.frame;
    return frame ? frame.tools.map((t) => t.name) : null;
  };
  const received = (pid) =>
    readFileSync(debugLog, 'utf8')
      .split('\n')
      .filter((l) => l.startsWith(`pid=${pid} RECV `))
      .map((l) => l.slice(`pid=${pid} RECV `.length));
  const prompts = (pid) => received(pid).filter((f) => f.includes('"type":"prompt"') || f.includes('"type":"steer"') || f.includes('"type":"follow_up"'));

  let launched = await launchApp();
  let cdp = launched.cdp;
  const shot = (name) => cdp.screenshot(path.join(EVIDENCE, name));
  try {
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    await addRepository(cdp, repoDir);
    const rowCount = `(Array.from(document.querySelectorAll('[data-repository-id]')).find((el) => el.textContent.includes(${JSON.stringify(repoName)}))?.querySelectorAll('li').length ?? 0)`;
    const rowsBefore = await cdp.evaluate(rowCount);
    await clickQuickCreate(cdp, repoName);
    const declineTrust = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${declineTrust}`, { timeoutMs: 15_000, label: 'trust prompt shown' });
    await cdp.click(declineTrust);
    await cdp.waitFor(`(() => { const msg = document.querySelector('[aria-label="Message"]'); return ${rowCount} > ${rowsBefore} && !!msg && !msg.disabled; })()`, { timeoutMs: 60_000, label: 'Session row added and composer enabled' });
    const root = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, root.id, 'idle');

    const listRows = () => cdp.evaluate(`window.refract.sessions.list().then((r) => (r.ok ? r.value : []))`);
    const rowOf = async (id) => (await listRows()).find((s) => s.id === id) ?? null;
    const chatSends = () => (readFileSync(path.join(ROOT, 'app.log'), 'utf8').match(/refract_request chat\.send ->/g) ?? []).length;
    const slash = async (text) => {
      const sendsBefore = chatSends();
      await cdp.typeIntoByLabel('Message', text);
      await sleep(400);
      await cdp.pressEnter();
      await sleep(900);
      const left = await cdp.evaluate(`document.querySelector('[aria-label="Message"]')?.value ?? ''`);
      if (left.trim() !== '') await cdp.pressEnter();
      const deadline = Date.now() + 60_000;
      while (chatSends() === sendsBefore) {
        if (Date.now() > deadline) throw new Error(`${text}: chat.send never returned`);
        await sleep(250);
      }
    };
    const waitLaunches = async (count, label) => {
      const deadline = Date.now() + 90_000;
      while (launches().length < count) {
        if (Date.now() > deadline) throw new Error(`${label}: only ${launches().length} launches, wanted ${count}`);
        await sleep(300);
      }
      await sleep(500);
    };
    const waitMode = (name) => cdp.waitFor(`${MODE_CHIP}?.getAttribute('aria-label')?.startsWith(${JSON.stringify(name)})`, { timeoutMs: 60_000, label: `mode chip ${name}` });
    const openSettings = async (section) => {
      await cdp.click(`document.querySelector('[aria-label="Settings"]')`);
      await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 15_000, label: 'Settings opened' });
      await cdp.click(`Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === ${JSON.stringify(section)})`);
    };
    const closeSettings = async () => {
      await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
      await cdp.waitFor(`!!document.querySelector('[aria-label="Message"], [aria-label=${JSON.stringify(SIDE_LABEL)}]')`, { timeoutMs: 15_000, label: 'chat back' });
    };
    const TOGGLE = `document.getElementById('use-managers-toggle')`;
    const mountToggle = async () => {
      await openSettings('Sessions');
      await cdp.waitFor(`!!${TOGGLE}`, { timeoutMs: 15_000, label: 'Use Managers switch mounted' });
      await cdp.evaluate(`${TOGGLE}.scrollIntoView({ block: 'center' })`);
      await sleep(300);
    };
    const toggleState = () => cdp.evaluate(`${TOGGLE}.getAttribute('aria-checked')`);
    const useManagersSetting = async () => (await cdp.evaluate(`window.refract.settings.get()`)).value.useManagers;
    const setUseManagers = async (on) => {
      await mountToggle();
      if ((await toggleState()) !== String(on)) await cdp.click(TOGGLE);
      await cdp.waitFor(`${TOGGLE}.getAttribute('aria-checked') === ${JSON.stringify(String(on))}`, { timeoutMs: 10_000, label: `Use Managers ${on}` });
    };
    /** Opens a Session row: expands a collapsed parent that hides it, scrolls it into view (the list scrolls), clicks it, and falls back to the DOM click when the pointer click lands elsewhere. */
    const openSession = async (id) => {
      const row = `document.querySelector('[data-session-open=${JSON.stringify(id)}]')`;
      const isOpen = `${row}?.getAttribute('aria-current') === 'true'`;
      if (!(await cdp.evaluate(`!!${row}`))) {
        const parentId = (await rowOf(id))?.parentSessionId;
        const parentName = parentId ? (await rowOf(parentId))?.name : null;
        if (parentName) await cdp.evaluate(`(() => { const t = Array.from(document.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === ${JSON.stringify(`Expand ${parentName}`)}); t?.click(); })()`);
        await cdp.waitFor(`!!${row}`, { timeoutMs: 20_000, label: `Session ${id} row mounted` });
      }
      for (const attempt of ['pointer', 'dom']) {
        await cdp.evaluate(`${row}.scrollIntoView({ block: 'center' })`);
        await sleep(300);
        if (attempt === 'pointer') await cdp.click(row);
        else await cdp.evaluate(`${row}.click()`);
        if (await cdp.waitFor(isOpen, { timeoutMs: 6_000, label: `Session ${id} open (${attempt})` }).then(() => true, () => false)) {
          await sleep(400);
          return;
        }
      }
      throw new Error(`Session ${id} did not become current after a pointer click and a DOM click`);
    };
    let callN = 0;
    const post = (toolName, args, pid) => {
      const id = `hc-${++callN}`;
      appendFileSync(callsFile, `${JSON.stringify({ type: 'host_tool_call', id, toolCallId: `t-${callN}`, toolName, arguments: args, __pid: pid })}\n`);
      return id;
    };
    /** The tool result, approving any card the call raises on the way (create under the approval card). */
    const call = async (toolName, args, pid) => {
      const id = post(toolName, args, pid);
      let approved = false;
      const deadline = Date.now() + 40_000;
      while (Date.now() < deadline) {
        const hit = records().find((r) => r.frame.type === 'host_tool_result' && r.frame.id === id);
        if (hit) return { id, approved, isError: hit.frame.isError === true, body: JSON.parse(hit.frame.result.content[0].text) };
        if (!approved && (await cdp.evaluate(`!!(${APPROVE})`))) {
          approved = true;
          await sleep(300);
          await cdp.clickByText('Approve');
        }
        await sleep(200);
      }
      throw new Error(`no host_tool_result for ${toolName} (${id}) within 40s`);
    };
    const newLaunchAfter = async (knownPids, label) => {
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const fresh = launches().find((l) => !knownPids.includes(l.pid));
        if (fresh) return fresh;
        await sleep(250);
      }
      throw new Error(`${label}: no new omp launch within 60s`);
    };
    const setDraft = (text) =>
      cdp.evaluate(`(() => { const ta = ${COMPOSER}; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(ta, ${JSON.stringify(text)}); ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return ta.value; })()`);
    const draft = () => cdp.evaluate(`${COMPOSER}?.value ?? null`);
    const key = async (name, code, vk, modifiers = 0, text) => {
      await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text, unmodifiedText: text } : {}) });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, modifiers });
    };

    const SECTION = `document.querySelector('section[aria-label="Checklist"]')`;
    const rowSel = (id) => `document.querySelector('[data-checklist-item=${JSON.stringify(id)}]')`;
    const boxSel = (id) => `${rowSel(id)}?.querySelector('[role="checkbox"]')`;
    const getList = async (sid) => (await cdp.evaluate(`window.refract.checklist.get(${JSON.stringify(sid)})`)).value?.checklist ?? null;
    const ensurePanel = async () => {
      const there = await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 5_000, label: 'Checklist panel' }).then(() => true, () => false);
      if (there) return;
      await cdp.click(`Array.from(document.querySelectorAll('[role="tab"], button')).find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Checklist'))`);
      await cdp.waitFor(`!!${SECTION}`, { timeoutMs: 15_000, label: 'Checklist panel after the tab click' });
    };
    // The panel opens on To do, which hides finished steps; every check reads the All tab.
    const ALL_TAB = `Array.from(document.querySelectorAll('section[aria-label="Checklist"] [role="tab"]')).find((el) => el.textContent.trim() === 'All')`;
    const showAll = async () => {
      await cdp.waitFor(`!!${ALL_TAB}`, { timeoutMs: 15_000, label: 'All tab' });
      if ((await cdp.evaluate(`${ALL_TAB}.getAttribute('aria-selected')`)) !== 'true') await cdp.click(ALL_TAB);
      await cdp.waitFor(`${ALL_TAB}.getAttribute('aria-selected') === 'true'`, { timeoutMs: 10_000, label: 'All tab selected' });
    };
    const panelRows = () =>
      cdp.evaluate(`Array.from(document.querySelectorAll('[data-checklist-item]')).map((li) => ({
        id: li.getAttribute('data-checklist-item'),
        yours: li.querySelector('[data-slot="assigned-to-open-session"]')?.textContent.trim() ?? null,
        owner: li.querySelector('[data-slot="owner-avatar"]')?.getAttribute('aria-label') ?? null,
        checked: li.querySelector('[role="checkbox"]')?.getAttribute('aria-checked') ?? null
      }))`);
    const showPanelOf = async (id, wantRows) => {
      await openSession(id);
      await ensurePanel();
      await showAll();
      await cdp.waitFor(`document.querySelectorAll('[data-checklist-item]').length >= ${wantRows}`, { timeoutMs: 15_000, label: `panel rows for ${id}` });
      return panelRows();
    };
    const tool = (launch, args) => call('refract_checklist', args, launch.pid);
    const assignedTo = (row) => /assigned to (.+)$/.exec(row?.owner ?? '')?.[1] ?? null;
    const waitLaunchTools = async (launch) => {
      for (let i = 0; i < 160 && !hostToolNames(launch.pid); i++) await sleep(250);
    };
    const mkSession = async (directorPid, name, manager) => {
      const seenPids = launches().map((l) => l.pid);
      const made = await call('refract_create_session', { prompt: `Take ${name}.`, name, ...(manager ? { manager: true } : {}) }, directorPid);
      if (made.isError || !made.body.id) return { made };
      const launch = await newLaunchAfter(seenPids, name);
      await waitLaunchTools(launch);
      return { made, session: made.body, launch };
    };
    const ids = (items) => (items ?? []).map((i) => i.itemId ?? i.id);

    // 1. Director mode, two Managers, and a plain child (a Session in the tree that is not a Manager).
    await slash('/director');
    await waitMode('Director mode');
    const directorLaunch = launches().at(-1);
    await waitLaunchTools(directorLaunch);
    check((hostToolNames(directorLaunch.pid) ?? []).includes('refract_checklist'), 'the Director launch registers refract_checklist', { tools: hostToolNames(directorLaunch.pid) });
    const A = await mkSession(directorLaunch.pid, 'lane-a', true);
    const B = await mkSession(directorLaunch.pid, 'lane-b', true);
    check(!!A.session && !!B.session, 'the Director started two Manager Sessions (quickstart 1)', { a: A.made?.body, b: B.made?.body });
    if (!A.session || !B.session) throw new Error('no Managers to test with');
    const plain = await mkSession(directorLaunch.pid, 'helper-x', false);
    log('plain child', plain.made);
    for (const m of [A, B]) await waitForSessionStatus(cdp, m.session.id, 'idle').catch(() => {});

    // 2. The Director creates one list and assigns steps.
    const createArgs = {
      action: 'create',
      requestId: 'live-2674',
      title: 'Ship 2674',
      items: [
        { text: 'Write the A part', assignee: A.session.id },
        { text: 'Write the B part', assignee: B.session.id },
        { text: 'Tick the A part by hand', owner: 'either', assignee: A.session.id },
        { text: 'Director sign-off' }
      ]
    };
    const created = await tool(directorLaunch, createArgs);
    check(!created.isError && created.body.error === undefined, 'the Director created the checklist with assignees (SC-182)', created.body);
    let list = await getList(root.id);
    const idOf = (text) => list?.items.find((i) => i.text === text)?.id;
    const [iA, iB, iA2, iD] = ['Write the A part', 'Write the B part', 'Tick the A part by hand', 'Director sign-off'].map(idOf);
    check(list?.items.length === 4 && list.items.find((i) => i.id === iA)?.assignee === A.session.id && list.items.find((i) => i.id === iB)?.assignee === B.session.id && list.items.find((i) => i.id === iD)?.assignee === undefined, 'the stored steps carry the assignees (FR-720, FR-725)', list?.items);
    const lists = {};
    for (const [label, sid] of [['director', root.id], ['A', A.session.id], ['B', B.session.id], ...(plain.session ? [['plain', plain.session.id]] : [])]) lists[label] = await getList(sid);
    check(Object.values(lists).every((l) => l?.id === list.id && l.rev === list.rev), 'the Director, both Managers and the plain child read the same list through checklist.get (FR-720, SC-182)', Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v && { id: v.id, rev: v.rev }])));

    // 3. Each Session's own panel shows the shared list: assignee name, and Yours for the open Session's steps.
    const directorRows = await showPanelOf(root.id, 4);
    const directorNames = directorRows.map(assignedTo);
    check(directorRows.every((r) => r.yours === null) && !!directorNames[0] && !!directorNames[1] && directorNames[0] !== directorNames[1] && directorNames[2] === directorNames[0] && directorNames[3] === null && !directorNames.includes('Ended Manager'), 'the Director panel shows each step with its Manager name and no Yours (FR-725, FR-738)', directorRows);
    await shot('01-director-panel.png');
    const aRows = await showPanelOf(A.session.id, 4);
    const aYours = aRows.filter((r) => r.yours === 'Yours').map((r) => r.id);
    check(aRows.length === 4 && aYours.join() === [iA, iA2].join() && aRows.find((r) => r.id === iB)?.yours === null, "Manager A's panel shows the same four steps with Yours on its own two (SC-182, FR-738)", aRows);
    check(assignedTo(aRows.find((r) => r.id === iB)) === directorNames[1], "Manager A's panel names Manager B on B's step", aRows);
    await shot('02-manager-a-panel.png');
    const bRows = await showPanelOf(B.session.id, 4);
    check(bRows.filter((r) => r.yours === 'Yours').map((r) => r.id).join() === iB, "Manager B's panel marks only B's step Yours", bRows);
    await shot('03-manager-b-panel.png');

    // 4. A Manager finishes its own step through the tool: accepted, and the Director's panel shows it within a second.
    await showPanelOf(root.id, 4);
    const aGet = await tool(A.launch, { action: 'get' });
    check(aGet.body.error === undefined && aGet.body.role === 'manager', 'Manager A can get the shared list and is told its role (FR-726)', { role: aGet.body.role, error: aGet.body.error });
    const acceptedBefore = (await getList(root.id)).rev;
    const upd = await tool(A.launch, { action: 'update', baseRev: aGet.body.seenRev, ops: [{ op: 'setStatus', id: iA, status: 'complete' }] });
    const resultSeenAt = Date.now();
    check(upd.body.error === undefined, 'Manager A completing its own step is accepted (SC-182)', upd.body);
    const shown = await cdp.waitFor(`${boxSel(iA)}?.getAttribute('aria-checked') === 'true'`, { timeoutMs: 5_000, label: 'Director panel shows A step complete' }).then(() => true, () => false);
    const elapsed = Date.now() - resultSeenAt;
    check(shown && elapsed <= 1000, "the Director's panel shows the step complete within one second of the result (FR-730, SC-182)", { shown, elapsedMs: elapsed });
    const afterA = await getList(root.id);
    check(afterA.rev > acceptedBefore && afterA.items.find((i) => i.id === iA)?.status === 'complete', 'the stored step is complete and the list rev moved', { rev: afterA.rev, was: acceptedBefore });
    await shot('04-director-sees-a-complete.png');
    const bAfter = await showPanelOf(B.session.id, 4);
    check(bAfter.find((r) => r.id === iA)?.checked === 'true' && bAfter.find((r) => r.id === iA)?.yours === null, "Manager B's panel shows A's step complete too", bAfter);

    // 5. A Manager completing another Manager's step is refused, and nothing changes.
    const aGet2 = await tool(A.launch, { action: 'get' });
    const before = await getList(root.id);
    const foreign = await tool(A.launch, { action: 'update', baseRev: aGet2.body.seenRev, ops: [{ op: 'setStatus', id: iB, status: 'complete' }] });
    const after = await getList(root.id);
    check(foreign.body.error?.code === 'not_assignee' && JSON.stringify(ids(foreign.body.items)) === JSON.stringify([iB]), "Manager A completing Manager B's step is refused with not_assignee naming the step (FR-726, SC-183)", foreign.body);
    check(after.rev === before.rev && after.items.find((i) => i.id === iB)?.status !== 'complete', 'the refused call changed no step and not the rev (SC-183)', { before: before.rev, after: after.rev });
    const reassign = await tool(A.launch, { action: 'update', baseRev: aGet2.body.seenRev, ops: [{ op: 'assign', id: iA2, assignee: B.session.id }] });
    check(reassign.body.error?.code === 'not_assignee', 'a Manager cannot reassign a step, even its own (FR-726)', reassign.body);
    const mixed = await tool(A.launch, { action: 'update', baseRev: aGet2.body.seenRev, ops: [{ op: 'setStatus', id: iA2, status: 'in_progress' }, { op: 'setStatus', id: iB, status: 'complete' }] });
    check(mixed.body.error?.code === 'not_assignee' && (await getList(root.id)).items.find((i) => i.id === iA2)?.status !== 'in_progress', 'a batch with one foreign step is refused whole, so its own-step op does not apply (FR-726)', mixed.body);
    const mgrCreate = await tool(A.launch, { action: 'create', requestId: 'live-2674-m', title: 'Nope', items: [{ text: 'x' }] });
    check(mgrCreate.body.error?.code === 'read_only_role' || mgrCreate.body.error?.code === 'manager_cannot_create', 'a Manager cannot create a list (FR-726)', mgrCreate.body);

    // 5b. A member that is not a Manager reads only. (A real Staff subagent has no tool at all: unit-only.)
    if (plain.session) {
      const plainGet = await tool(plain.launch, { action: 'get' });
      const plainUpd = await tool(plain.launch, { action: 'update', baseRev: plainGet.body.seenRev ?? 0, ops: [{ op: 'setStatus', id: iD, status: 'complete' }] });
      check(plainGet.body.error === undefined, 'a non-Manager member of the tree can read the shared list (FR-728)', plainGet.body);
      check(plainUpd.body.error?.code === 'read_only_role' && (await getList(root.id)).items.find((i) => i.id === iD)?.status !== 'complete', 'the same member updating is refused with read_only_role and the list is unchanged (FR-728, SC-184)', plainUpd.body);
    } else {
      check(false, 'a plain child Session could be started for the read-only check', plain.made);
    }

    // 6. The developer ticks in a Manager's panel; every panel shows it; a developer edit stays in the Director's userChanges.
    const aRows2 = await showPanelOf(A.session.id, 4);
    await shot('05-manager-a-before-tick.png');
    await cdp.click(boxSel(iA2));
    const ticked = await cdp.waitFor(`${boxSel(iA2)}?.getAttribute('aria-checked') === 'true'`, { timeoutMs: 10_000, label: 'tick shown in the Manager panel' }).then(() => true, () => false);
    const tickAt = Date.now();
    check(ticked && aRows2.find((r) => r.id === iA2)?.yours === 'Yours', "the developer ticked Manager A's own step in A's panel (SC-185)", { ticked });
    await showPanelOf(root.id, 4);
    const directorSees = await cdp.waitFor(`${boxSel(iA2)}?.getAttribute('aria-checked') === 'true'`, { timeoutMs: 3_000, label: 'tick shown in the Director panel' }).then(() => true, () => false);
    check(directorSees && Date.now() - tickAt <= 1000 + 2500, "the Director's panel shows the developer's tick (SC-185)", { directorSees, sinceTickMs: Date.now() - tickAt });
    const tickStored = (await getList(root.id)).items.find((i) => i.id === iA2);
    check(tickStored?.status === 'complete', 'the tick is stored on the one shared list', tickStored);
    const bRows3 = await showPanelOf(B.session.id, 4);
    check(bRows3.find((r) => r.id === iA2)?.checked === 'true', "Manager B's panel shows the tick as well", bRows3);

    const cur = await getList(root.id);
    const edited = await cdp.evaluate(`window.refract.checklist.mutate(${JSON.stringify(A.session.id)}, ${JSON.stringify(cur.id)}, ${cur.rev}, 'live-2674-edit', { op: 'edit', id: ${JSON.stringify(iD)}, text: 'Director sign-off (edited by hand)' })`);
    check(edited.ok === true && !edited.value?.error, 'the developer edited a step through the panel IPC', edited);
    const aSees = await tool(A.launch, { action: 'get' });
    check(JSON.stringify(aSees.body.userChanges ?? null).includes(iD), "Manager A's get lists the developer's edit in userChanges (FR-731)", aSees.body.userChanges);
    const dSees = await tool(directorLaunch, { action: 'get' });
    check(JSON.stringify(dSees.body.userChanges ?? null).includes(iD), "the Director's get still lists the developer's edit after Manager A read it (FR-731, SC-186)", dSees.body.userChanges);
    check(dSees.body.role === 'director' && JSON.stringify(dSees.body.peerChanges ?? null).includes(iA), "the Director's get shows Manager A's completed step in peerChanges (FR-732)", dSees.body.peerChanges);
    const aAgain = await tool(A.launch, { action: 'get' });
    const dAgain = await tool(directorLaunch, { action: 'get' });
    check(!JSON.stringify(aAgain.body.userChanges ?? null).includes(iD) && !JSON.stringify(dAgain.body.userChanges ?? null).includes(iD), 'once each reader has read the edit, neither is told again (FR-731)', { a: aAgain.body.userChanges, d: dAgain.body.userChanges });

    // 7. Director off: Manager A's panel refetches its own list.
    await showPanelOf(A.session.id, 4);
    await shot('06-manager-a-before-director-off.png');
    // A mode change waits for a running turn (pending: true), so stop the Director's turn first, as 2673 does.
    await cdp.evaluate(`window.refract.sessions.stopAgent(${JSON.stringify(root.id)})`);
    await cdp.waitFor(`window.refract.sessions.list().then((r) => r.ok && r.value.find((s) => s.id === ${JSON.stringify(root.id)})?.status !== 'working')`, { timeoutMs: 20_000, label: 'Director turn ended' });
    const off = await cdp.evaluate(`window.refract.workingMode.set(${JSON.stringify(root.id)}, 'interactive')`);
    check(off.ok === true && off.value?.mode === 'interactive' && off.value?.pending !== true, 'the Director Session left Director mode', off);
    const rowGone = await cdp.waitFor(`document.querySelectorAll('[data-checklist-item]').length === 0`, { timeoutMs: 15_000, label: 'Manager panel emptied' }).then(() => true, () => false);
    check(rowGone, "Manager A's open panel stops showing the shared steps once the Director is off (FR-735, SC-187)", { rows: await panelRows() });
    await shot('07-manager-a-after-director-off.png');
    const aOwn = await getList(A.session.id);
    check(aOwn === null || aOwn.id !== list.id, "Manager A's checklist.get returns its own list, not the Director's (FR-735)", aOwn && { id: aOwn.id });
    const homeList = await getList(root.id);
    check(homeList?.id === list.id && homeList.items.length === 4, "the home Session keeps its list with every step", homeList && { id: homeList.id, items: homeList.items.length });
    const aToolAfter = await tool(A.launch, { action: 'get' });
    check(aToolAfter.body.error === undefined && !(aToolAfter.body.items?.length > 0), "Manager A's tool get no longer returns the Director's steps", aToolAfter.body);

    console.log('UNIT-ONLY (the fake omp cannot show them): a real Staff subagent from the task tool has no tool and reports so (tree.rs, checklist_tool_tree.test.rs); the Manager model turn that reads userChanges in its prompt; archive or delete of a Manager and the Ended Manager label (quickstart step 7, T1782).');
  } finally {
    await cdp.close?.();
    await stopLauncher(launched.child);
  }

  async function launchApp() {
    const port = await getFreePort();
    const app = await launchBuiltExeWithEnv(launcherExe, EXE, { port, dataDir, importSourceDir: path.join(ROOT, 'import'), pathPrepend: shimDir, logFile: path.join(ROOT, 'app.log'), extraEnv: env });
    const session = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
    try {
      assertExeMatchesProcess(app.targetPid, EXE, exeSha);
      check(true, 'the running process is the exe copy this run hashed', { pid: app.targetPid, exeSha });
    } catch (err) {
      check(false, 'the running process is the exe copy this run hashed', String(err));
    }
    return { ...app, cdp: session };
  }
}

let crashed = null;
try {
  await main();
} catch (err) {
  crashed = err;
  console.error(err);
  log('CRASH', String(err?.stack ?? err));
}
writeFileSync(path.join(EVIDENCE, 'transcript.json'), JSON.stringify(transcript, null, 2));
for (const [name, file] of [['invocations.log', path.join(ROOT, 'fake', 'invocations.log')], ['host-tools.jsonl', path.join(ROOT, 'fake', 'host-tools.jsonl')], ['host-calls.jsonl', path.join(ROOT, 'fake', 'host-calls.jsonl')]]) {
  if (existsSync(file)) writeFileSync(path.join(EVIDENCE, name), readFileSync(file));
}
console.log(`${passes} passed, ${failures.length} failed${crashed ? ', crashed' : ''}`);
console.log(failures.length === 0 && !crashed ? 'RESULT: PASS' : `RESULT: FAIL (${failures.length} failed${crashed ? ', crashed' : ''})`);
process.exit(failures.length === 0 && !crashed ? 0 : 1);

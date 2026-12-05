#!/usr/bin/env node
// Live CDP check for Managers (#2673, T1774): quickstart "Managers" steps 1 and 2 against the fake omp.
// A Director Session (the fake omp plays the agent) calls `refract_create_session` with `manager: true` through the
// host-tool call file, so the Manager Session, its launch and its row are made by the real Rust backend. The checks are
// the Use Managers switch (default on, off, persists across a relaunch), the Manager launch (tool list, host tools, role),
// `managers_off`, `manager_cannot_create`, `child_limit`, the Manager badge, the side-question composer, a refused slash
// command, the keyboard-reachable Tell the Director button and the Director picker hidden for a Manager.
// Not covered live (unit tests only; the fake omp cannot show them): the manager model role the Manager starts under, the Manager first-turn instruction and the Director's
// Managers-aware instruction text, `session_limit` at six live Sessions, the real side-chat answer, and a Manager's question
// card (a Manager has no `refract_ask` to raise one). Usage:
// REFRACT_2673_ROOT=<task folder> REFRACT_2673_EXE=<private exe copy> node scripts/verify-tauri-2673.mjs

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
const ROOT = process.env.REFRACT_2673_ROOT;
const EXE = process.env.REFRACT_2673_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2673_ROOT and REFRACT_2673_EXE');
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
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo', 'verify-2673'), 'verify-2673');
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

    // 1. Use Managers is on by default and the switch is in Settings > Sessions.
    await mountToggle();
    const stored = await useManagersSetting();
    check((await toggleState()) === 'true' && stored !== false, 'Use Managers is on by default in Settings > Sessions (FR-702)', { aria: await toggleState(), stored });
    const label = await cdp.evaluate(`document.getElementById('use-managers-toggle')?.closest('[id]')?.parentElement?.textContent ?? document.body.innerText`);
    check(label.includes('Use Managers'), 'the switch is labelled Use Managers', { label });
    await shot('01-use-managers-default-on.png');
    await closeSettings();

    // 2. Director mode, the role for Managers, then a Manager through the Director's host tool.
    await slash('/director');
    await waitMode('Director mode');
    const directorLaunch = launches().at(-1);
    for (let i = 0; i < 160 && !hostToolNames(directorLaunch.pid); i++) await sleep(250);
    check((hostToolNames(directorLaunch.pid) ?? []).includes('refract_create_session'), 'the Director launch registers refract_create_session', { tools: hostToolNames(directorLaunch.pid) });
    const seen = launches().map((l) => l.pid);
    const created = await call('refract_create_session', { prompt: 'Take the lane-a work and report back.', name: 'lane-a', manager: true }, directorLaunch.pid);
    check(!created.isError && !!created.body.id && created.body.parentId === root.id, 'the Director created a Manager Session nested under itself (SC-194)', created);
    const managerLaunch = await newLaunchAfter(seen, 'manager launch');
    const manager = created.body;
    await waitForSessionStatus(cdp, manager.id, 'idle').catch(() => {});
    const managerRow = await rowOf(manager.id);
    const directorRow = await rowOf(root.id);
    log('manager row', managerRow);
    check(managerRow?.manager === true && managerRow?.parentSessionId === root.id, 'the list row has manager true and the Director as parent', managerRow);
    check(!!managerRow?.branch && managerRow.branch !== directorRow?.branch && !!manager.branch, 'the Manager has its own branch and Worktree', { manager: managerRow?.branch, director: directorRow?.branch });
    check(toolsOf(managerLaunch) === FULL_LIST, 'the Manager --tools is the Director list: read tools, task, wait, todo (SC-194)', { tools: toolsOf(managerLaunch) });
    check(WRITE_TOOLS.every((t) => !(toolsOf(managerLaunch) ?? '').split(',').includes(t)), 'the Manager has no edit, write, ast_edit or bash', { tools: toolsOf(managerLaunch) });
    for (let i = 0; i < 160 && !hostToolNames(managerLaunch.pid); i++) await sleep(250);
    const managerHost = hostToolNames(managerLaunch.pid) ?? [];
    check(!managerHost.includes('refract_ask') && managerHost.includes('refract_send_session_message'), 'the Manager host tools have no refract_ask and keep refract_send_session_message (SC-194, SC-199)', { managerHost });

    // 3. A Manager cannot create; the Director's fifth Manager is child_limit.
    const nested = await call('refract_create_session', { prompt: 'make a helper', name: 'helper' }, managerLaunch.pid);
    check(nested.isError && nested.body.error?.code === 'manager_cannot_create', 'a Manager calling refract_create_session is refused with manager_cannot_create (SC-196)', nested);
    const nestedWithParent = await call('refract_create_session', { prompt: 'make a helper', name: 'helper', manager: true, parent_id: root.id }, managerLaunch.pid);
    check(nestedWithParent.isError && nestedWithParent.body.error?.code === 'manager_cannot_create', 'manager: true from a Manager is refused too (SC-196)', nestedWithParent);
    const knownPids = launches().map((l) => l.pid);
    for (const name of ['lane-b', 'lane-c', 'lane-d']) {
      const more = await call('refract_create_session', { prompt: `Take ${name}.`, name, manager: true }, directorLaunch.pid);
      if (more.isError) throw new Error(`creating ${name}: ${JSON.stringify(more)}`);
      await newLaunchAfter(knownPids, name).then((l) => knownPids.push(l.pid));
    }
    const fifth = await call('refract_create_session', { prompt: 'one too many', name: 'lane-e', manager: true }, directorLaunch.pid);
    check(fifth.isError && fifth.body.error?.code === 'child_limit', 'a Director with four Managers refuses a fifth with child_limit (SC-196)', fifth);
    const managerCount = (await listRows()).filter((s) => s.manager === true).length;
    check(managerCount === 4, 'four Manager rows exist after the fifth was refused', { managerCount });

    // 4. The Manager Session in the UI: badge, side-question composer, picker, button.
    await openSession(manager.id);
    await cdp.waitFor(`!!document.querySelector('[aria-label=${JSON.stringify(SIDE_LABEL)}]')`, { timeoutMs: 15_000, label: 'side-question composer' });
    const badges = await cdp.evaluate(`Array.from(document.querySelectorAll('*')).filter((el) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim() === 'Manager')).length`);
    check(badges >= 2, 'the Manager badge shows in the sidebar row and the chat header (SC-194, FR-717)', { badges });
    const rowText = await cdp.evaluate(`document.querySelector('[data-session-open=${JSON.stringify(manager.id)}]')?.textContent ?? ''`);
    check(rowText.includes('Manager'), 'the Manager row text carries the word Manager, not only colour or an icon', { rowText });
    const composer = await cdp.evaluate(`(() => {
      const ta = document.querySelector('[aria-label=${JSON.stringify(SIDE_LABEL)}]');
      const field = ta?.parentElement?.textContent ?? '';
      const box = ta?.closest('div.rounded-lg');
      return { hasLabel: !!ta, noMessage: !document.querySelector('[aria-label="Message"]'), field, accent: !!box?.classList.contains('border-composer-focus'), placeholder: ta?.getAttribute('placeholder') ?? '' };
    })()`);
    check(composer.hasLabel && composer.noMessage, 'the composer is named Ask without steering, not Message (SC-197)', composer);
    check(composer.field.includes(SIDE_LABEL) && !composer.field.includes('for commands') && !composer.field.includes('Markdown supported'), 'the placeholder says Ask without steering with no slash or Markdown hint (SC-197)', composer);
    check(composer.accent, 'the composer border keeps the accent colour in side-question mode (SC-197)', composer);
    await shot('02-manager-session.png');

    await cdp.click(MODE_CHIP);
    await cdp.waitFor(`document.querySelectorAll('[role="menuitemradio"]').length > 0`, { timeoutMs: 10_000, label: 'working mode menu' });
    const modeItems = await cdp.evaluate(`Array.from(document.querySelectorAll('[role="menuitemradio"]')).map((el) => el.textContent.trim())`);
    await shot('03-manager-mode-menu.png');
    await key('Escape', 'Escape', 27);
    await sleep(300);
    check(modeItems.length > 0 && !modeItems.some((t) => t.startsWith('Director')), 'the working mode picker for a Manager does not offer Director (FR-718)', { modeItems });

    // 5. A slash command is refused and sends nothing; the draft stays.
    const promptsBefore = prompts(managerLaunch.pid).length;
    await setDraft('/help');
    await sleep(400);
    const listOpen = await cdp.evaluate(`document.querySelector('[aria-label=${JSON.stringify(SIDE_LABEL)}]')?.getAttribute('aria-expanded') === 'true'`);
    check(!listOpen, 'typing a slash offers no command list in the side-question composer (SC-197)', { listOpen });
    await cdp.pressEnter();
    await cdp.waitFor(`${toastTexts}.some((t) => t.includes('Managers take side questions only'))`, { timeoutMs: 10_000, label: 'slash refusal toast' }).catch(() => {});
    const toasts = await cdp.evaluate(toastTexts);
    check(toasts.some((t) => t.includes(REFUSAL)), 'a slash command in a Manager composer is refused with the Tell the Director hint (SC-197)', { toasts });
    check((await draft()) === '/help' && prompts(managerLaunch.pid).length === promptsBefore, 'the refused slash command stays in the draft and reaches no omp', { draft: await draft(), prompts: prompts(managerLaunch.pid).length - promptsBefore });
    await shot('04-slash-refused.png');
    await setDraft('');

    // 6. A question is a side question: no new turn for the Manager.
    const question = 'Which files have you looked at so far?';
    await setDraft(question);
    await cdp.pressEnter();
    await cdp.waitFor(`(${COMPOSER})?.value === ''`, { timeoutMs: 10_000, label: 'question sent' }).catch(() => {});
    await sleep(2500);
    const questionPrompts = prompts(managerLaunch.pid).filter((f) => f.includes(question));
    check(questionPrompts.length === 0, 'a question in the Manager composer adds no turn to the Manager (SC-197)', { frames: questionPrompts });
    log('side question draft after Enter', await draft());
    await shot('05-side-question.png');

    // 7. Tell the Director: reachable from the keyboard, aria-disabled when empty, delivers to the Director.
    await setDraft('');
    const emptyState = await cdp.evaluate(`(() => { const b = ${TELL_BUTTON}; return b ? { disabled: b.getAttribute('aria-disabled'), tabindex: b.getAttribute('tabindex') } : null; })()`);
    check(!!emptyState && emptyState.disabled === 'true' && emptyState.tabindex !== '-1', 'Tell the Director is present, aria-disabled while the draft is empty, and still in the tab order (SC-198)', emptyState);
    const instruction = 'Also update the changelog for lane-a.';
    await setDraft(instruction);
    await sleep(300);
    // CDP's synthetic Tab does not drive WebView2 focus navigation, so the tab order is read from the DOM
    // (the button is the tab stop directly before the composer's textarea) and the button is focused as Shift+Tab would.
    const tabOrder = await cdp.evaluate(`(() => {
      const tabbable = Array.from(document.querySelectorAll('button, [href], input, textarea, select, [tabindex]')).filter((el) => el.tabIndex >= 0 && !el.disabled && el.getClientRects().length > 0);
      const names = tabbable.map((el) => (el.tagName === 'TEXTAREA' ? 'TEXTAREA' : el.textContent.trim() || el.getAttribute('aria-label') || el.tagName));
      const ta = tabbable.findIndex((el) => el.tagName === 'TEXTAREA' && el.getAttribute('aria-label') === ${JSON.stringify(SIDE_LABEL)});
      return { before: names[ta - 1] ?? null, textareaIndex: ta };
    })()`);
    check(tabOrder.before === 'Tell the Director', 'Tell the Director is the tab stop directly before the composer, so Shift+Tab reaches it (SC-198, keyboard)', tabOrder);
    const focused = await cdp.evaluate(`(() => { const b = ${TELL_BUTTON}; b.focus(); return document.activeElement === b ? b.textContent.trim() : document.activeElement?.tagName; })()`);
    check(focused === 'Tell the Director', 'Tell the Director takes keyboard focus (SC-198, keyboard)', { focused });
    await shot('06-tell-the-director-focus.png');
    const directorPromptsBefore = prompts(directorLaunch.pid).length;
    await key('Enter', 'Enter', 13, 0, '\r');
    await cdp.waitFor(`${toastTexts}.some((t) => t.includes('Sent to the Director'))`, { timeoutMs: 15_000, label: 'sent toast' }).catch(() => {});
    const sent = await cdp.evaluate(toastTexts);
    check(sent.some((t) => t.includes('Sent to the Director')), 'activating Tell the Director with Enter reports Sent to the Director (SC-198)', { sent });
    check((await draft()) === '', 'the draft is cleared once the Director took it', { draft: await draft() });
    let deliveredFrames = [];
    for (let i = 0; i < 40 && deliveredFrames.length === 0; i++) {
      deliveredFrames = prompts(directorLaunch.pid).slice(directorPromptsBefore).filter((f) => f.includes(instruction));
      if (deliveredFrames.length === 0) await sleep(250);
    }
    check(deliveredFrames.length > 0 && deliveredFrames[0].includes('lane-a'), 'the Director omp received the instruction, naming the Manager (SC-198)', { frames: deliveredFrames.map((f) => f.slice(0, 400)) });
    await openSession(root.id);
    const shownInDirector = await cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(instruction)})`);
    check(shownInDirector, 'the instruction appears in the Director Session transcript (SC-198)', {});
    await shot('07-director-got-instruction.png');

    // 8. A Manager reports to its Director with refract_send_session_message and raises no card.
    const report = await call('refract_send_session_message', { id: root.id, text: 'lane-a status: tests green.' }, managerLaunch.pid);
    check(!report.isError && !report.approved, 'a Manager reports to its Director with refract_send_session_message and no approval card (SC-199)', report);
    check((await cdp.evaluate(`!!(${APPROVE})`)) === false, 'no card is open for the developer after the Manager reported (SC-199)', {});

    // 9. Use Managers off: the same create is refused and makes no row.
    const rowsBeforeOff = (await listRows()).length;
    await setUseManagers(false);
    check((await useManagersSetting()) === false, 'switching Use Managers off stores false', { stored: await useManagersSetting() });
    await shot('08-use-managers-off.png');
    await closeSettings();
    const off = await call('refract_create_session', { prompt: 'a lane', name: 'lane-off', manager: true }, directorLaunch.pid);
    check(off.isError && off.body.error?.code === 'managers_off' && !off.approved, 'with Use Managers off the create is refused with managers_off and raises no card (SC-195)', off);
    check((await listRows()).length === rowsBeforeOff, 'the refused create made no row (SC-195)', { before: rowsBeforeOff, after: (await listRows()).length });

    // 10. Stop the Director: Tell the Director reports it and sends nothing.
    await cdp.evaluate(`window.refract.sessions.stopAgent(${JSON.stringify(root.id)})`);
    await cdp.waitFor(`window.refract.sessions.list().then((r) => r.ok && r.value.find((s) => s.id === ${JSON.stringify(root.id)})?.status !== 'idle')`, { timeoutMs: 20_000, label: 'Director stopped' });
    await openSession(manager.id);
    await cdp.evaluate(`document.querySelectorAll('[data-sonner-toast] button[data-close-button], [data-sonner-toast] [aria-label*="lose"]').forEach((b) => b.click())`);
    await sleep(600);
    const stoppedInstruction = 'Pause the release until I say so.';
    await setDraft(stoppedInstruction);
    await cdp.clickByText('Tell the Director');
    await cdp.waitFor(`${toastTexts}.some((t) => t.includes('Director'))`, { timeoutMs: 15_000, label: 'stopped refusal' }).catch(() => {});
    const afterStop = await cdp.evaluate(toastTexts);
    check(afterStop.some((t) => /not running|stopped|no longer/i.test(t)), 'with the Director stopped the button reports it (SC-198)', { afterStop });
    check((await draft()) === stoppedInstruction, 'the instruction stays in the Manager draft when the Director is stopped', { draft: await draft() });
    check(!prompts(directorLaunch.pid).some((f) => f.includes(stoppedInstruction)) && !launches().some((l) => l.pid !== directorLaunch.pid && received(l.pid).some((f) => f.includes(stoppedInstruction))), 'nothing was sent anywhere for the stopped Director (SC-198)', {});
    await shot('09-director-stopped.png');
    await setDraft('');
  } finally {
    await cdp.close?.();
    await stopLauncher(launched.child);
  }

  // 11. Relaunch on the same data dir: the switch stays off, and turning it on stores true.
  launched = await launchApp();
  cdp = launched.cdp;
  try {
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return !!b || !!document.querySelector('[aria-label="Settings"]'); })()`, { timeoutMs: 60_000, label: 'app mounted' });
    await cdp.waitFor(`!!document.querySelector('[aria-label="Settings"]')`, { timeoutMs: 60_000, label: 'Settings button' });
    await cdp.click(`document.querySelector('[aria-label="Settings"]')`);
    await cdp.click(`Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === 'Sessions')`);
    const toggle = `document.getElementById('use-managers-toggle')`;
    await cdp.waitFor(`!!${toggle}`, { timeoutMs: 15_000, label: 'switch after relaunch' });
    const afterRelaunch = await cdp.evaluate(`${toggle}.getAttribute('aria-checked')`);
    const storedAfter = (await cdp.evaluate(`window.refract.settings.get()`)).value.useManagers;
    check(afterRelaunch === 'false' && storedAfter === false, 'Use Managers off survives a relaunch (FR-702)', { afterRelaunch, storedAfter });
    await cdp.evaluate(`${toggle}.scrollIntoView({ block: 'center' })`);
    await sleep(300);
    await cdp.click(toggle);
    await cdp.waitFor(`${toggle}.getAttribute('aria-checked') === 'true'`, { timeoutMs: 10_000, label: 'switch back on' });
    const storedOn = (await cdp.evaluate(`window.refract.settings.get()`)).value.useManagers;
    check(storedOn === true, 'switching Use Managers back on stores true', { storedOn });
    await cdp.screenshot(path.join(EVIDENCE, '10-relaunch-use-managers.png'));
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

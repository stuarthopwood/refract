#!/usr/bin/env node
// Live CDP check for #2510 (name the Personal Agent, let other Sessions message it). One Project Session (A) and the
// Personal Agent (P), each a fake omp replaying scripts/fixtures/omp-frames/personal-agent-2510.jsonl. Covers: a Settings
// rename reaching the row, its accessible name, the chat header, the composer prompt, the empty state and the refusal text;
// the messaging switch changing what the list tool returns and whether a send reaches P; a Project-to-Personal message and
// P's reply, proved by the fake omp's own RECV log and the `personal="true"` marker on P's envelope only.
// A's tool calls are `host_tool_call` frames, the wire the real omp uses. Run on its own private exe copy, scratch data dir,
// scratch WebView2 profile and an empty import source: never %APPDATA%\refract-tauri.
// Env: REFRACT_2510_SCRATCH_DIR, REFRACT_2510_SHOTS_DIR. Needs the shared CARGO_TARGET_DIR.

import { mkdtempSync, writeFileSync, existsSync, copyFileSync, mkdirSync, appendFileSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, buildAndCopyExeFresh, safeRmSync, requireSharedCargoTarget } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate, hoverRow, pressKey } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SCRATCH = process.env.REFRACT_2510_SCRATCH_DIR || 'C:/Users/shopwood/AppData/Local/Temp/scratch/2510-join2/live';
const SHOTS_DIR = process.env.REFRACT_2510_SHOTS_DIR || path.join(SCRATCH, `shots-${Date.now()}`);
const REAL_REGISTRY = process.env.APPDATA ? path.join(process.env.APPDATA, 'refract-tauri', 'registry.json') : null;
const DEFAULT_NAME = 'My Agent';
const NEW_NAME = 'Atlas';
const PROJECT_TEXT = 'Hello from the Project, are you there?';
const REPLY_OFF = 'Reply while the switch is off.';
const REPLY_ON = 'Reply while the switch is on.';
const NAME_INPUT = `document.getElementById('personal-agent-name')`;
const SWITCH = `document.getElementById('personal-agent-messageable')`;
const PERSONAL_ROW = `document.querySelector('ul[aria-label="Personal Agent"] [data-session-open]')`;

const registryStamp = () => (REAL_REGISTRY && existsSync(REAL_REGISTRY) ? `${statSync(REAL_REGISTRY).mtimeMs}:${statSync(REAL_REGISTRY).size}` : 'absent');

async function main() {
  const findings = [];
  const failures = [];
  const dirs = {};
  const check = (name, ok, detail) => {
    findings.push(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
    if (!ok) failures.push(`#2510: ${name}: ${detail}`);
  };
  let child, cdp, gitHeadSha = null;
  const registryBefore = registryStamp();
  try {
    mkdirSync(SHOTS_DIR, { recursive: true });
    mkdirSync(SCRATCH, { recursive: true });
    const BUILD_OUTPUT_DIR = requireSharedCargoTarget(REPO_ROOT);
    gitHeadSha = gitHead(REPO_ROOT);
    for (const n of ['shim', 'data', 'import', 'exe', 'launcher']) dirs[n] = mkdtempSync(path.join(SCRATCH, `${n}-`));
    dirs.repo = makeScratchRepo(mkdtempSync(path.join(SCRATCH, 'repo-')), 'verify-2510');
    const callsFile = path.join(dirs.data, 'host-calls.jsonl');
    const recordFile = path.join(dirs.data, 'host-tools.jsonl');
    const invocationLog = path.join(dirs.exe, 'fake-omp-invocations.log');
    writeFileSync(callsFile, '');
    writeFileSync(recordFile, '');

    const port = await getFreePort();
    buildOmpShim(dirs.shim);
    const launcherExe = buildLauncher(dirs.launcher);
    const built = buildAndCopyExeFresh(dirs.exe, BUILD_OUTPUT_DIR, REPO_ROOT, { label: 'verify-2510' });
    const launched = await launchBuiltExeWithEnv(launcherExe, built.dest, {
      port,
      dataDir: dirs.data,
      importSourceDir: dirs.import,
      pathPrepend: dirs.shim,
      logFile: path.join(dirs.exe, 'app.log'),
      extraEnv: {
        REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
        REFRACT_FAKE_OMP_NODE: process.execPath,
        REFRACT_FAKE_OMP_SCENARIO: 'personal-agent-2510',
        REFRACT_FAKE_OMP_HOST_TOOL_RECORD: recordFile,
        REFRACT_FAKE_OMP_HOST_TOOL_CALLS: callsFile,
        REFRACT_FAKE_OMP_DEBUG_LOG: invocationLog
      }
    });
    child = launched.child;
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, launched.targetPid)) throw new Error('CDP target is not owned by the launched process');
    assertExeMatchesProcess(launched.targetPid, built.dest, built.hash);
    findings.push(`exe: ${built.dest} sha256 ${built.hash} pid ${launched.targetPid}`);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 90_000, label: 'Readiness green' });

    const records = () => readFileSync(recordFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const pidAfter = async (known) => {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const hit = records().find((r) => r.frame.type === 'set_host_tools' && !known.includes(r.pid));
        if (hit) return hit.pid;
        await sleep(200);
      }
      throw new Error('no new omp process registered its host tools within 30s');
    };
    const resultFor = async (id) => {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const hit = records().find((r) => r.frame.type === 'host_tool_result' && r.frame.id === id);
        if (hit) {
          const text = hit.frame.result.content[0].text;
          let body = text;
          try {
            body = JSON.parse(text);
          } catch {}
          return { isError: hit.frame.isError === true, body, text };
        }
        await sleep(150);
      }
      throw new Error(`no host_tool_result for ${id} within 20s`);
    };
    let n = 0;
    const callTool = async (pid, toolName, args) => {
      const callId = `hc-${++n}`;
      appendFileSync(callsFile, `${JSON.stringify({ type: 'host_tool_call', id: callId, toolCallId: `t-${n}`, toolName, arguments: args, __pid: pid })}\n`);
      return resultFor(callId);
    };
    const promptsFor = (pid) =>
      readFileSync(invocationLog, 'utf8')
        .split('\n')
        .filter((l) => l.startsWith(`pid=${pid} RECV `))
        .map((l) => JSON.parse(l.slice(`pid=${pid} RECV `.length).replace(/ \(waitingFor=.*\)$/, '')))
        .filter((cmd) => cmd.type === 'prompt');
    const waitForPrompts = async (pid, count) => {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const got = promptsFor(pid);
        if (got.length >= count) return got;
        await sleep(150);
      }
      throw new Error(`pid ${pid} received ${promptsFor(pid).length} prompts, wanted ${count}`);
    };
    const sessionRows = () => cdp.evaluate(`window.refract.sessions.list().then((r) => (r.ok ? r.value.map((s) => ({ id: s.id, name: s.name, kind: s.kind })) : null))`);
    const shot = (name) => cdp.screenshot(path.join(SHOTS_DIR, name));
    const openSettingsPersonal = async () => {
      await cdp.click(`document.querySelector('[aria-label="Settings"]')`);
      await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 15_000, label: 'Settings opened' });
      await cdp.click(`Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === 'Personal Agent')`);
      await cdp.waitFor(`!!${NAME_INPUT} && !!${SWITCH}`, { timeoutMs: 10_000, label: 'Personal Agent settings mounted' });
    };
    const backToChat = async () => {
      await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
      await cdp.waitFor(`!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 10_000, label: 'Settings closed' });
    };
    const switchOn = () => cdp.evaluate(`${SWITCH}?.getAttribute('aria-checked') === 'true'`);
    const setSwitch = async (want) => {
      if ((await switchOn()) !== want) await cdp.click(SWITCH);
      await cdp.waitFor(`${SWITCH}?.getAttribute('aria-checked') === '${want}'`, { timeoutMs: 10_000, label: `switch ${want ? 'on' : 'off'}` });
    };
    const listFrom = async (pid) => {
      const res = await callTool(pid, 'refract_list_sessions', {});
      return { res, rows: Array.isArray(res.body?.sessions) ? res.body.sessions : [] };
    };

    // A Project Session (A) and the Personal Agent (P).
    const repoName = path.basename(dirs.repo);
    await addRepository(cdp, dirs.repo);
    const rowCount = `(Array.from(document.querySelectorAll('[data-repository-id]')).find((el) => el.textContent.includes(${JSON.stringify(repoName)}))?.querySelectorAll('li').length ?? 0)`;
    const rowsBefore = await cdp.evaluate(rowCount);
    await clickQuickCreate(cdp, repoName);
    // A new Project asks to be trusted first; declining still starts the Session and leaves no trust record in the scratch data.
    const declineTrust = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${declineTrust}`, { timeoutMs: 15_000, label: 'trust prompt shown' });
    await cdp.click(declineTrust);
    await cdp.waitFor(`(() => { const msg = document.querySelector('[aria-label="Message"]'); return ${rowCount} > ${rowsBefore} && !!msg && !msg.disabled; })()`, { timeoutMs: 60_000, label: 'Session row added and composer enabled' });
    const sessionA = await latestSessionIdAndName(cdp, repoName, []);
    const pidA = await pidAfter([]);
    await waitForSessionStatus(cdp, sessionA.id, 'idle');
    await cdp.click(`Array.from(document.querySelectorAll('ul[aria-label="Personal Agent"] button')).find((el) => el.textContent.trim() === ${JSON.stringify(DEFAULT_NAME)})`);
    await cdp.waitFor(`!!${PERSONAL_ROW}`, { timeoutMs: 30_000, label: 'Personal Agent row' });
    const idP = await cdp.evaluate(`${PERSONAL_ROW}.getAttribute('data-session-open')`);
    const pidP = await pidAfter([pidA]);
    await waitForSessionStatus(cdp, idP, 'idle');
    findings.push(`sessions: ${JSON.stringify({ sessionA, idP, pidA, pidP })}`);

    // 1. Before the rename the default name is on every surface.
    const rowLabel = () => cdp.evaluate(`${PERSONAL_ROW}?.getAttribute('aria-label') ?? null`);
    const headerNamed = (name) => cdp.evaluate(`Array.from(document.querySelectorAll('span[title]')).some((el) => el.title === ${JSON.stringify(name)} && el.textContent === ${JSON.stringify(name)})`);
    const bodyHas = (text) => cdp.evaluate(`document.body.textContent.includes(${JSON.stringify(text)})`);
    const label0 = await rowLabel();
    check('default row accessible name starts with the default name and says Personal Agent', label0?.startsWith(`${DEFAULT_NAME},`) && label0.includes('Personal Agent'), String(label0));
    check('chat header shows the default name', await headerNamed(DEFAULT_NAME), 'header span[title]');
    check('composer prompt reads "Message <default>"', await bodyHas(`Message ${DEFAULT_NAME}`), `Message ${DEFAULT_NAME}`);
    await shot('01-default-name.png');

    // 2. Rename in Settings.
    await openSettingsPersonal();
    check('name field shows the default name', (await cdp.evaluate(`${NAME_INPUT}.value`)) === DEFAULT_NAME, String(await cdp.evaluate(`${NAME_INPUT}.value`)));
    check('messaging switch is named for the default name', await bodyHas(`Let other Sessions message ${DEFAULT_NAME}`), 'switch label');
    check('messaging switch starts on', await switchOn(), 'aria-checked');
    await cdp.evaluate(`(() => { const el = ${NAME_INPUT}; el.focus(); el.select(); })()`);
    await cdp.send('Input.insertText', { text: NEW_NAME });
    await pressKey(cdp, 13, 'Enter', 'Enter');
    await cdp.waitFor(`window.refract.sessions.list().then((r) => r.ok && r.value.find((s) => s.kind === 'personal')?.name === ${JSON.stringify(NEW_NAME)})`, { timeoutMs: 15_000, label: 'rename stored' });
    await cdp.waitFor(`document.body.textContent.includes(${JSON.stringify(`Let other Sessions message ${NEW_NAME}`)})`, { timeoutMs: 10_000, label: 'switch label renamed' }).catch(() => {});
    check('switch label follows the rename in Settings', await bodyHas(`Let other Sessions message ${NEW_NAME}`), 'switch label');
    await shot('02-settings-renamed.png');
    await backToChat();

    await cdp.click(PERSONAL_ROW);
    const label1 = await rowLabel();
    check('renamed row accessible name starts with the new name and says Personal Agent', label1?.startsWith(`${NEW_NAME},`) && label1.includes('Personal Agent'), String(label1));
    check('chat header shows the new name', await headerNamed(NEW_NAME), 'header span[title]');
    check('composer prompt reads "Message <new>"', await bodyHas(`Message ${NEW_NAME}`), `Message ${NEW_NAME}`);
    await cdp.click(`document.querySelector('[data-rail-button="git-changes"]')`);
    await cdp.waitFor(`document.body.textContent.includes("${NEW_NAME} isn't linked to a Project")`, { timeoutMs: 10_000, label: 'empty state names the new name' });
    check('empty state names the new name', true, `${NEW_NAME} isn't linked to a Project`);
    // The screen-reader live region keeps the earlier "Starting <name>" announcement, so it is not part of the visible UI.
    const stale = await cdp.evaluate(`(() => { const root = document.documentElement.cloneNode(true); root.querySelectorAll('[aria-live]').forEach((el) => el.remove()); const html = root.outerHTML; const i = html.indexOf(${JSON.stringify(DEFAULT_NAME)}); return i < 0 ? null : html.slice(Math.max(0, i - 80), i + 80); })()`);
    check('no stale default name anywhere in the DOM after the rename', stale === null, String(stale));
    await shot('03-renamed-chat-and-empty-state.png');

    // 3. The refusal text on the pinned row, then from the tool.
    await hoverRow(cdp, PERSONAL_ROW);
    await cdp.click(`document.querySelector('ul[aria-label="Personal Agent"] li button[aria-label^="More actions for"]')`);
    await cdp.waitFor(`!!document.querySelector('[role="menuitem"]')`, { timeoutMs: 10_000, label: 'row menu open' });
    const reason = await cdp.evaluate(`(() => {
      const item = Array.from(document.querySelectorAll('[role="menuitem"]')).find((el) => /archive|delete/i.test(el.textContent));
      const id = item?.getAttribute('aria-describedby');
      return item ? { disabled: item.getAttribute('aria-disabled'), text: id ? document.getElementById(id)?.textContent ?? null : null } : null;
    })()`);
    check('Personal Agent row menu refuses archive/delete with the live name', reason?.disabled === 'true' && reason.text === `${NEW_NAME} (your Personal Agent) can't be archived or deleted.`, JSON.stringify(reason));
    await shot('04-row-menu-refusal.png');
    await pressKey(cdp, 27, 'Escape', 'Escape');
    const paused = await callTool(pidA, 'refract_pause_session', { id: idP });
    check('pause tool refuses the Personal Agent with the live name', paused.isError && JSON.stringify(paused.body).includes(`${NEW_NAME} (your Personal Agent) can't be changed with this tool.`), JSON.stringify(paused.body));

    // 4. The switch changes the list tool's view.
    const onList = await listFrom(pidA);
    const personalRow = onList.rows.find((r) => r.id === idP);
    check('switch on: A lists the Personal Agent by its new name, marked personal with no project', !onList.res.isError && personalRow?.name === NEW_NAME && personalRow.personal === true && personalRow.project === null, JSON.stringify(personalRow ?? onList.res.body));
    const fromP = await listFrom(pidP);
    check('switch on: P lists A but never itself', !fromP.res.isError && fromP.rows.some((r) => r.id === sessionA.id) && !fromP.rows.some((r) => r.id === idP), JSON.stringify(fromP.rows.map((r) => r.id)));

    await openSettingsPersonal();
    await setSwitch(false);
    await shot('05-settings-switch-off.png');
    const offDeadline = Date.now() + 15_000;
    let offList = await listFrom(pidA);
    while (offList.rows.some((r) => r.id === idP) && Date.now() < offDeadline) {
      await sleep(300);
      offList = await listFrom(pidA);
    }
    check('switch off: A no longer lists the Personal Agent', !offList.res.isError && !offList.rows.some((r) => r.id === idP), JSON.stringify(offList.rows.map((r) => r.id)));
    check('switch off: A still lists its own Session', offList.rows.some((r) => r.id === sessionA.id && r.self === true), JSON.stringify(offList.rows.map((r) => r.id)));
    const offSend = await callTool(pidA, 'refract_send_session_message', { id: idP, text: PROJECT_TEXT });
    check('switch off: a send to the Personal Agent is refused as not found', offSend.isError && JSON.stringify(offSend.body).includes(`no Session has id ${idP}`), JSON.stringify(offSend.body));
    check('switch off: nothing reached the Personal Agent', promptsFor(pidP).length === 0, `${promptsFor(pidP).length} prompts`);

    const replyOff = await callTool(pidP, 'refract_send_session_message', { id: sessionA.id, text: REPLY_OFF });
    check('switch off: the Personal Agent can still reply to a Project Session', !replyOff.isError && replyOff.body?.outcome === 'sent', JSON.stringify(replyOff.body));
    const aPrompts1 = await waitForPrompts(pidA, 1);
    const markerOff = `<session-message from="${NEW_NAME}" session="${idP}" personal="true">`;
    check('the reply carries the personal marker, named for the live name', String(aPrompts1[0].message).startsWith(markerOff) && String(aPrompts1[0].message).includes(REPLY_OFF), String(aPrompts1[0].message).slice(0, 160));

    // 5. Switch back on: the list tool and a real Project-to-Personal message and reply.
    await setSwitch(true);
    const onDeadline = Date.now() + 15_000;
    let onList2 = await listFrom(pidA);
    while (!onList2.rows.some((r) => r.id === idP) && Date.now() < onDeadline) {
      await sleep(300);
      onList2 = await listFrom(pidA);
    }
    check('switch back on: A lists the Personal Agent again', onList2.rows.some((r) => r.id === idP), JSON.stringify(onList2.rows.map((r) => r.id)));
    await backToChat();
    const sent = await callTool(pidA, 'refract_send_session_message', { id: idP, text: PROJECT_TEXT });
    check('switch on: A sends the Personal Agent a message (outcome "sent")', !sent.isError && sent.body?.outcome === 'sent', JSON.stringify(sent.body));
    const pPrompts = await waitForPrompts(pidP, 1);
    const aToP = String(pPrompts[0].message);
    check('the Personal Agent received it in a session-message envelope from A, without the personal marker', aToP.startsWith(`<session-message from="${sessionA.name}" session="${sessionA.id}">`) && !aToP.includes('personal="true"') && aToP.includes(PROJECT_TEXT), aToP.slice(0, 200));
    await cdp.waitFor(`document.body.textContent.includes('Turn one done.')`, { timeoutMs: 30_000, label: 'P answered' });
    await cdp.waitFor(`document.body.textContent.includes(${JSON.stringify(PROJECT_TEXT)})`, { timeoutMs: 10_000, label: "A's message shows in P's chat" });
    await shot('06-personal-received-message.png');

    const replyOn = await callTool(pidP, 'refract_send_session_message', { id: sessionA.id, text: REPLY_ON });
    check('switch on: the Personal Agent replies to A (outcome "sent")', !replyOn.isError && replyOn.body?.outcome === 'sent', JSON.stringify(replyOn.body));
    const aPrompts2 = await waitForPrompts(pidA, 2);
    check('the reply carries the personal marker, named for the live name', String(aPrompts2[1].message).startsWith(markerOff) && String(aPrompts2[1].message).includes(REPLY_ON), String(aPrompts2[1].message).slice(0, 160));
    await cdp.click(`document.querySelector('[data-session-open="${sessionA.id}"]')`);
    await cdp.waitFor(`document.body.textContent.includes(${JSON.stringify(REPLY_ON)})`, { timeoutMs: 20_000, label: "P's reply shows in A's chat" });
    await shot('07-project-received-reply.png');
    check("P's reply shows in A's chat", true, REPLY_ON);

    const rows = await sessionRows();
    check('the scratch profile holds only the Sessions this run made', rows?.length === 2, JSON.stringify(rows));
    check('the real Refract registry was not touched', registryStamp() === registryBefore, `${registryBefore} -> ${registryStamp()}`);

    writeFileSync(path.join(SHOTS_DIR, 'report.json'), JSON.stringify({ gitHead: gitHeadSha, findings, failures, exitCode: failures.length ? 1 : 0 }, null, 2));
    console.log(JSON.stringify({ findings, failures, shotsDir: SHOTS_DIR }, null, 2));
    process.exitCode = failures.length ? 1 : 0;
  } catch (err) {
    try {
      writeFileSync(path.join(SHOTS_DIR, 'report.json'), JSON.stringify({ gitHead: gitHeadSha, findings, failures, error: String(err?.stack ?? err), exitCode: 1 }, null, 2));
      if (cdp) await cdp.screenshot(path.join(SHOTS_DIR, '2510-error.png')).catch(() => {});
    } catch {}
    console.error('verify-2510: FAILED:', err?.stack ?? err);
    console.error(findings.join('\n'));
    process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    if (child) await stopLauncher(child).catch(() => {});
    try {
      for (const f of ['app.log', 'fake-omp-invocations.log']) {
        if (dirs.exe && existsSync(path.join(dirs.exe, f))) copyFileSync(path.join(dirs.exe, f), path.join(SHOTS_DIR, f));
      }
    } catch {}
    for (const d of Object.values(dirs)) await safeRmSync(d);
  }
}

main();

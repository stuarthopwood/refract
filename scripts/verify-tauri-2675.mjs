#!/usr/bin/env node
// Live CDP check for agent personas (#2675, T1834): the fake omp calls `refract_staff_names`, then starts task subagents with the returned names.
// Checks the Subagents card and panel, the OMP id in the tooltip, Tone changing the next reservation only, a fallback name, and Off.
// The Manager row and `--agent-name` need #2673 and are covered by unit tests, not here. One launch, scratch data dir and agent dir.
// Frames reach the fake omp through the host-tool call file, the way verify-tauri-1193.mjs drives it.
// Usage: REFRACT_2675_ROOT=<task folder> REFRACT_2675_EXE=<private exe copy> node scripts/verify-tauri-2675.mjs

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
const ROOT = process.env.REFRACT_2675_ROOT;
const EXE = process.env.REFRACT_2675_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2675_ROOT and REFRACT_2675_EXE');
const EVIDENCE = path.join(ROOT, 'evidence');
for (const d of ['import', 'shim', 'launcher', 'repo', 'run', 'evidence']) mkdirSync(path.join(ROOT, d), { recursive: true });

const transcript = [];
const failures = [];
let passes = 0;
const log = (step, value) => transcript.push({ step, at: new Date().toISOString(), value });
const check = (ok, what, detail) => {
  log(`${ok ? 'PASS' : 'FAIL'}: ${what}`, detail);
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`);
  if (ok) passes += 1;
  else failures.push(`${what}: ${JSON.stringify(detail)}`);
};

/** The curated lists are the oracle for "this name came from that tone": read the Rust source, not a copy. */
const toneFirstNames = (tone) => {
  const text = readFileSync(path.join(REPO_ROOT, 'src-tauri', 'src', 'personas', `names_${tone}.rs`), 'utf8');
  return new Set(Array.from(text.matchAll(/\("([A-Za-z]+)",\s*"([A-Za-z]+)"\)/g), (m) => m[1]));
};
const NAMES = { normal: toneFirstNames('normal'), silly: toneFirstNames('silly'), serious: toneFirstNames('serious') };
const firstNameOf = (displayName) => displayName.split(' ')[0];

const exeSha = sha256OfFile(EXE);
const launcherExe = buildLauncher(path.join(ROOT, 'launcher'));
const shimDir = path.join(ROOT, 'shim');
buildOmpShim(shimDir);

const runDir = path.join(ROOT, 'run');
const recordFile = path.join(runDir, 'host-tools.jsonl');
const callsFile = path.join(runDir, 'host-calls.jsonl');
const debugLog = path.join(runDir, 'invocations.log');
const appLog = path.join(runDir, 'app.log');
mkdirSync(path.join(runDir, 'data'), { recursive: true });
for (const f of [recordFile, callsFile, debugLog]) writeFileSync(f, '');

const AGENTS_PILL = `Array.from(document.querySelectorAll('[data-slot="readout-chip"]')).find((el) => (el.getAttribute('aria-label') ?? '').startsWith('Open subagents panel'))`;
const CARD = `document.querySelector('[data-slot="agents-card"]')`;
const PANEL = `document.querySelector('[data-panel-heading]')?.parentElement`;

let pid = null;
let callCount = 0;
const records = () => readFileSync(recordFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const emitFrame = (frame) => appendFileSync(callsFile, `${JSON.stringify({ ...frame, __pid: pid })}\n`);

/** Calls a host tool as omp would and returns the parsed result body. */
async function callTool(toolName, args) {
  const id = `hc-${++callCount}`;
  emitFrame({ type: 'host_tool_call', id, toolCallId: `t-${callCount}`, toolName, arguments: args });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const hit = records().find((r) => r.frame.type === 'host_tool_result' && r.frame.id === id);
    if (hit) return { isError: hit.frame.isError === true, body: JSON.parse(hit.frame.result.content[0].text) };
    await sleep(150);
  }
  throw new Error(`no host_tool_result for ${toolName} within 20s`);
}

/** One `task` call: a start frame with the named specs, then a progress frame that marks each running. */
async function startBatch(toolCallId, agentType, specs) {
  emitFrame({ type: 'tool_execution_start', toolCallId, toolName: 'task', args: { agent: agentType, tasks: specs.map((s) => ({ name: s.name, task: s.task })) } });
  await sleep(400);
  emitFrame({ type: 'tool_execution_update', toolCallId, toolName: 'task', partialResult: { details: { progress: specs.map((s) => ({ id: s.name, status: 'running', task: s.task })) } } });
}

async function moveTo(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
}
const moveAway = async (cdp) => {
  await moveTo(cdp, 5, 5);
  await sleep(150);
  await moveTo(cdp, 6, 400);
  await cdp.waitFor(`!document.querySelector('[data-slot="tooltip-content"], [data-slot="hover-card-content"]')`, { timeoutMs: 6_000, label: 'overlays closed' }).catch(() => {});
};
const centerOf = (cdp, finder) =>
  cdp.waitFor(`(() => { const el = ${finder}; if (!el) return null; const r = el.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`, { timeoutMs: 15_000, label: `rect of ${finder.slice(0, 60)}` });

async function hoverCard(cdp) {
  const c = await centerOf(cdp, AGENTS_PILL);
  await moveTo(cdp, c.x, c.y);
  await sleep(600);
  await cdp.waitFor(`!!(${CARD})`, { timeoutMs: 5_000, label: 'Agents card opens on hover' });
  return cdp.evaluate(`Array.from((${CARD}).querySelectorAll('[data-slot="agents-card-name"]')).map((el) => el.textContent.trim())`);
}

async function ensurePanel(cdp) {
  if (await cdp.evaluate(`!!(${PANEL})`)) return;
  await cdp.click(AGENTS_PILL);
  await cdp.waitFor(`!!(${PANEL})`, { timeoutMs: 10_000, label: 'Subagents panel open' });
}
/** Name spans of the panel's rows, in order: the display name plus its muted title. */
const panelNames = async (cdp) => {
  await ensurePanel(cdp);
  return cdp.evaluate(`Array.from((${PANEL}).querySelectorAll('span.truncate')).map((el) => el.textContent.trim()).filter(Boolean)`);
};

/** Hovers the panel span that starts with `prefix` and returns the text of the tooltip that names it, or null; other tooltips (a toolbar button's) are ignored. */
async function panelTooltip(cdp, prefix) {
  await ensurePanel(cdp);
  const finder = `Array.from((${PANEL}).querySelectorAll('span.truncate')).find((el) => el.textContent.trim().startsWith(${JSON.stringify(prefix)}))`;
  const tip = `Array.from(document.querySelectorAll('[data-slot="tooltip-content"]')).find((el) => el.textContent.trim().startsWith(${JSON.stringify(prefix)}))`;
  await moveAway(cdp);
  await cdp.evaluate(`(${finder})?.scrollIntoView({ block: 'center' })`);
  await sleep(300);
  const c = await centerOf(cdp, finder);
  await moveTo(cdp, c.x - 3, c.y);
  await moveTo(cdp, c.x, c.y);
  await cdp.waitFor(`!!(${tip})`, { timeoutMs: 4_000, label: `tooltip for ${prefix}` }).catch(() => {});
  const text = await cdp.evaluate(`(${tip})?.textContent?.trim() ?? null`);
  await moveAway(cdp);
  return text;
}

async function openSessionsSettings(cdp) {
  await cdp.click(`document.querySelector('[aria-label="Settings"]')`);
  await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 15_000, label: 'Settings opened' });
  await cdp.click(`Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === 'Sessions')`);
  await cdp.waitFor(`!!document.querySelector('#agent-personas-toggle')`, { timeoutMs: 15_000, label: 'Agent personas group mounted' });
  await cdp.evaluate(`document.querySelector('#agent-personas-toggle').scrollIntoView({ block: 'center' })`);
  await sleep(300);
}
const backToChat = async (cdp) => {
  await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
  await cdp.waitFor(`!!document.querySelector('[aria-label="Message"]')`, { timeoutMs: 15_000, label: 'chat back' });
};
const switchState = (cdp) => cdp.evaluate(`(() => { const el = document.querySelector('#agent-personas-toggle'); return el.getAttribute('aria-checked') ?? el.getAttribute('data-state'); })()`);
const toneState = (cdp) => cdp.evaluate(`Array.from(document.querySelectorAll('button[role="radio"][id^="agent-persona-tone-"]')).filter((el) => el.getAttribute('aria-checked') === 'true').map((el) => el.id.replace('agent-persona-tone-', ''))`);

async function main() {
  const env = {
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath,
    REFRACT_FAKE_OMP_SCENARIO: 'conversations-1861',
    REFRACT_FAKE_OMP_SERVE_ROOT: path.join(runDir, 'serve'),
    REFRACT_FAKE_OMP_DEBUG_LOG: debugLog,
    REFRACT_FAKE_OMP_HOST_TOOL_RECORD: recordFile,
    REFRACT_FAKE_OMP_HOST_TOOL_CALLS: callsFile
  };
  const port = await getFreePort();
  const app = await launchBuiltExeWithEnv(launcherExe, EXE, { port, dataDir: path.join(runDir, 'data'), importSourceDir: path.join(ROOT, 'import'), pathPrepend: shimDir, logFile: appLog, extraEnv: env });
  const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
  try {
    if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
    try {
      assertExeMatchesProcess(app.targetPid, EXE, exeSha);
      check(true, 'the running process is the exe copy this run hashed', { pid: app.targetPid, exeSha });
    } catch (err) {
      check(false, 'the running process is the exe copy this run hashed', String(err));
    }
    const shot = (name) => cdp.screenshot(path.join(EVIDENCE, name));

    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    const repoDir = makeScratchRepo(path.join(ROOT, 'repo', 'verify-2675'), 'verify-2675');
    const repoName = path.basename(repoDir);
    await addRepository(cdp, repoDir);
    await clickQuickCreate(cdp, repoName);
    const decline = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${decline}`, { timeoutMs: 15_000, label: 'trust prompt' });
    await cdp.click(decline);
    await cdp.waitFor(`(() => { const m = document.querySelector('[aria-label="Message"]'); return !!m && !m.disabled; })()`, { timeoutMs: 60_000, label: 'composer enabled' });
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');

    const registered = await (async () => {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const hit = records().find((r) => r.frame.type === 'set_host_tools');
        if (hit) return hit;
        await sleep(200);
      }
      return null;
    })();
    pid = registered?.pid ?? null;
    const toolNames = (registered?.frame.tools ?? []).map((t) => t.name);
    check(toolNames.includes('refract_staff_names'), 'set_host_tools registers refract_staff_names', toolNames);
    if (pid === null) throw new Error('no set_host_tools frame; the fake omp never registered');

    // A held turn keeps the Session live the way a real spawning turn does.
    const sent = await cdp.evaluate(`window.refract.chat.send(${JSON.stringify(session.id)}, 'spawn reviewers HOLD')`);
    if (!sent.ok) throw new Error(`chat.send failed: ${JSON.stringify(sent)}`);
    await waitForSessionStatus(cdp, session.id, 'running').catch(() => {});

    // 1: Normal tone, two reservations, one task batch.
    check(JSON.stringify(await (async () => { await openSessionsSettings(cdp); const s = [await switchState(cdp), await toneState(cdp)]; await backToChat(cdp); return s; })()) === JSON.stringify(['true', ['normal']]), 'a fresh install has Agent personas on and Tone Normal (FR-740)', {});
    const reserve1 = await callTool('refract_staff_names', { count: 2, for: [{ agent: 'code-reviewer', task: 'Review the diff' }, { agent: 'test-developer', task: 'Write tests' }] });
    const names1 = reserve1.body.names ?? [];
    check(!reserve1.isError && reserve1.body.personas === true && names1.length === 2, 'refract_staff_names answers two reserved names', reserve1.body);
    check(new Set(names1.map((n) => n.displayName)).size === 2 && names1.every((n) => n.title && n.taskName), 'the two reserved personas differ and each has a title and a task name', names1);
    check(names1.every((n) => NAMES.normal.has(firstNameOf(n.displayName))), 'Normal tone names come from the Normal list', names1.map((n) => n.displayName));
    await startBatch('task-b1', 'code-reviewer', names1.map((n, i) => ({ name: n.taskName, task: i === 0 ? 'Review the diff for regressions.' : 'Write the missing tests.' })));
    const labels1 = names1.map((n) => `${n.displayName}, ${n.title}`);
    await cdp.waitFor(`!!(${AGENTS_PILL})`, { timeoutMs: 20_000, label: 'Agents pill after the task start' });
    const cardNames1 = await hoverCard(cdp);
    check(labels1.every((l) => cardNames1.includes(l)), 'the Agents card shows both persona names with their titles', { cardNames1, labels1 });
    await shot('01-card-normal.png');
    await moveAway(cdp);
    const panel1 = await panelNames(cdp);
    check(labels1.every((l) => panel1.includes(l)), 'the Subagents panel shows both persona names with their titles', { panel1, labels1 });
    await shot('02-panel-normal.png');
    const tip1 = await panelTooltip(cdp, names1[0].displayName);
    check(typeof tip1 === 'string' && tip1.includes(`OMP id: ${names1[0].taskName}`) && tip1.includes(names1[0].title), 'the tooltip shows the persona and the OMP id (FR-752)', tip1);
    await shot('03-tooltip.png');

    // 2: Tone Silly applies to the next reservation, not to running agents (SC-193).
    await openSessionsSettings(cdp);
    await cdp.click(`document.querySelector('#agent-persona-tone-silly')`);
    await cdp.waitFor(`document.querySelector('#agent-persona-tone-silly').getAttribute('aria-checked') === 'true'`, { timeoutMs: 10_000, label: 'Silly selected' });
    await shot('04-settings-silly.png');
    await backToChat(cdp);
    const panelAfterTone = await panelNames(cdp);
    check(labels1.every((l) => panelAfterTone.includes(l)), 'switching Tone does not rename a running agent', { panelAfterTone });
    const reserve2 = await callTool('refract_staff_names', { count: 2, for: [{ agent: 'scout', task: 'Map the code' }, { agent: 'mechanic', task: 'Apply the fix' }] });
    const names2 = reserve2.body.names ?? [];
    check(reserve2.body.tone === 'silly' && names2.length === 2 && names2.every((n) => NAMES.silly.has(firstNameOf(n.displayName))), 'after Tone Silly the next reservation gives Silly names', reserve2.body);
    const all12 = [...names1, ...names2].map((n) => firstNameOf(n.displayName));
    check(new Set(all12).size === 4, 'no two of the four reserved agents share a first name (FR-744)', all12);
    await startBatch('task-b2', 'scout', names2.map((n) => ({ name: n.taskName, task: 'Silly batch work.' })));
    const labels2 = names2.map((n) => `${n.displayName}, ${n.title}`);
    await cdp.waitFor(`Array.from((${PANEL})?.querySelectorAll('span.truncate') ?? []).some((el) => el.textContent.trim() === ${JSON.stringify(labels2[1])})`, { timeoutMs: 15_000, label: 'second batch rows' }).catch(() => {});
    const panel2 = await panelNames(cdp);
    check([...labels1, ...labels2].every((l) => panel2.includes(l)), 'the panel shows the Normal and the Silly personas side by side', { panel2 });
    await shot('05-panel-silly.png');

    // 3: a name the agent chose keeps itself; an OMP fallback name gets a display persona (SC-191).
    await startBatch('task-b3', 'scout', [{ name: 'Flake2668', task: 'Trace the startup path.' }, { name: 'RefactorLane', task: 'Tidy the module.' }]);
    await cdp.waitFor(`Array.from((${PANEL})?.querySelectorAll('span.truncate') ?? []).some((el) => el.textContent.trim() === 'RefactorLane')`, { timeoutMs: 15_000, label: 'chosen-name row' }).catch(() => {});
    const panel3 = await panelNames(cdp);
    const fallbackRow = panel3.find((t) => t.includes(', ') && NAMES.silly.has(firstNameOf(t)) && !labels2.includes(t) && !labels1.includes(t));
    check(!panel3.includes('Flake2668') && Boolean(fallbackRow), 'a fallback name shows a persona instead of Flake2668', { panel3, fallbackRow });
    const tipFallback = fallbackRow ? await panelTooltip(cdp, fallbackRow.split(',')[0]) : null;
    check(typeof tipFallback === 'string' && tipFallback.includes('OMP id: Flake2668'), 'the fallback persona tooltip shows the OMP id Flake2668', tipFallback);
    check(panel3.includes('RefactorLane'), 'an agent-chosen name is shown unchanged with no persona', panel3);
    const tipChosen = await panelTooltip(cdp, 'RefactorLane');
    check(tipChosen === null || !tipChosen.includes('OMP id'), 'the chosen name has no OMP id tooltip', tipChosen);
    await shot('06-fallback.png');

    // 4: Off returns no names and shows the original names; running agents keep theirs.
    await openSessionsSettings(cdp);
    await cdp.click(`document.querySelector('#agent-personas-toggle')`);
    await cdp.waitFor(`document.querySelector('#agent-personas-toggle').getAttribute('aria-checked') === 'false'`, { timeoutMs: 10_000, label: 'switch off' });
    const toneDisabled = await cdp.evaluate(`document.querySelector('#agent-persona-tone-silly').disabled === true`);
    check(toneDisabled, 'with the switch off the Tone choice is disabled (FR-740)', {});
    await shot('07-settings-off.png');
    await backToChat(cdp);
    const reserveOff = await callTool('refract_staff_names', { count: 2 });
    check(!reserveOff.isError && reserveOff.body.personas === false && Array.isArray(reserveOff.body.names) && reserveOff.body.names.length === 0 && typeof reserveOff.body.message === 'string', 'with Agent personas off the tool answers personas:false and no names (FR-741)', reserveOff.body);
    await startBatch('task-b4', 'reviewer', [{ name: 'alpha-original', task: 'Original name one.' }, { name: 'beta-original', task: 'Original name two.' }]);
    await cdp.waitFor(`Array.from((${PANEL})?.querySelectorAll('span.truncate') ?? []).some((el) => el.textContent.trim() === 'beta-original')`, { timeoutMs: 15_000, label: 'original-name rows' }).catch(() => {});
    const panel4 = await panelNames(cdp);
    check(panel4.includes('alpha-original') && panel4.includes('beta-original'), 'with Off the new agents show their original names with no title', { panel4 });
    check([...labels1, ...labels2].every((l) => panel4.includes(l)), 'with Off the running agents keep their personas', { panel4 });
    await shot('08-panel-off.png');

    // 5: the choices are stored and read back.
    await openSessionsSettings(cdp);
    const finalState = [await switchState(cdp), await toneState(cdp)];
    check(JSON.stringify(finalState) === JSON.stringify(['false', ['silly']]), 'the switch (off) and Tone (Silly) read back after reopening Settings (SC-193)', finalState);
    await backToChat(cdp);

    log('not covered live', 'Manager row persona and `--agent-name` need #2673; covered by the Rust and renderer unit tests.');
    appendFileSync(callsFile, `${JSON.stringify({ __serve_settle__: true, __pid: pid })}\n`);
  } finally {
    cdp.close?.();
    await stopLauncher(app.child);
  }
}

let crashed = null;
try {
  log('provenance', { gitHead: gitHead(REPO_ROOT), exe: EXE, exeSha256: exeSha });
  await main();
} catch (err) {
  crashed = err;
  console.error(err);
  log('CRASH', String(err?.stack ?? err));
}
writeFileSync(path.join(EVIDENCE, 'transcript.json'), JSON.stringify(transcript, null, 2));
for (const [name, file] of [['invocations.log', debugLog], ['host-tools.jsonl', recordFile], ['host-calls.jsonl', callsFile]]) {
  if (existsSync(file)) writeFileSync(path.join(EVIDENCE, name), readFileSync(file));
}
console.log(`${passes} passed, ${failures.length} failed${crashed ? ', crashed' : ''}`);
console.log(failures.length === 0 && !crashed ? 'RESULT: PASS' : `RESULT: FAIL (${failures.length} failed${crashed ? ', crashed' : ''})`);
process.exit(failures.length === 0 && !crashed ? 0 : 1);

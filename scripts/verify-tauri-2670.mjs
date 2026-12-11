#!/usr/bin/env node
// Live CDP check for #2670 (automatic handoff): the scratch debug exe against the fake `omp` in serve mode.
// Scenarios, each in its own app run: A tool path, B forced, C background jobs (A and C carry state over), D setting off, F failed launch, G chip inside a 280px pane.
// Usage: REFRACT_2670_ROOT=<%TEMP%\scratch\2670-live> REFRACT_2670_EXE=<private exe copy> node scripts/verify-tauri-2670.mjs
// Writes <ROOT>\evidence\{report.json,sha256.json,*.png}. The scratch usage.db files are deleted by literal path after each run.
// The threshold is lowered with REFRACT_TEST_AUTO_HANDOFF_CALLS (debug builds only); the 100-call grace is real, so the fake's
// `CALLS:<n>` prompt marker (verify-tauri-fake-omp-serve.mjs) emits n assistant messages per turn.
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const RAW_ROOT = process.env.REFRACT_2670_ROOT;
const EXE = process.env.REFRACT_2670_EXE;
if (!RAW_ROOT || !EXE || !path.isAbsolute(RAW_ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2670_ROOT and REFRACT_2670_EXE');
// Resolved first, so a `..` segment cannot smuggle a path out of the scratch folder.
const ROOT = path.resolve(RAW_ROOT);
if (!/[\\/]scratch[\\/]/.test(ROOT)) throw new Error('REFRACT_2670_ROOT must sit under a scratch folder: its usage.db files are deleted');
const EVIDENCE = path.join(ROOT, 'evidence');
const THRESHOLD = 5;
const GRACE = 100;
mkdirSync(EVIDENCE, { recursive: true });

const results = [];
const measures = {};
const check = (ok, what, detail) => {
  results.push({ ok, what, detail: ok ? undefined : detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}${ok ? '' : ` ${JSON.stringify(detail)}`}`);
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};
/** Every command any fake omp received, in order, with the fake process that got it. */
const commandsOf = (file) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((l) => {
      const m = /^pid=(\d+) RECV (\{.*\}) \(waitingFor=/.exec(l);
      return m ? [{ pid: Number(m[1]), cmd: JSON.parse(m[2]) }] : [];
    });
async function until(fn, { timeoutMs = 30_000, label }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await sleep(200);
  }
  throw new Error(`timed out: ${label}`);
}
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

const shimDir = path.join(ROOT, 'shim');
mkdirSync(shimDir, { recursive: true });
buildOmpShim(shimDir);
const launcherDir = path.join(ROOT, 'launcher');
mkdirSync(launcherDir, { recursive: true });
const launcherExe = buildLauncher(launcherDir);
const RUN_DIR = path.join(ROOT, `run-${Date.now()}`);

/** One app run: a fresh data folder, the fake omp in serve mode, one Session created by this script. */
async function withApp(name, { autoHandoff = true, extraEnv: appEnv = {} }, body) {
  // A folder per run: a reused data dir keeps the earlier Session, so Home never shows the Readiness button this run waits for.
  const dir = path.join(RUN_DIR, name);
  for (const d of ['data', 'import', 'repo', 'serve', 'fake']) mkdirSync(path.join(dir, d), { recursive: true });
  const f = (n) => path.join(dir, 'fake', n);
  const files = { record: f('host-tools.jsonl'), calls: f('host-calls.jsonl'), debug: f('invocations.log'), jobs: f('jobs.jsonl') };
  for (const file of [files.record, files.calls, files.debug, files.jobs]) writeFileSync(file, '');
  const repoDir = makeScratchRepo(path.join(dir, 'repo'), `verify-2670-${name}`);
  const repoName = path.basename(repoDir);
  const dataDir = path.join(dir, 'data');
  const env = {
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath,
    REFRACT_FAKE_OMP_SCENARIO: 'conversations-1861',
    REFRACT_FAKE_OMP_SERVE_ROOT: path.join(dir, 'serve'),
    REFRACT_FAKE_OMP_DEBUG_LOG: files.debug,
    REFRACT_FAKE_OMP_HOST_TOOL_RECORD: files.record,
    REFRACT_FAKE_OMP_HOST_TOOL_CALLS: files.calls,
    REFRACT_FAKE_OMP_JOB_LOG: files.jobs,
    REFRACT_TEST_AUTO_HANDOFF_CALLS: String(THRESHOLD),
    ...appEnv
  };
  const lines = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const records = () => lines(files.record).map((l) => JSON.parse(l));
  /** Every `prompt` omp received, in order, with the fake process that got it. */
  const prompts = () =>
    lines(files.debug).flatMap((l) => {
      const m = /^pid=(\d+) RECV (\{.*\}) \(waitingFor=/.exec(l);
      const cmd = m && JSON.parse(m[2]);
      return cmd?.type === 'prompt' ? [{ pid: Number(m[1]), message: String(cmd.message ?? '') }] : [];
    });
  const jobs = () => lines(files.jobs).map((l) => JSON.parse(l));
  let n = 0;
  /** A Host-tool call from the fake agent of `pid`, resolved with the result Refract returned. */
  const hostCall = async (toolName, args, pid) => {
    const id = `hc-${++n}`;
    appendFileSync(files.calls, `${JSON.stringify({ type: 'host_tool_call', id, toolCallId: `t-${n}`, toolName, arguments: args, __pid: pid })}\n`);
    const hit = await until(() => records().find((r) => r.frame.type === 'host_tool_result' && r.frame.id === id), { timeoutMs: 20_000, label: `host_tool_result ${id}` });
    return { isError: hit.frame.isError === true, body: JSON.parse(hit.frame.result.content[0].text) };
  };
  const inject = (frame, pid) => appendFileSync(files.calls, `${JSON.stringify({ ...frame, __pid: pid })}\n`);

  let app;
  let cdp;
  try {
    const port = await getFreePort();
    app = await launchBuiltExeWithEnv(launcherExe, EXE, { port, dataDir, importSourceDir: path.join(dir, 'import'), pathPrepend: shimDir, logFile: path.join(dir, 'app.log'), extraEnv: env });
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
    assertExeMatchesProcess(app.targetPid, EXE, sha256OfFile(EXE));
    await cdp.waitFor(`!!window.refract?.chat`, { timeoutMs: 60_000, label: 'bridge mounted' });
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    const set = await cdp.evaluate(`window.refract.settings.setAutoHandoff(${autoHandoff})`);
    check(set.ok === true && set.value.autoHandoff === autoHandoff, `${name}: autoHandoff set to ${autoHandoff} before the Session starts`, set);
    await cdp.evaluate(`(() => { window.__ah = []; window.refract.onTokenGuardAutoHandoff((p) => window.__ah.push(p)); window.__goal = []; window.refract.goal.onUpdate((p) => window.__goal.push(p)); })()`);
    await addRepository(cdp, repoDir);
    const rowCount = `(Array.from(document.querySelectorAll('[data-repository-id]')).find((el) => el.textContent.includes(${JSON.stringify(repoName)}))?.querySelectorAll('li').length ?? 0)`;
    const rowsBefore = await cdp.evaluate(rowCount);
    await clickQuickCreate(cdp, repoName);
    const decline = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${decline}`, { timeoutMs: 15_000, label: 'trust prompt shown' });
    await cdp.click(decline);
    await cdp.waitFor(`(() => { const msg = document.querySelector('[aria-label="Message"]'); return ${rowCount} > ${rowsBefore} && !!msg && !msg.disabled; })()`, { timeoutMs: 60_000, label: 'Session added and composer enabled' });
    const session = await latestSessionIdAndName(cdp, repoName, []);
    const sid = session.id;
    await waitForSessionStatus(cdp, sid, 'idle');
    const list = await cdp.evaluate(`window.refract.sessions.list()`);
    check(list.ok && list.value.length === 1 && list.value[0].id === sid, `${name}: sessions.list() returns only the Session this script created`, list.value?.map((s) => s.id));
    const firstRecord = await until(() => records().find((r) => r.frame.type === 'set_host_tools'), { label: 'omp registered host tools' });
    const send = async (text) => {
      const r = await cdp.evaluate(`window.refract.chat.send(${JSON.stringify(sid)}, ${JSON.stringify(text)})`);
      if (!r.ok) throw new Error(`chat.send failed: ${JSON.stringify(r)}`);
    };
    const events = () => cdp.evaluate(`window.__ah`);
    const banner = (slot = 'long-conversation-banner') => cdp.evaluate(`document.querySelector('[data-slot="${slot}"]')?.innerText ?? ''`);
    const shot = (file) => cdp.screenshot(path.join(EVIDENCE, file));
    await body({ cdp, sid, pid: firstRecord.pid, firstRecord, records, prompts, jobs, hostCall, inject, send, events, banner, shot, files, dir });
  } catch (err) {
    check(false, `${name}: scenario ran to the end`, String(err?.stack ?? err));
    try {
      if (cdp) await cdp.screenshot(path.join(EVIDENCE, `${name}-error.png`));
    } catch {}
  } finally {
    cdp?.close?.();
    if (app) await stopLauncher(app.child).catch(() => {});
    for (const f of ['usage.db', 'usage.db-wal', 'usage.db-shm']) await removeWhenReleased(path.join(dataDir, f));
  }
}

const toolNames = (record) => (record.frame.tools ?? []).map((t) => t.name);
const hasNotice = (message) => message.includes('Long conversation:') && message.includes('refract_handoff') && message.includes(String(GRACE));
const SUMMARY = 'Summary: the parser is done, the lexer needs one more pass. Next: finish the lexer.';

/** The tool-path flow shared by A and C: cross the threshold, see the notice, call the tool, settle, check the replacement. */
async function toolHandoff(ctx, { withJob, checkChecklist }) {
  const { cdp, sid, pid, records, prompts, hostCall, inject, send, events, banner, shot, files } = ctx;
  const tag = withJob ? 'C' : 'A';
  check(toolNames(ctx.firstRecord).includes('refract_handoff'), `${tag}: refract_handoff is offered through set_host_tools`, toolNames(ctx.firstRecord));
  let before = null;
  const goalObjective = 'Ship the lexer';
  const goalBudget = 50000;
  if (checkChecklist) {
    const created = await hostCall('refract_checklist', { action: 'create', requestId: 'live-2670-create', title: 'Lexer', items: [{ text: 'Parse the input' }] }, pid);
    check(!created.isError && created.body.error === undefined && !!created.body.seenRev, `${tag}: the agent created the checklist`, created.body);
    const add = await hostCall('refract_checklist', { action: 'update', baseRev: created.body.seenRev, requestId: 'live-2670', ops: [{ op: 'add', item: { text: 'Write the lexer', owner: 'either', group: 'Build' } }] }, pid);
    check(!add.isError && add.body.error === undefined, `${tag}: the agent added a checklist row`, add.body);
    before = (await cdp.evaluate(`window.refract.checklist.get(${JSON.stringify(sid)})`)).value.checklist;
    // Away and Plan are one working-mode axis, so Away is the mode carried here.
    const mode = await cdp.evaluate(`window.refract.workingMode.set(${JSON.stringify(sid)}, 'away')`);
    check(mode.ok === true && mode.value.mode === 'away', `${tag}: Away mode was turned on before the handoff`, mode);
    // omp owns the goal: the frame is what the fake agent reports, and the app mirrors it.
    inject({ type: 'goal_updated', goal: { status: 'active', objective: goalObjective, tokensUsed: 120, tokenBudget: goalBudget } }, pid);
    const shown = await until(() => cdp.evaluate(`window.__goal.find((g) => g.goal?.objective === ${JSON.stringify(goalObjective)}) ?? null`), { label: 'goal update reached the renderer' });
    check(shown.goal.status === 'active' && shown.goal.tokenBudget === goalBudget, `${tag}: the active goal with a token budget is shown before the handoff`, shown);
  }
  await send(`work CALLS:${THRESHOLD + 1}${withJob ? ' SPAWN_JOB' : ''}`);
  await until(async () => (await events()).some((e) => e.phase === 'notified'), { label: 'notified event' });
  check(true, `${tag}: the threshold crossing emitted token-guard:auto-handoff notified`);
  let jobPid = null;
  let controlPid = null;
  if (withJob) {
    jobPid = (await until(() => ctx.jobs().find((j) => j.ompPid === pid), { label: 'fake job spawned' })).jobPid;
    const control = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore', windowsHide: true });
    controlPid = control.pid;
    check(alive(jobPid) && alive(controlPid), 'C: the bash-job child and the control process both run before the handoff', { jobPid, controlPid });
  }
  try {
    await send('next step HOLD');
    const withNotice = await until(() => prompts().find((p) => p.pid === pid && hasNotice(p.message)), { label: 'notice reached omp' });
    check(true, `${tag}: the next prompt carried the notice (call count, ${GRACE}, refract_handoff)`, withNotice.message.slice(0, 200));
    await sleep(500);
    await shot(`${tag === 'A' ? 'A-banner-setting-on' : 'C-banner'}.png`);
    // The banner only shows from 500 calls, past this run's notice and grace, so scenario H covers its automatic copy.
    const call = await hostCall('refract_handoff', { summary: SUMMARY }, pid);
    check(!call.isError && call.body.ok === true, `${tag}: refract_handoff was accepted`, call.body);
    inject({ __serve_settle__: true }, pid);
    const done = await until(async () => (await events()).find((e) => e.phase === 'done'), { timeoutMs: 60_000, label: 'done event' });
    check(done.forced === false && done.sessionId === sid, `${tag}: the handoff finished and was not forced`, done);
    await until(() => !alive(pid), { timeoutMs: 20_000, label: 'old fake omp exited' });
    check(!alive(pid), `${tag}: the old omp process exited`, pid);
    const replacement = await until(() => records().find((r) => r.frame.type === 'set_host_tools' && r.pid !== pid), { label: 'new omp registered host tools' });
    check(alive(replacement.pid), `${tag}: a new omp process started`, replacement.pid);
    const first = await until(() => prompts().find((p) => p.pid === replacement.pid), { label: 'first prompt of the new Conversation' });
    check(first.message.includes(SUMMARY) && /continue/i.test(first.message), `${tag}: the new Conversation's first prompt holds the summary and "continue"`, first.message.slice(0, 300));
    if (checkChecklist) {
      const after = (await cdp.evaluate(`window.refract.checklist.get(${JSON.stringify(sid)})`)).value.checklist;
      check(JSON.stringify(after.items ?? after) === JSON.stringify(before.items ?? before), `${tag}: the Session checklist is unchanged in the new Conversation`, { before, after });
      const cmds = commandsOf(files.debug).filter((c) => c.pid === replacement.pid);
      const kinds = cmds.map((c) => c.cmd.type);
      // The old omp exited, so the replacement is a fresh process that already opens a new Conversation: no new_session is sent.
      const iGoal = cmds.findIndex((c) => c.cmd.type === 'goal' && c.cmd.op === 'create');
      const iPrompt = kinds.indexOf('prompt');
      check(!kinds.includes('new_session') && iGoal >= 0 && iPrompt > iGoal, `${tag}: the replacement omp saw goal create, then the first prompt, with no new_session`, { kinds, iGoal, iPrompt });
      const created = cmds[iGoal]?.cmd;
      check(created?.objective === goalObjective && created?.token_budget === goalBudget, `${tag}: the goal was re-created with the same objective and token budget`, created);
      const listed = await cdp.evaluate(`window.refract.sessions.list()`);
      const carriedMode = listed.value?.find((s) => s.id === sid)?.workingMode;
      check(carriedMode === 'away', `${tag}: Away mode is still on in the new Conversation`, carriedMode);
    }
    if (withJob) {
      await until(() => !alive(jobPid), { timeoutMs: 20_000, label: 'job pid gone' });
      check(!alive(jobPid), 'C: the bash-job child is gone after the handoff', jobPid);
      check(alive(controlPid), 'C: the control process started outside omp survives the handoff', controlPid);
    }

  } finally {
    if (controlPid !== null) {
      try {
        process.kill(controlPid);
      } catch {}
    }
    if (jobPid !== null && alive(jobPid)) {
      try {
        process.kill(jobPid);
      } catch {}
    }
  }
}

async function scenarioB(ctx) {
  const { sid, pid, records, prompts, send, events } = ctx;
  await send(`work CALLS:${THRESHOLD + 1}`);
  const notified = await until(async () => (await events()).find((e) => e.phase === 'notified'), { label: 'notified event' });
  check(notified.forced === false, 'B: the threshold crossing notified the agent', notified);
  const summaryBefore = prompts().length;
  // The agent ignores the notice: 100 more calls in one turn put the settle at notice + grace.
  await send(`ignore the notice CALLS:${GRACE}`);
  const done = await until(async () => (await events()).find((e) => e.phase === 'done'), { timeoutMs: 90_000, label: 'forced done event' });
  check(done.forced === true && done.sessionId === sid, 'B: Refract handed off by itself, marked forced', done);
  const started = (await events()).find((e) => e.phase === 'started');
  check(started?.forced === true, 'B: the started event was forced', started);
  const oldPrompts = prompts().filter((p) => p.pid === pid).slice(summaryBefore);
  check(oldPrompts.length >= 2, 'B: after the ignored turn, Refract asked the old omp for a summary itself', oldPrompts.map((p) => p.message.slice(0, 80)));
  const replacement = await until(() => records().find((r) => r.frame.type === 'set_host_tools' && r.pid !== pid), { label: 'new omp registered host tools' });
  const first = await until(() => prompts().find((p) => p.pid === replacement.pid), { label: 'first prompt of the new Conversation' });
  check(/continue/i.test(first.message), 'B: the new Conversation received a first prompt asking to continue', first.message.slice(0, 300));
  await until(() => !alive(pid), { timeoutMs: 20_000, label: 'old fake omp exited' });
  check(!alive(pid), 'B: the old omp process exited', pid);
}

async function scenarioD(ctx) {
  const { pid, records, prompts, send, banner, shot, events, files } = ctx;
  check(!toolNames(ctx.firstRecord).includes('refract_handoff'), 'D: refract_handoff is not offered with the setting off', toolNames(ctx.firstRecord));
  await send('work CALLS:500');
  const text = await until(async () => {
    const t = await banner();
    return t.includes('Long Conversation') ? t : null;
  }, { timeoutMs: 60_000, label: 'long-conversation banner' });
  await sleep(500);
  await shot('D-banner-setting-off.png');
  check(!text.includes('Automatic handoff is on') && /Hand off/.test(text) && !text.includes('Hand off now'), 'D: today\'s banner shows (Hand off, no "Automatic handoff is on")', text);
  const promptsBefore = prompts().filter((p) => p.pid === pid).length;
  await send('next step');
  await until(() => prompts().filter((p) => p.pid === pid).length > promptsBefore, { label: 'next prompt reached omp' });
  check(!prompts().some((p) => p.message.includes('Long conversation:')), 'D: no notice rides any prompt', prompts().map((p) => p.message.slice(0, 80)));
  await send(`past the grace CALLS:${GRACE + 1}`);
  await sleep(6000);
  const seen = await events();
  check(seen.length === 0, 'D: no auto-handoff event fires after notice + grace calls', seen);
  check(alive(pid) && records().filter((r) => r.frame.type === 'set_host_tools').every((r) => r.pid === pid), 'D: the omp process was never replaced', records().map((r) => r.pid));
  void files;
}

/** A failed launch brings the old Conversation back, tells the agent, shows the error, and never retries by itself. */
async function scenarioF(ctx) {
  const { cdp, sid, pid, records, prompts, hostCall, inject, send, events, banner, shot, files } = ctx;
  await send(`work CALLS:${THRESHOLD + 1}`);
  await until(async () => (await events()).some((e) => e.phase === 'notified'), { label: 'notified event' });
  await send('next step HOLD');
  await until(() => prompts().find((p) => p.pid === pid && hasNotice(p.message)), { label: 'notice reached omp' });
  const call = await hostCall('refract_handoff', { summary: SUMMARY }, pid);
  check(!call.isError && call.body.ok === true, 'F: refract_handoff was accepted', call.body);
  inject({ __serve_settle__: true }, pid);
  const failedEvent = await until(async () => (await events()).find((e) => e.phase === 'failed'), { timeoutMs: 60_000, label: 'failed event' });
  const startedEvent = (await events()).find((e) => e.phase === 'started');
  check(failedEvent.sessionId === sid && !!failedEvent.reason && startedEvent?.conversationId === failedEvent.conversationId, 'F: the handoff failed on the same Conversation it started on, with a reason', { startedEvent, failedEvent });
  const replacement = await until(() => records().find((r) => r.frame.type === 'set_host_tools' && r.pid !== pid), { label: 'old Conversation relaunched' });
  const kinds = commandsOf(files.debug).filter((c) => c.pid === replacement.pid).map((c) => c.cmd.type);
  check(alive(replacement.pid) && !kinds.includes('new_session'), 'F: the old Conversation runs again (a new omp process, never sent new_session)', { pid: replacement.pid, kinds });
  await waitForSessionStatus(cdp, sid, 'idle');
  const listed = await cdp.evaluate(`window.refract.sessions.list()`);
  const snapshot = listed.value?.find((s) => s.id === sid);
  check(!!snapshot && snapshot.status !== 'stopped', 'F: the Session is not Stopped after the failed handoff', snapshot);
  const text = await until(async () => {
    const t = await banner('handoff-error');
    return t.includes('Hand off now') ? t : null;
  }, { label: 'banner with Hand off now' });
  await shot('F-banner-failed.png');
  check(/could not be launched/i.test(text), 'F: the banner shows the handoff error with Hand off now', text);
  await send('after the failure');
  const noticed = await until(() => prompts().find((p) => p.pid === replacement.pid && p.message.includes('Handoff failed')), { label: 'failure notice reached omp' });
  check(true, 'F: the agent received the failure notice on its next prompt', noticed.message.slice(0, 300));
  await waitForSessionStatus(cdp, sid, 'idle');
  const startsBefore = (await events()).filter((e) => e.phase === 'started').length;
  for (let i = 0; i < 2; i++) {
    await send(`past the grace CALLS:${GRACE + 1}`);
    await waitForSessionStatus(cdp, sid, 'idle');
  }
  await sleep(6000);
  const after = await events();
  const startsAfter = after.filter((e) => e.phase === 'started').length;
  check(startsBefore === 1 && startsAfter === 1, 'F: past notice + 100 calls no second automatic handoff starts', { startsBefore, startsAfter, phases: after.map((e) => e.phase) });
}

/** With Automatic handoff on and the notice threshold out of reach, the 500-call banner offers Hand off now. */
async function scenarioH(ctx) {
  const { send, banner, shot, inject, pid } = ctx;
  await send('work CALLS:500 HOLD');
  const text = await until(async () => {
    const t = await banner();
    return t.includes('Long Conversation') ? t : null;
  }, { timeoutMs: 60_000, label: 'long-conversation banner' });
  await shot('H-banner-automatic-on.png');
  check(text.includes('Automatic handoff is on') && text.includes('Hand off now'), 'H: the banner says "Automatic handoff is on" with Hand off now', text);
  inject({ __serve_settle__: true }, pid);
}

/** The Long Conversation chip with its Hand off button must stay inside a 280px Session pane while the Session works. */
async function scenarioG(ctx) {
  const { cdp, sid, send, inject, pid, shot } = ctx;
  await send('work CALLS:320 HOLD');
  const pane = `document.querySelector('[data-session-pane="${sid}"]')`;
  const chipOf = `(() => { const p = ${pane}; return p && Array.from(p.querySelectorAll('[data-slot="readout-chip"]')).find((c) => c.textContent.includes('Long Conversation')); })()`;
  await until(() => cdp.evaluate(`!!${chipOf}`), { timeoutMs: 60_000, label: 'Long Conversation chip shown' });
  await cdp.evaluate(`(() => { const p = ${pane}; p.style.flex = 'none'; p.style.width = '280px'; p.style.maxWidth = '280px'; p.style.minWidth = '0'; })()`);
  await sleep(500);
  const m = await cdp.evaluate(`(() => {
    const p = ${pane}; const c = ${chipOf};
    const b = c.querySelector('button[aria-label="Hand off this Conversation"]');
    const r = (el) => { const x = el.getBoundingClientRect(); return { left: x.left, right: x.right, width: x.width }; };
    return { pane: r(p), chip: r(c), row: r(c.parentElement), button: r(b), reasonText: c.querySelector('.sr-only[id]')?.textContent ?? null };
  })()`);
  await shot('chip-280px.png');
  measures.chip280 = m;
  const eps = 0.5;
  check(Math.abs(m.pane.width - 280) <= 1, 'G: the Session pane was narrowed to 280px', m);
  check(m.chip.right <= m.pane.right + eps && m.chip.left >= m.pane.left - eps, 'G: the chip sits inside the 280px pane', m);
  check(m.button.width > 0 && m.button.left >= m.pane.left - eps && m.button.right <= m.pane.right + eps, 'G: the Hand off button is fully inside the pane', m);
  check(m.button.right <= m.row.right + eps && m.chip.right <= m.row.right + eps, 'G: the chip and the button are not clipped by the Status line', m);
  check(m.reasonText !== null && m.reasonText.length > 0, 'G: the chip carries a reason while the Session works', m);
  inject({ __serve_settle__: true }, pid);
}

let crashed = null;
const head = gitHead(REPO_ROOT);
try {
  const realHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  check(head === realHead, 'recorded gitHead equals git rev-parse HEAD', { head, realHead });
  await withApp('A', {}, (ctx) => toolHandoff(ctx, { withJob: false, checkChecklist: true }));
  await withApp('B', {}, scenarioB);
  await withApp('C', {}, (ctx) => toolHandoff(ctx, { withJob: true, checkChecklist: true }));
  await withApp('D', { autoHandoff: false }, scenarioD);
  await withApp('F', { extraEnv: { REFRACT_TEST_AUTO_HANDOFF_FAIL_LAUNCH: '1' } }, scenarioF);
  await withApp('H', { extraEnv: { REFRACT_TEST_AUTO_HANDOFF_CALLS: '1000' } }, scenarioH);
  await withApp('G', { autoHandoff: false }, scenarioG);
} catch (err) {
  crashed = err;
  console.error(err);
}
const failed = results.filter((r) => !r.ok);
writeFileSync(path.join(EVIDENCE, 'report.json'), JSON.stringify({ gitHead: head, exe: EXE, threshold: THRESHOLD, results, measures, crashed: crashed ? String(crashed?.stack ?? crashed) : null }, null, 2));
writeFileSync(
  path.join(EVIDENCE, 'sha256.json'),
  JSON.stringify({ exe: sha256OfFile(EXE), script: sha256OfFile(fileURLToPath(import.meta.url)), fakeOmp: sha256OfFile(path.join(__dirname, 'verify-tauri-fake-omp.mjs')), fakeOmpServe: sha256OfFile(path.join(__dirname, 'verify-tauri-fake-omp-serve.mjs')) }, null, 2)
);
console.log(failed.length === 0 && !crashed ? 'RESULT: PASS' : `RESULT: FAIL (${failed.length} failed${crashed ? ', crashed' : ''})`);
process.exit(failed.length === 0 && !crashed ? 0 : 1);

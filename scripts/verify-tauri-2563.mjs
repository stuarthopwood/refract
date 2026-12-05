#!/usr/bin/env node
// Live CDP check for the Auto-prewalk switch, styled notice rows and the suggest-mode ask (#2563, SC-130 to SC-134).
// A fake omp plays the agent: `PREWALK_NOTICE:<key>` in a prompt makes it send that prewalk notice, `HOLD` keeps the turn open,
// `GOAL_ON` makes a goal live, and `/prewalk` / `/prewalk off` get omp's command_output wording (verify-tauri-fake-omp-serve.mjs).
// No real-model judge arm: the pill and `/prewalk` are driven through the fake. The image-prompt reason is driven by sending a PNG
// through `chat.send`; NOT covered here: the real omp's own router.
// Two launches, each with its own data dir and a scratch PI_CODING_AGENT_DIR beside it (the off->on migration runs only then):
//   1: empty config store, Settings > Models reads On.   2: store seeded `prewalk.auto: off`, which becomes On once; the rest runs here.
// Usage: REFRACT_2563_ROOT=<task folder> REFRACT_2563_EXE=<private exe copy> node scripts/verify-tauri-2563.mjs

import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2563_ROOT;
const EXE = process.env.REFRACT_2563_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2563_ROOT and REFRACT_2563_EXE');
const EVIDENCE = path.join(ROOT, 'evidence');
for (const d of ['import', 'shim', 'launcher', 'repo', 'fake', 'evidence']) mkdirSync(path.join(ROOT, d), { recursive: true });

const SENTENCES = {
  armed: "I'll plan this first, then hand the build to a cheaper model.",
  direct: "I'll answer this myself.",
  primary: "I'll carry on with the main model.",
  'below-threshold': "I'll carry on as normal; a plan wasn't worth it here.",
  suggested: 'I feel this should be planned out first then implemented. Would you like me to do that?'
};
const UNKNOWN_TEXT = 'Auto-prewalk: the router is warming up';
const STOPPED_REASON = 'Start the agent to use Goal and Prewalk.';
const GOAL_REASON = 'Exit the goal to arm Prewalk.';
const FINISHED_REASON = 'That turn has already finished.';
const REATTACH_REASON = 'Re-attach and resend from the composer.';

const transcript = [];
const failures = [];
const log = (step, value) => transcript.push({ step, at: new Date().toISOString(), value });
const check = (ok, what, detail) => {
  log(`${ok ? 'PASS' : 'FAIL'}: ${what}`, detail);
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`);
  if (!ok) failures.push(`${what}: ${JSON.stringify(detail)}`);
};

const readStore = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
};
const exeSha = sha256OfFile(EXE);
const launcherExe = buildLauncher(path.join(ROOT, 'launcher'));
const shimDir = path.join(ROOT, 'shim');
buildOmpShim(shimDir);

/** Starts the exe on a fresh data dir and agent dir with a config store seeded as given; returns what a run needs. */
async function launch(name, seed) {
  const dir = path.join(ROOT, name);
  for (const d of ['data', 'agent']) mkdirSync(path.join(dir, d), { recursive: true });
  writeFileSync(path.join(dir, 'agent', 'config.yml'), '');
  const storeFile = path.join(dir, 'config-store.json');
  const debugLog = path.join(dir, 'invocations.log');
  writeFileSync(storeFile, JSON.stringify(seed));
  writeFileSync(debugLog, '');
  const env = {
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath,
    REFRACT_FAKE_OMP_SCENARIO: 'conversations-1861',
    REFRACT_FAKE_OMP_SERVE_ROOT: path.join(dir, 'serve'),
    REFRACT_FAKE_OMP_SERVE_COMMANDS: 'prewalk=off',
    REFRACT_FAKE_OMP_DEBUG_LOG: debugLog,
    REFRACT_FAKE_OMP_CONFIG_STORE: storeFile,
    REFRACT_FAKE_OMP_CONFIG_LIST: '1',
    REFRACT_FAKE_OMP_MODEL_CATALOG: path.join(__dirname, 'fixtures', 'model-catalogs', 'chat-1069.json'),
    PI_CODING_AGENT_DIR: path.join(dir, 'agent')
  };
  const port = await getFreePort();
  const appLog = path.join(dir, 'app.log');
  const app = await launchBuiltExeWithEnv(launcherExe, EXE, { port, dataDir: path.join(dir, 'data'), importSourceDir: path.join(ROOT, 'import'), pathPrepend: shimDir, logFile: appLog, extraEnv: env });
  const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
  if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
  try {
    assertExeMatchesProcess(app.targetPid, EXE, exeSha);
    check(true, `${name}: the running process is the exe copy this run hashed`, { pid: app.targetPid, exeSha });
  } catch (err) {
    check(false, `${name}: the running process is the exe copy this run hashed`, String(err));
  }
  return { app, cdp, storeFile, debugLog, appLog };
}

const openSettingsModels = async (cdp) => {
  await cdp.waitFor(`!!document.querySelector('[aria-label="Settings"]')`, { timeoutMs: 60_000, label: 'Settings button' }).catch(async (err) => {
    await cdp.screenshot(path.join(EVIDENCE, 'debug-no-settings.png'));
    log('body', await cdp.evaluate(`document.body.innerText.slice(0, 1500)`));
    throw err;
  });
  await cdp.click(`document.querySelector('[aria-label="Settings"]')`);
  await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 15_000, label: 'Settings opened' });
  await cdp.click(`Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === 'Models')`);
  await cdp.waitFor(`!!${segment('Suggest')}`, { timeoutMs: 30_000, label: 'Auto-prewalk row mounted' });
  await cdp.evaluate(`${segment('Suggest')}.scrollIntoView({ block: 'center' })`);
  await sleep(300);
};
/** One segment of the Auto-prewalk ToggleGroup (the only group with a Suggest segment). */
const segment = (label) => `Array.from(Array.from(document.querySelectorAll('[data-slot="toggle-group"]')).find((g) => g.textContent.includes('Suggest'))?.querySelectorAll('[data-slot="toggle-group-item"]') ?? []).find((el) => el.textContent.trim() === ${JSON.stringify(label)})`;
const selected = (cdp) => cdp.evaluate(`Array.from(Array.from(document.querySelectorAll('[data-slot="toggle-group"]')).find((g) => g.textContent.includes('Suggest')).querySelectorAll('[data-slot="toggle-group-item"]')).filter((el) => el.getAttribute('data-state') === 'on').map((el) => el.textContent.trim())`);

/** The welcome screen has no Settings button, so each launch adds a scratch project first. */
async function addScratchRepo(cdp, repoDir) {
  await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
  await addRepository(cdp, repoDir);
}

async function runFresh() {
  const run = await launch('fresh', {});
  try {
    await addScratchRepo(run.cdp, makeScratchRepo(path.join(ROOT, 'repo-fresh'), 'verify-2563-fresh'));
    await openSettingsModels(run.cdp);
    await run.cdp.waitFor(`${segment('On')}?.getAttribute('data-state') === 'on'`, { timeoutMs: 20_000, label: 'On selected' }).catch(() => {});
    const on = await selected(run.cdp);
    check(on.length === 1 && on[0] === 'On', 'a fresh install shows Auto-prewalk On (SC-130)', on);
    await run.cdp.screenshot(path.join(EVIDENCE, '01-fresh-on.png'));
  } finally {
    await run.cdp.close?.();
    await stopLauncher(run.app.child);
  }
}

async function runMain() {
  const run = await launch('main', { 'prewalk.auto': 'off', modelRoles: { default: 'github-copilot/claude-fable-5' } });
  const { cdp, storeFile, debugLog, appLog } = run;
  const shot = (name) => cdp.screenshot(path.join(EVIDENCE, name));
  const stored = () => readStore(storeFile)['prewalk.auto'];
  const received = () => readFileSync(debugLog, 'utf8').split('\n').filter((l) => / RECV /.test(l));
  const chatSends = () => (readFileSync(appLog, 'utf8').match(/refract_request chat\.send ->/g) ?? []).length;
  const body = () => cdp.evaluate(`document.body.innerText`);
  const count = async (text) => (await body()).split(text).length - 1;
  try {
    // 1: a preset `off` becomes `on` once (SC-130), then each choice writes through `config set`.
    const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2563');
    const repoName = path.basename(repoDir);
    await addScratchRepo(cdp, repoDir);
    await openSettingsModels(cdp);
    for (let i = 0; i < 80 && stored() !== 'on'; i++) await sleep(250);
    check(stored() === 'on', 'a preset `off` in the scratch OMP config becomes `on` once (SC-130)', stored());
    await cdp.waitFor(`${segment('On')}?.getAttribute('data-state') === 'on'`, { timeoutMs: 20_000, label: 'On selected after migration' }).catch(() => {});
    check(JSON.stringify(await selected(cdp)) === '["On"]', 'Settings > Models then shows On', await selected(cdp));
    for (const [label, value] of [['Suggest', 'suggest'], ['Off', 'off'], ['Suggest', 'suggest']]) {
      // The row is aria-disabled until the token guard store has loaded and while a write is in flight.
      await cdp.waitFor(`${segment(label)}?.getAttribute('aria-disabled') !== 'true'`, { timeoutMs: 60_000, label: `${label} segment enabled` });
      await cdp.click(segment(label));
      for (let i = 0; i < 40 && stored() !== value; i++) await sleep(250);
      check(stored() === value, `choosing ${label} writes prewalk.auto=${value} through config set (FR-590)`, stored());
    }
    await shot('02-settings-suggest.png');
    await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
    // Session with the fake omp.
    await clickQuickCreate(cdp, repoName);
    const decline = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${decline}`, { timeoutMs: 15_000, label: 'trust prompt' });
    await cdp.click(decline);
    await cdp.waitFor(`(() => { const m = document.querySelector('[aria-label="Message"]'); return !!m && !m.disabled; })()`, { timeoutMs: 60_000, label: 'composer enabled' });
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');

    /** Types and sends; waits for the chat.send to return before the next, since a held send was typed over in #2672. */
    const send = async (text) => {
      const before = chatSends();
      await cdp.typeIntoByLabel('Message', text);
      await sleep(400);
      await cdp.pressEnter();
      await sleep(900);
      if (((await cdp.evaluate(`document.querySelector('[aria-label="Message"]')?.value ?? ''`)) || '').trim() !== '') await cdp.pressEnter();
      const deadline = Date.now() + 60_000;
      while (chatSends() === before) {
        if (Date.now() > deadline) throw new Error(`${text}: chat.send never returned`);
        await sleep(250);
      }
      await sleep(600);
    };
    const pill = `Array.from(document.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent).includes('Prewalk armed'))`;
    const pillShown = () => cdp.evaluate(`!!(${pill})`);
    const askButton = (label) => `Array.from(Array.from(document.querySelectorAll('[role="group"]')).filter((g) => g.textContent.includes(${JSON.stringify(SENTENCES.suggested)})).at(-1)?.querySelectorAll('button') ?? []).find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
    const lastAskText = () => cdp.evaluate(`Array.from(document.querySelectorAll('[role="group"]')).filter((g) => g.textContent.includes(${JSON.stringify(SENTENCES.suggested)})).at(-1)?.textContent ?? ''`);
    const stopTurn = async () => {
      await cdp.evaluate(`window.refract.chat.stop(${JSON.stringify(session.id)})`);
      await waitForSessionStatus(cdp, session.id, 'idle');
    };

    // 2: the five notice texts each draw their own row; an unknown text draws OMP's own words (SC-131).
    for (const key of ['direct', 'primary', 'below-threshold']) {
      await send(`say ${key} PREWALK_NOTICE:${key}`);
      await cdp.waitFor(`document.body.innerText.includes(${JSON.stringify(SENTENCES[key])})`, { timeoutMs: 20_000, label: `${key} row` });
      check(true, `the ${key} notice draws its styled sentence`, SENTENCES[key]);
    }
    await send('say unknown PREWALK_NOTICE:unknown');
    await cdp.waitFor(`document.body.innerText.includes(${JSON.stringify(UNKNOWN_TEXT)})`, { timeoutMs: 20_000, label: 'unknown notice' });
    check((await count(UNKNOWN_TEXT)) >= 1 && (await count(SENTENCES.direct)) === 1, 'an unknown prewalk text draws the generic row with OMP\'s own words', {});
    await shot('03-notice-rows.png');
    check(!(await pillShown()), 'the pill shows no Prewalk armed before anything armed it', {});
    await send('say armed PREWALK_NOTICE:armed');
    await cdp.waitFor(`document.body.innerText.includes(${JSON.stringify(SENTENCES.armed)})`, { timeoutMs: 20_000, label: 'armed row' });
    check(true, 'the armed notice draws its styled sentence', SENTENCES.armed);
    await cdp.waitFor(`!!(${pill})`, { timeoutMs: 15_000, label: 'pill armed' }).catch(() => {});
    check(await pillShown(), 'the pill reads Prewalk armed after the armed notice (FR-595)', {});
    await shot('04-armed-pill.png');

    // 3: `/prewalk off` and `/prewalk` follow OMP's reply on the pill.
    await send('/prewalk off');
    await cdp.waitFor(`!(${pill})`, { timeoutMs: 15_000, label: 'pill disarmed' }).catch(() => {});
    check(!(await pillShown()), '/prewalk off clears the pill from OMP\'s `Prewalk off:` reply', {});
    await send('/prewalk');
    await cdp.waitFor(`!!(${pill})`, { timeoutMs: 15_000, label: 'pill re-armed' }).catch(() => {});
    check(await pillShown(), '/prewalk arms the pill from OMP\'s `Prewalk on:` reply', {});
    await send('/prewalk off');
    await cdp.waitFor(`!(${pill})`, { timeoutMs: 15_000, label: 'pill disarmed 2' }).catch(() => {});

    // 4: suggest mode, the Yes path through the keyboard: stop, /prewalk, resend the same prompt (FR-601).
    const yesPrompt = 'plan the migration PREWALK_NOTICE:suggested HOLD';
    await send(yesPrompt);
    await waitForSessionStatus(cdp, session.id, 'working');
    await cdp.waitFor(`!!(${askButton('Yes')})`, { timeoutMs: 20_000, label: 'suggest ask shown' });
    check((await body()).includes(SENTENCES.suggested), 'a suggested notice asks the question with Yes and No (SC-132)', {});
    check(await cdp.evaluate(`!${askButton('Yes')}.hasAttribute('aria-disabled') && !${askButton('No')}.hasAttribute('aria-disabled')`), 'on a running turn both buttons are enabled', {});
    await shot('05-suggest-ask.png');
    const sendsBefore = chatSends();
    await cdp.evaluate(`${askButton('Yes')}.focus()`);
    await cdp.pressEnter();
    for (let i = 0; i < 80 && chatSends() < sendsBefore + 2; i++) await sleep(250);
    await sleep(1200);
    const frames = received();
    check(chatSends() >= sendsBefore + 2, 'Yes sends /prewalk then the prompt again', { sends: chatSends() - sendsBefore });
    check(frames.some((f) => f.includes('/prewalk')) && frames.filter((f) => f.includes(yesPrompt)).length >= 2, 'omp received /prewalk and the same prompt a second time', { n: frames.filter((f) => f.includes(yesPrompt)).length });
    check((await lastAskText()).includes('You chose'), 'the answered row reads "You chose ..." with no buttons left', await lastAskText());
    check(await pillShown(), 'the pill reads Prewalk armed after Yes', {});
    await shot('06-suggest-yes.png');
    await stopTurn();
    await send('/prewalk off');

    // 5: the No path, keyboard only; the turn keeps running (FR-601).
    await send('second request PREWALK_NOTICE:suggested HOLD');
    await waitForSessionStatus(cdp, session.id, 'working');
    await cdp.waitFor(`!!(${askButton('No')})`, { timeoutMs: 20_000, label: 'second ask' });
    const sendsNo = chatSends();
    await cdp.evaluate(`${askButton('No')}.focus()`);
    await cdp.pressEnter();
    await sleep(1000);
    check((await lastAskText()).includes('You chose') && chatSends() === sendsNo, 'No answers the row and sends nothing; the turn keeps running (FR-601)', await lastAskText());
    check(await cdp.evaluate(`document.querySelector('[aria-label="Message"]') !== null`) && (await cdp.evaluate(`window.refract.sessions.list().then((r) => r.ok && r.value.find((s) => s.id === ${JSON.stringify(session.id)})?.status === 'working')`)) === true, 'the Session is still working after No', {});
    await stopTurn();

    // 5b: a prompt that carried an image cannot be resent unchanged, so Yes/No are disabled with the re-attach reason (FR-602).
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const sent = await cdp.evaluate(`window.refract.chat.send(${JSON.stringify(session.id)}, 'with picture PREWALK_NOTICE:suggested HOLD', [{ type: 'image', mimeType: 'image/png', data: ${JSON.stringify(PNG)} }]).then((r) => r.ok)`);
    check(sent === true, 'a prompt with an image was sent through chat.send', sent);
    await waitForSessionStatus(cdp, session.id, 'working');
    await cdp.waitFor(`document.body.innerText.includes(${JSON.stringify(REATTACH_REASON)})`, { timeoutMs: 20_000, label: 'reattach reason' }).catch(() => {});
    const imaged = await cdp.evaluate(`[${askButton('Yes')}?.getAttribute('aria-disabled'), ${askButton('No')}?.getAttribute('aria-disabled')]`);
    check(imaged[0] === 'true' && imaged[1] === 'true' && (await lastAskText()).includes(REATTACH_REASON), 'for a prompt with an image both buttons are disabled with the re-attach reason', await lastAskText());
    await shot('05b-image-disabled.png');
    await stopTurn();

    // 6: disabled reasons (FR-602): a finished turn, then an active goal, then a stopped agent.
    await send('third request PREWALK_NOTICE:suggested');
    await cdp.waitFor(`!!(${askButton('Yes')})`, { timeoutMs: 20_000, label: 'finished ask' });
    const finished = await cdp.evaluate(`[${askButton('Yes')}.getAttribute('aria-disabled'), ${askButton('No')}.getAttribute('aria-disabled')]`);
    check(finished[0] === 'true' && finished[1] === 'true' && (await lastAskText()).includes(FINISHED_REASON), 'for a finished turn both buttons are disabled with the reason', await lastAskText());
    const sendsFinished = chatSends();
    await cdp.evaluate(`${askButton('Yes')}.click()`);
    await sleep(800);
    check(chatSends() === sendsFinished, 'a click on a disabled Yes sends nothing', {});
    await shot('07-finished-disabled.png');

    await send('goal request PREWALK_NOTICE:suggested HOLD GOAL_ON');
    await waitForSessionStatus(cdp, session.id, 'working');
    await cdp.waitFor(`(${askButton('Yes')})?.getAttribute('aria-disabled') === 'true' && document.body.innerText.includes(${JSON.stringify(GOAL_REASON)})`, { timeoutMs: 20_000, label: 'goal reason' }).catch(() => {});
    check((await lastAskText()).includes(GOAL_REASON), 'with an active goal the buttons are disabled with the goal reason', await lastAskText());
    await shot('08-goal-disabled.png');

    await cdp.evaluate(`window.refract.sessions.stopAgent(${JSON.stringify(session.id)})`);
    await waitForSessionStatus(cdp, session.id, 'stopped');
    await cdp.waitFor(`document.body.innerText.includes(${JSON.stringify(STOPPED_REASON)})`, { timeoutMs: 20_000, label: 'stopped reason' }).catch(() => {});
    check((await lastAskText()).includes(STOPPED_REASON), 'for a stopped agent the buttons are disabled with the start-the-agent reason', await lastAskText());
    await shot('09-stopped-disabled.png');
  } finally {
    await cdp.close?.();
    await stopLauncher(run.app.child);
  }
}

let crashed = null;
try {
  log('provenance', { gitHead: gitHead(REPO_ROOT), exe: EXE, exeSha256: exeSha });
  await runFresh();
  await runMain();
} catch (err) {
  crashed = err;
  console.error(err);
  log('CRASH', String(err?.stack ?? err));
}
writeFileSync(path.join(EVIDENCE, 'transcript.json'), JSON.stringify(transcript, null, 2));
for (const name of ['fresh', 'main']) {
  const file = path.join(ROOT, name, 'invocations.log');
  if (existsSync(file)) writeFileSync(path.join(EVIDENCE, `${name}-invocations.log`), readFileSync(file));
}
console.log(failures.length === 0 && !crashed ? 'RESULT: PASS' : `RESULT: FAIL (${failures.length} failed${crashed ? ', crashed' : ''})`);
process.exit(failures.length === 0 && !crashed ? 0 : 1);

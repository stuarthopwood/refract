#!/usr/bin/env node
// Live CDP check for Stage titles: each Stage shows its synthesised title, else its agent names, and never the first line
// of the brief that every Stage of one turn shares. The fake omp (verify-tauri-fake-omp.mjs) plays stages-2557.jsonl and
// answers the `tiny`-role print calls from verify-tauri-fake-omp-print.mjs: Stage 1's reply is slow, Stage 2's quick, Stage 3's fails.
// Usage: REFRACT_2557_ROOT=<task folder> REFRACT_2557_EXE=<private exe copy> node scripts/verify-tauri-2557.mjs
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
const ROOT = process.env.REFRACT_2557_ROOT;
const EXE = process.env.REFRACT_2557_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2557_ROOT and REFRACT_2557_EXE');
const EVIDENCE = path.join(ROOT, 'evidence');
for (const d of ['import', 'shim', 'launcher', 'repo', 'data', 'agent', 'evidence']) mkdirSync(path.join(ROOT, d), { recursive: true });

const DOT = '\u00b7';
const TINY = 'example-provider/example-tiny-1';
const SLOW_MS = 8000;
const TITLE_1 = 'Audit the login and session flow';
const TITLE_2 = 'Fix the flaky build and lint';
const FALLBACK_1 = `Stage 1 ${DOT} AuditLogin, AuditSession`;
const FALLBACK_3 = `Stage 3 ${DOT} FlakeProbe, FlakeRetry`;
const SHARED_LINE = /Release 4\.2|hardening|Shared background/i;
const PROMPT = 'Run the three release checks.';

const transcript = [];
const failures = [];
const log = (step, value) => transcript.push({ step, at: new Date().toISOString(), value });
const check = (ok, what, detail) => {
  log(`${ok ? 'PASS' : 'FAIL'}: ${what}`, detail);
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`);
  if (!ok) failures.push(`${what}: ${JSON.stringify(detail)}`);
};

const exeSha = sha256OfFile(EXE);
const launcherExe = buildLauncher(path.join(ROOT, 'launcher'));
const shimDir = path.join(ROOT, 'shim');
buildOmpShim(shimDir);
const printLog = path.join(ROOT, 'print-calls.log');
const repliesFile = path.join(ROOT, 'print-replies.json');
const storeFile = path.join(ROOT, 'config-store.json');
writeFileSync(printLog, '');
writeFileSync(path.join(ROOT, 'agent', 'config.yml'), '');
// `tiny` differs from `default`, or the synthesis makes no call (resolve_tiny_selector).
writeFileSync(storeFile, JSON.stringify({ modelRoles: { default: 'example-provider/example-model-1', tiny: TINY } }));
writeFileSync(
  repliesFile,
  JSON.stringify({
    AuditLogin: { reply: { stageTitle: TITLE_1, overallGoal: 'Audit login and sessions.', roles: ['Login auditor', 'Session auditor'] }, delayMs: SLOW_MS },
    FixBuild: { reply: { stageTitle: TITLE_2, overallGoal: 'Fix the build.', roles: ['Build fixer', 'Lint fixer'] }, delayMs: 1000 },
    FlakeProbe: null
  })
);

const printCalls = () =>
  readFileSync(printLog, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
const synthesisCalls = () => printCalls().filter((c) => c.kind === 'synthesis');

async function launch() {
  const env = {
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath,
    REFRACT_FAKE_OMP_SCENARIO: 'stages-2557',
    REFRACT_FAKE_OMP_CONFIG_STORE: storeFile,
    REFRACT_FAKE_OMP_CONFIG_LIST: '1',
    REFRACT_FAKE_OMP_PRINT_LOG: printLog,
    REFRACT_FAKE_OMP_PRINT_REPLIES: repliesFile,
    REFRACT_FAKE_OMP_DEBUG_LOG: path.join(ROOT, 'invocations.log'),
    PI_CODING_AGENT_DIR: path.join(ROOT, 'agent')
  };
  const port = await getFreePort();
  const app = await launchBuiltExeWithEnv(launcherExe, EXE, {
    port,
    dataDir: path.join(ROOT, 'data'),
    importSourceDir: path.join(ROOT, 'import'),
    pathPrepend: shimDir,
    logFile: path.join(ROOT, 'app.log'),
    extraEnv: env
  });
  const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
  if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
  try {
    assertExeMatchesProcess(app.targetPid, EXE, exeSha);
    check(true, 'the running process is the exe copy this run hashed', { pid: app.targetPid, exeSha });
  } catch (err) {
    check(false, 'the running process is the exe copy this run hashed', String(err));
  }
  return { app, cdp };
}

/** The Stage headings drawn in the transcript, in order: "Stage N" plus the "· title" span the header renders after it. */
const HEADINGS_JS = `Array.from(document.querySelectorAll('[aria-label="Transcript"] [role="group"][data-status]')).map((g) => {
  const num = Array.from(g.querySelectorAll('span')).find((s) => /^Stage \\d+$/.test(s.textContent.trim()));
  if (!num) return null;
  const sep = num.nextElementSibling;
  const title = sep && sep.getAttribute('aria-hidden') === 'true' ? sep.nextElementSibling : null;
  return title ? num.textContent.trim() + ' \\u00b7 ' + title.textContent.trim() : num.textContent.trim();
}).filter(Boolean)`;
const stageTitles = (cdp) => cdp.evaluate(HEADINGS_JS);
const waitForTitles = (cdp, predicate, label, timeoutMs = 30_000) => cdp.waitFor(`(${predicate})(${HEADINGS_JS})`, { timeoutMs, label });

async function run() {
  const { app, cdp } = await launch();
  try {
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, {
      timeoutMs: 60_000,
      label: 'Readiness green'
    });
    const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2557');
    const repoName = path.basename(repoDir);
    await addRepository(cdp, repoDir);
    await clickQuickCreate(cdp, repoName);
    const decline = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${decline}`, { timeoutMs: 15_000, label: 'trust prompt' }).then(() => cdp.click(decline), () => {});
    await cdp.waitFor(`(() => { const m = document.querySelector('[aria-label="Message"]'); return !!m && !m.disabled; })()`, { timeoutMs: 60_000, label: 'composer enabled' });
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');

    await cdp.typeIntoByLabel('Message', PROMPT);
    await sleep(400);
    await cdp.pressEnter();
    const sentAt = Date.now();

    // Stage 1 first appears with its agent names: its reply is held for SLOW_MS.
    await waitForTitles(cdp, `(titles) => titles.length >= 1`, 'Stage 1 row');
    const firstSeen = await stageTitles(cdp);
    check(firstSeen[0] === FALLBACK_1 && Date.now() - sentAt < SLOW_MS, 'before the title arrives, Stage 1 reads its agent names', firstSeen);
    await cdp.screenshot(path.join(EVIDENCE, '01-fallback-agent-names.png'));

    await waitForTitles(cdp, `(titles) => titles.length >= 3`, 'three Stage rows');
    const settledEarly = await stageTitles(cdp);
    check(settledEarly[2] === FALLBACK_3, 'Stage 3 (reply fails later) reads its agent names', settledEarly);

    await waitForTitles(cdp, `(titles) => titles[0] === ${JSON.stringify(`Stage 1 ${DOT} ${TITLE_1}`)}`, 'Stage 1 title arrives', SLOW_MS + 30_000);
    await waitForTitles(cdp, `(titles) => titles[1] === ${JSON.stringify(`Stage 2 ${DOT} ${TITLE_2}`)}`, 'Stage 2 title arrives');
    const titles = await stageTitles(cdp);
    check(titles[0] === `Stage 1 ${DOT} ${TITLE_1}` && titles[1] === `Stage 2 ${DOT} ${TITLE_2}`, 'Stages 1 and 2 show their own synthesised titles', titles);
    check(new Set(titles.slice(0, 2)).size === 2, 'the two Stages that share one brief have distinct titles', titles);
    await cdp.screenshot(path.join(EVIDENCE, '02-synthesised-titles.png'));

    // The failing call has been made by now; give its (non-)reply time to land before asserting the fallback holds.
    const deadline = Date.now() + 30_000;
    while (synthesisCalls().length < 3 && Date.now() < deadline) await sleep(250);
    await sleep(3000);
    const final = await stageTitles(cdp);
    check(final[2] === FALLBACK_3, 'after its reply fails, Stage 3 still reads its agent names', final);
    check(final.length === 3 && !final.some((t) => SHARED_LINE.test(t)), 'no Stage title repeats the shared brief line', final);
    await cdp.screenshot(path.join(EVIDENCE, '03-failed-reply-fallback.png'));

    const calls = synthesisCalls();
    check(calls.length === 3, 'one tiny call per task() call (three task() calls, three synthesis calls)', calls);
    check(calls.every((c) => c.model === TINY), `every synthesis call ran on the seeded tiny role ${TINY}`, calls.map((c) => c.model));
    check(
      JSON.stringify(calls.map((c) => c.agents[0]).sort()) === JSON.stringify(['AuditLogin', 'FixBuild', 'FlakeProbe']) && calls.every((c) => c.hasContext),
      'each call carried its own agents and the shared context',
      calls.map((c) => ({ first: c.agents[0], hasContext: c.hasContext }))
    );
  } finally {
    await cdp.close?.();
    await stopLauncher(app.child);
  }
}

let crashed = null;
try {
  log('provenance', { gitHead: gitHead(REPO_ROOT), exe: EXE, exeSha256: exeSha });
  await run();
} catch (err) {
  crashed = err;
  console.error(err);
  log('CRASH', String(err?.stack ?? err));
}
writeFileSync(path.join(EVIDENCE, 'transcript.json'), JSON.stringify(transcript, null, 2));
if (existsSync(printLog)) writeFileSync(path.join(EVIDENCE, 'print-calls.log'), readFileSync(printLog));
console.log(failures.length === 0 && !crashed ? 'RESULT: PASS' : `RESULT: FAIL (${failures.length} failed${crashed ? ', crashed' : ''})`);
process.exit(failures.length === 0 && !crashed ? 0 : 1);

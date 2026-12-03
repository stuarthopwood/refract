// Relaunch phase of scripts/verify-tauri-1988.mjs (#2160): the Asked-user line rebuilt from saved history, not from a live card.
// Launch 1 only has to leave a persisted Conversation (`persistConversation`); launch 2 replays asked-line-2160-reopen.jsonl.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';

const LINES = `Array.from(document.querySelectorAll('div[role=group][aria-label^="Questions from the agent"]'))`;
const squash = (expr) => `(${expr})?.textContent.replace(/\\s+/g, ' ').replace(/(Expand|Collapse)$/, '').trim() ?? null`;

/** Sends one prompt so the settle persists `current_conversation`, and returns that file (the reopen tape reattaches to it). */
export async function persistConversation(cdp, sessionId) {
  await cdp.typeIntoByLabel('Message', 'noted');
  await cdp.clickByLabel('Send message');
  return cdp.waitFor(`window.refract.sessions.list().then((r) => (r.ok ? (r.value.find((s) => s.id === ${JSON.stringify(sessionId)})?.currentConversation ?? null) : null))`, { timeoutMs: 40_000, label: 'Session has a persisted Conversation' });
}

// What each history line must read, in tape order. `byAway` comes only from the numbered result text the host wrote. An answered line opens by default and shows the label; the others show the "→ label" digest.
const EXPECTED = [
  { id: 's7a', what: 'Away Mode refract_ask', header: 'Questions from the agent · 1 answered by Away Mode', answer: 'Postgres', open: true, prompt: 'Which database for the audit trail?', marks: 1 },
  { id: 's7b', what: 'legacy native ask', header: 'Questions from the agent · 1 answered', answer: 'Redis', open: true, prompt: 'Which cache for sessions?', marks: 1 },
  { id: 's7c', what: 'HTML-form ask', header: 'Questions from the agent · 1 answered', answer: 'TS', open: true, prompt: 'Which language?', marks: 0 },
  { id: 's7d', what: 'timed-out HTML-form ask', header: 'Questions from the agent · timed out, recommended answers applied', answer: 'EU', open: false, prompt: 'Which region?', marks: 0 },
  // omp 19.x native ask: the timed-out result still carries the applied pick in `details.results`.
  { id: 's7e', what: 'timed-out omp 19.x native ask', header: 'Questions from the agent · timed out, recommended answers applied', answer: 'RabbitMQ', open: false, prompt: 'Which queue backend?', marks: 1 }
];

export async function runReopenPhase({ root, exe, exeSha256, launcherExe, shimDir, dataDir, conversationFile, evidence, scriptsDir, check, red }) {
  const port = await getFreePort();
  const app = await launchBuiltExeWithEnv(launcherExe, exe, {
    port,
    dataDir,
    importSourceDir: path.join(root, 'import'),
    pathPrepend: shimDir,
    logFile: path.join(root, 'app-reopen.log'),
    extraEnv: {
      REFRACT_FAKE_OMP_SCRIPT: path.join(scriptsDir, 'verify-tauri-fake-omp.mjs'),
      REFRACT_FAKE_OMP_NODE: process.execPath,
      REFRACT_FAKE_OMP_SCENARIO: 'asked-line-2160-reopen',
      REFRACT_FAKE_OMP_CONVERSATION_FILE: conversationFile
    }
  });
  try {
    const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
    assertExeMatchesProcess(app.targetPid, exe, exeSha256);
    await cdp.waitFor(`!!document.querySelector('[data-session-open]')`, { timeoutMs: 60_000, label: 'Session row after relaunch' });
    await cdp.click(`document.querySelector('[data-session-open]')`);
    await cdp.clickByText('Start agent');
    await cdp.waitFor(`${LINES}.length >= ${EXPECTED.length}`, { timeoutMs: 40_000, label: 'five Asked-user lines from history' });
    await sleep(500);
    const lines = await cdp.evaluate(`${LINES}.map((line) => { const toggle = line.querySelector('button[aria-expanded]'); const texts = (selector) => Array.from(line.querySelectorAll(selector)).map((el) => el.textContent.replace(/\\s+/g, ' ').trim()); return { label: line.getAttribute('aria-label'), header: ${squash('toggle')}, expanded: toggle?.getAttribute('aria-expanded') ?? null, digest: texts('li[data-asked-digest]'), questions: texts('[data-asked-question]'), answers: texts('[data-asked-answer]'), marks: line.querySelectorAll('[data-recommended-mark]').length }; })`);
    check(lines.length === EXPECTED.length, 's7. History rebuilds exactly five Asked-user lines (no live card left over)', lines.length);
    for (const [index, want] of EXPECTED.entries()) {
      const got = lines[index] ?? {};
      const expectedHeader = red && index === 0 ? 'Questions from the agent · 1 answered' : want.header;
      check(got.header === expectedHeader, `${want.id}a. ${want.what}: header reads "${want.header.replace('Questions from the agent · ', '· ')}"`, got.header);
      check(got.expanded === String(want.open), `${want.id}b. ${want.what}: starts ${want.open ? 'expanded' : 'collapsed'}`, got.expanded);
      const shown = want.open
        ? got.questions?.length === 1 && got.questions[0].includes(want.prompt) && got.answers?.length === 1 && got.answers[0].startsWith(want.answer)
        : got.digest?.length === 1 && got.digest[0].includes(want.prompt) && got.digest[0].includes(`→ ${want.answer}`);
      check(shown, `${want.id}c. ${want.what}: ${want.open ? 'full view' : 'digest'} shows the question and "${want.answer}"`, want.open ? { questions: got.questions, answers: got.answers } : got.digest);
      check(got.marks === want.marks, `${want.id}d. ${want.what}: recommended marks = ${want.marks}`, got.marks);
      check(typeof got.label === 'string' && got.label.includes(want.prompt), `${want.id}e. ${want.what}: accessible name carries its own question`, got.label);
      await cdp.evaluate(`${LINES}[${index}]?.scrollIntoView({ block: 'center' })`);
      await sleep(250);
      mkdirSync(evidence, { recursive: true });
      await cdp.screenshot(path.join(evidence, `${want.id}-${want.what.replace(/[^a-z]+/gi, '-').toLowerCase()}.png`));
    }
    // The saved Away Mode answer must also survive collapsing: the digest is rebuilt from the same history.
    await cdp.click(`${LINES}[0].querySelector('button[aria-expanded]')`);
    await cdp.waitFor(`${LINES}[0].querySelector('button[aria-expanded]').getAttribute('aria-expanded') === 'false'`, { timeoutMs: 10_000, label: 'Away Mode line collapsed' });
    const digest = await cdp.evaluate(`Array.from(${LINES}[0].querySelectorAll('li[data-asked-digest]')).map((li) => li.textContent.replace(/\\s+/g, ' ').trim())`);
    check(digest.length === 1 && digest[0].includes('→ Postgres'), 's7f. The collapsed Away Mode line shows the saved pick in its digest', digest);
    cdp.close();
  } finally {
    await stopLauncher(app.child).catch(() => {});
  }
}

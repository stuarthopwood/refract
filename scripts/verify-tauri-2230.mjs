#!/usr/bin/env node
// Live CDP check for epic #2230 against a scratch debug exe, a fake omp and a fake gh (never the real ones), a scratch data dir and a
// scratch OMP sessions folder. Stages: 1 #1977 USD budget line, 2 #521 usage-limit chip, 3 #2036 Agent split donut, 4 #2037 tile trends,
// 5 #2527 cache-warming rows (stack B), 6 #2523 session cost cap (stack B).
// Usage: CARGO_TARGET_DIR=<shared target dir> REFRACT_2230_DIR=<task dir> [REFRACT_2230_EVIDENCE_DIR=<dir>] [REFRACT_2230_STAGES=1,2,3,4] node scripts/verify-tauri-2230.mjs
// REFRACT_2230_STAGES is a comma list of 1-6 (default 1,2,3,4); 5 and 6 need the cache-warming and cost-cap code from stack B.

// Usage data (3, 4, 1): a generated OMP sessions folder via REFRACT_OMP_SESSIONS_DIR, as verify-tauri-1331.mjs does, with calls dated
// relative to now so the 7 days range always has a previous window. The Budget card's `omp usage --json` comes from
// REFRACT_FAKE_OMP_USAGE_JSON. Stage 5 and 6 selectors for stack-B UI are best-effort text/id matches; a failing check there names what it looked for.

import { mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, stopLauncher } from './verify-tauri-cdp.mjs';
import { buildLauncher, makeScratchRepo, requireSharedCargoTarget, gitHead, computeDirty, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { buildFakeClis } from './verify-1331-fixtures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const LOG = 'verify-2230';
const BUILD_OUTPUT_DIR = requireSharedCargoTarget(REPO_ROOT);
const TASK_DIR = process.env.REFRACT_2230_DIR || path.join(tmpdir(), 'refract-2230');
const EVIDENCE_DIR = process.env.REFRACT_2230_EVIDENCE_DIR || path.join(TASK_DIR, 'evidence');
const STAGES = new Set((process.env.REFRACT_2230_STAGES || '1,2,3,4').split(',').map((s) => s.trim()).filter(Boolean));
const REAL_REGISTRY = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
const DAY_MS = 86_400_000;
const USAGE = 'section[aria-label="Usage"]';

const report = { inputs: {}, stages: [...STAGES], checks: [] };
const shotNames = [];
function check(ok, label, evidence) {
  report.checks.push({ label, ok: ok === true, evidence });
  console.log(`${LOG}: ${ok ? 'PASS' : 'FAIL'} ${label} ${evidence === undefined ? '' : JSON.stringify(evidence)}`);
  if (ok !== true) process.exitCode = 1;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const setTheme = (cdp, cls) =>
  cdp.evaluate(`(() => { const r = document.documentElement; window.__initialThemeClass ??= r.className; r.className = ${cls === 'theme-dark'} ? window.__initialThemeClass : window.__initialThemeClass.split(/\\s+/).filter((c) => c && c !== 'dark' && !c.startsWith('theme-')).concat('theme-light').join(' '); return r.className; })()`);
/** One screenshot per theme, so every stage has light and dark evidence. */
async function shoot(cdp, name) {
  for (const [cls, suffix] of [['theme-light', 'light'], ['theme-dark', 'dark']]) {
    await setTheme(cdp, cls);
    await sleep(300);
    const file = `${name}-${suffix}.png`;
    await cdp.screenshot(path.join(EVIDENCE_DIR, file));
    shotNames.push(file);
  }
}
const navButton = (label) => `Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === ${JSON.stringify(label)})`;
const text = (sel) => `(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '')`;

async function launch(env, name, extraEnv) {
  const port = await getFreePort();
  const dir = path.join(TASK_DIR, name);
  const dataDir = path.join(dir, 'data');
  const importSourceDir = path.join(dir, 'import');
  if (existsSync(dataDir)) throw new Error(`${dataDir} is left over from an earlier run: use a fresh REFRACT_2230_DIR`);
  const copilotHome = path.join(dir, 'copilot-home');
  const agentDir = path.join(dir, 'omp-agent');
  for (const d of [dataDir, importSourceDir, copilotHome, agentDir]) mkdirSync(d, { recursive: true });
  const launched = await launchBuiltExeWithEnv(env.launcherExe, env.exe, {
    port,
    dataDir,
    importSourceDir,
    pathPrepend: env.shimDir,
    logFile: path.join(dir, `app-${port}.log`),
    // COPILOT_HOME keeps the Usage worker off the real ~/.copilot session-state, which would add real spend to the All range.
    // PI_CODING_AGENT_DIR is required: a debug build with REFRACT_DATA_DIR but no scratch agent dir turns every token guard write off (migrate::skipped).
    extraEnv: { REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'), REFRACT_FAKE_OMP_NODE: process.execPath, COPILOT_HOME: copilotHome, PI_CODING_AGENT_DIR: agentDir, ...extraEnv }
  });
  const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
  if (!isTargetOwningPort(port, launched.targetPid)) throw new Error('CDP target not owned by launched pid');
  console.log(`${LOG}: ${name}: launched exe pid ${launched.targetPid} on port ${port}`);
  return { cdp, child: launched.child, pid: launched.targetPid, dataDir };
}

async function addProject(cdp, repoDir) {
  await cdp.waitFor(`!!document.querySelector('[data-readiness-primary]') || !!document.querySelector('[aria-label="Settings"]')`, { timeoutMs: 60_000, label: 'Readiness or main screen' });
  if (await cdp.evaluate(`!document.querySelector('[aria-label="Settings"]') && !!document.querySelector('[data-readiness-primary]')`)) {
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    await addRepository(cdp, repoDir);
  }
  await cdp.waitFor(`!!document.querySelector('[aria-label="Settings"]')`, { timeoutMs: 30_000, label: 'Settings button' });
}

async function openSettingsSection(cdp, section, marker) {
  if (!(await cdp.evaluate(`!!document.querySelector('[aria-label="Back to chat"]')`))) {
    await cdp.click(`document.querySelector('[aria-label="Settings"]')`);
    await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 15_000, label: 'Settings opened' });
  }
  await cdp.click(navButton(section));
  await cdp.waitFor(`document.body.textContent.includes(${JSON.stringify(marker)})`, { timeoutMs: 30_000, label: `${section} rendered` });
}

/** Sends one message from the composer and waits for it to be enabled again afterwards by the caller's own assertion. */
async function sendMessage(cdp, message) {
  await cdp.waitFor(`(() => { const el = document.querySelector('[aria-label="Message"]'); return !!el && !el.disabled; })()`, { timeoutMs: 60_000, label: 'composer enabled' });
  await cdp.click(`document.querySelector('[aria-label="Message"]')`);
  await cdp.send('Input.insertText', { text: message });
  await cdp.clickByLabel('Send message');
}

const readDebugLog = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
/** Waits for a `config set <key>` logged after line index `after` (the app's first-run token guard write already set every key) and returns its parsed value. */
async function waitForConfigSet(debugLog, key, after, timeoutMs = 15_000) {
  const re = new RegExp(`argv=(\\["config","set","${key.replace(/\./g, '\\.')}",.*?\\]) cwd=`);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const line of readDebugLog(debugLog).slice(after)) {
      const m = re.exec(line);
      if (m) return { line, value: JSON.parse(JSON.parse(m[1]).at(-1)) };
    }
    await sleep(250);
  }
  return undefined;
}

// ---- usage seed -----------------------------------------------------------------------------------------------------------------
const entry = (value) => `${JSON.stringify(value)}\n`;
function assistant(id, ts, cost, tokens, toolCallId) {
  const content = [{ type: 'text', text: 'ok' }, ...(toolCallId ? [{ type: 'toolCall', id: toolCallId, name: 'bash', arguments: {} }] : [])];
  return entry({
    type: 'message',
    id,
    timestamp: new Date(ts).toISOString(),
    message: {
      role: 'assistant',
      content,
      timestamp: ts,
      model: 'claude-sonnet',
      provider: 'github-copilot',
      usage: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens, cost: { input: cost, output: 0, cacheRead: 0, cacheWrite: 0, total: cost } }
    }
  });
}
const toolResult = (id, ts, callId, isError) =>
  entry({ type: 'message', id, timestamp: new Date(ts + 1000).toISOString(), message: { role: 'toolResult', toolCallId: callId, toolName: 'bash', isError, content: [{ type: 'text', text: isError ? 'boom' : 'ok' }] } });
/** Totals per window; the current main spend is spread over three days so the spend and token sparklines have points to draw. */
export const SEED = { current: { main: 0.3, subagent: 0.1, advisor: 0.05 }, previous: { main: 0.2, subagent: 0.1 } };
function writeUsageSeed(sessionsDir, now) {
  const folder = path.join(sessionsDir, '--C--Work-verify2230proj--');
  const stem = '--C--Work-verify2230proj--_s1';
  mkdirSync(path.join(folder, stem), { recursive: true });
  const header = (id, ts) => entry({ type: 'session', id, timestamp: new Date(ts).toISOString(), cwd: 'C:\\Work\\verify2230proj' });
  const cur = now - 1 * DAY_MS;
  const prev = now - 9 * DAY_MS;
  const days = [1, 2, 3].map((d) => now - d * DAY_MS);
  // A failed tool result in the current window and a good one in the previous, so the tool error rate tile has both sides.
  const mainCurrent = days.map((ts, i) => assistant(`m-cur${i}`, ts, SEED.current.main / 3, 1000, i === 0 ? 'tc1' : undefined) + (i === 0 ? toolResult('r-cur', ts, 'tc1', true) : '')).join('');
  writeFileSync(path.join(folder, `${stem}.jsonl`), header('s1', prev) + assistant('m-prev', prev, SEED.previous.main, 2000, 'tp1') + toolResult('r-prev', prev, 'tp1', false) + mainCurrent);
  writeFileSync(path.join(folder, stem, '0-Sub.jsonl'), header('s2', prev) + assistant('s-prev', prev, SEED.previous.subagent, 500) + assistant('s-cur', cur, SEED.current.subagent, 500));
  writeFileSync(path.join(folder, stem, '__advisor1.jsonl'), header('s3', cur) + assistant('a-cur', cur, SEED.current.advisor, 100));
}

const cardByLabel = (re) => `Array.from(document.querySelectorAll('${USAGE} [role="group"]')).find((g) => ${re}.test(g.querySelector('p')?.textContent.trim() ?? ''))`;
const TREND_RE = /previous period|from none/i;

async function usageStages(env) {
  const now = Date.now();
  const sessionsDir = path.join(TASK_DIR, 'sessions');
  writeUsageSeed(sessionsDir, now);
  const usageJson = path.join(TASK_DIR, 'usage.json');
  writeFileSync(usageJson, JSON.stringify({ reports: [{ provider: 'openai', limits: [{ label: 'Spend cap', window: { resetsAt: now + 10 * DAY_MS }, amount: { used: 2.6, limit: 10, unit: 'USD' } }] }] }));
  const repoDir = makeScratchRepo(path.join(TASK_DIR, 'repo', 'usage-2230'), 'verify-2230');
  const run = await launch(env, 'usage', { REFRACT_OMP_SESSIONS_DIR: sessionsDir, REFRACT_FAKE_OMP_USAGE_JSON: usageJson });
  try {
    const { cdp } = run;
    await addProject(cdp, repoDir);
    await cdp.waitFor(`!!(window.refract && window.refract.usage)`, { timeoutMs: 30_000, label: 'window.refract.usage present' });
    await cdp.evaluate(`window.refract.usage.start()`);
    await cdp.clickByText('Usage');
    await cdp.waitFor(`!!document.querySelector('${USAGE} h1')`, { label: 'Usage view' });
    await cdp.clickByText('7 days', { tag: '*' });
    await cdp.waitFor(`${text(USAGE)}.includes('Spend by agent') && ${text(USAGE)}.includes('Sub-agents')`, { timeoutMs: 60_000, label: 'Agent split renders with the seeded data' });

    if (STAGES.has('1')) {
      await cdp.waitFor(`${text(USAGE)}.includes('Spend cap')`, { timeoutMs: 60_000, label: 'Budget provider row' });
      const budget = await cdp.evaluate(`Array.from(document.querySelectorAll('${USAGE} section, ${USAGE} [data-slot="screen-section"]')).map((s) => s.innerText).find((t) => /^Budget/.test(t.trim())) ?? ${text(USAGE)}`);
      check(budget.includes('Spend cap: $2.60 of $10.00') && !/USD|2\.6 of 10/.test(budget.replace(/\$2\.60 of \$10\.00/, '')), '#1977: the Budget card shows a USD budget as $2.60 of $10.00', budget);
      await shoot(cdp, '1-budget-usd');
    }

    if (STAGES.has('3')) {
      const agent = await cdp.evaluate(`(() => { const s = Array.from(document.querySelectorAll('${USAGE} *')).filter((e) => e.children.length > 0 && /^Spend by agent/.test(e.innerText?.trim() ?? '')).pop(); return s ? s.innerText : ''; })()`);
      const fmt = (n) => `$${n.toFixed(2)}`;
      const legend = { Main: fmt(SEED.current.main), 'Sub-agents': fmt(SEED.current.subagent), Advisor: fmt(SEED.current.advisor) };
      for (const [name, amount] of Object.entries(legend)) check(agent.includes(name) && agent.includes(amount), `#2036: the legend shows ${name} with ${amount}`, agent);
      // The split sits below the fold of the 1280x800 window; without scrolling the shot shows only the Overview tiles.
      await cdp.evaluate(`(() => { const s = Array.from(document.querySelectorAll('${USAGE} section, ${USAGE} [data-slot="screen-section"]')).filter((e) => /^Spend by agent/.test(e.innerText?.trim() ?? '')).pop(); s?.scrollIntoView({ block: 'center' }); })()`);
      await sleep(300);
      await shoot(cdp, '3-agent-split-chart');
      await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('${USAGE} button')).filter((x) => /View as table/.test(x.textContent)); window.__agentToggle = b.find((x) => /Spend by agent/.test(x.closest('section, [data-slot="screen-section"]')?.innerText ?? '')) ?? b[0]; })()`);
      await cdp.evaluate(`window.__agentToggle.click()`);
      await cdp.waitFor(`/View as chart/.test(window.__agentToggle.textContent)`, { timeoutMs: 10_000, label: 'toggle now offers the chart' });
      const table = await cdp.evaluate(`(() => { const t = window.__agentToggle.closest('section, [data-slot="screen-section"]')?.querySelector('table'); return t ? { headers: Array.from(t.querySelectorAll('th')).map((h) => h.textContent.trim()), body: t.innerText } : null; })()`);
      check(table !== null && table.headers.includes('Agent') && /Advisor/.test(table.body) && /Sub-agents/.test(table.body), '#2036: "View as table" swaps the donut for a table of the same rows', table);
      await shoot(cdp, '3-agent-split-table');
      await cdp.evaluate(`window.__agentToggle.click()`);
    }

    if (STAGES.has('4')) {
      const tile = (re) => `(() => { const g = ${cardByLabel(re)}; return g ? { text: g.innerText, spark: !!g.querySelector('svg[role="img"]') } : null; })()`;
      for (const [name, re, spark] of [['Spend', '/^Spend/i', true], ['Total tokens', '/tokens/i', true], ['Cache hit rate', '/^Cache hit rate/i', false], ['Tool error rate', '/^Tool error rate/i', false]]) {
        const card = await cdp.evaluate(tile(re));
        check(card !== null && TREND_RE.test(card.text), `#2037: the ${name} tile shows a trend line on the previous period`, card);
        check(card !== null && card.spark === spark, `#2037: the ${name} tile ${spark ? 'draws' : 'does not draw'} a sparkline`, card);
      }
      await cdp.evaluate(`(${cardByLabel('/^Spend/i')})?.scrollIntoView({ block: 'center' })`);
      await sleep(300);
      await shoot(cdp, '4-tile-trends-7d');
      await cdp.click(`document.querySelector('${USAGE} [role="tab"][id$="-trigger-all"]') ?? document.querySelector('[role="tab"][id$="-trigger-all"]')`);
      const allSpend = `$${(SEED.current.main + SEED.current.subagent + SEED.current.advisor + SEED.previous.main + SEED.previous.subagent).toFixed(2)}`;
      await cdp.waitFor(`(${tile('/^Spend/i')})?.text.includes(${JSON.stringify(allSpend)})`, { timeoutMs: 30_000, label: `Spend tile re-queried for All (${allSpend})` }).catch(async (err) => {
        console.error(await cdp.evaluate(`JSON.stringify({ selected: Array.from(document.querySelectorAll('[role="tab"][aria-selected="true"]')).map((t) => t.textContent), spend: ${tile('/^Spend/i')} })`));
        throw err;
      });
      const all = await cdp.evaluate(`Array.from(document.querySelectorAll('${USAGE} [role="group"]')).map((g) => g.innerText).filter((t) => /previous period|from none/i.test(t))`);
      check(all.length === 0, '#2037: no tile shows a trend for the All range', all);
      await shoot(cdp, '4-tile-trends-all');
    }
  } finally {
    run.cdp.close();
    await stopLauncher(run.child).catch(() => {});
  }
}

async function chipStage(env) {
  const limitFile = path.join(TASK_DIR, 'usage-limit.json');
  const resetsAtSec = Math.floor(Date.now() / 1000) + 5 * 3600;
  writeFileSync(limitFile, JSON.stringify({ stage: 'low_priority', resetsAtSec, allowanceLeftPercent: 61.6 }));
  const repoDir = makeScratchRepo(path.join(TASK_DIR, 'repo', 'chip-2230'), 'verify-2230-chip');
  const run = await launch(env, 'chip', { REFRACT_FAKE_OMP_SCENARIO: 'usage-limit-2230', REFRACT_FAKE_OMP_USAGE_LIMIT_FILE: limitFile });
  try {
    const { cdp } = run;
    await addProject(cdp, repoDir);
    await createSessionViaQuickCreate(cdp, path.basename(repoDir));
    await sendMessage(cdp, 'first turn');
    const CHIP = `Array.from(document.querySelectorAll('span')).find((e) => /^Usage limit: .+, resets at /.test(e.textContent.trim()) && e.children.length === 0)`;
    await cdp.waitFor(`!!(${CHIP})`, { timeoutMs: 60_000, label: 'usage-limit chip' });
    const chip = await cdp.evaluate(`(() => { const e = ${CHIP}; return { text: e.textContent.trim(), ariaLabel: e.closest('[aria-label]')?.getAttribute('aria-label') ?? null, ownAriaLabel: e.hasAttribute('aria-label'), hidden: !!e.closest('[aria-hidden="true"]') }; })()`);
    check(/^Usage limit: low priority(, \d+% left)?, resets at \S+/.test(chip.text), '#521: the chip reads "Usage limit: <stage>, [<n>% left, ]resets at <time>"', chip);
    check(!chip.ownAriaLabel && !chip.hidden, '#521: the chip is in the accessibility tree (no aria-label, not aria-hidden)', chip);
    const live = await cdp.evaluate(`Array.from(document.querySelectorAll('[role="status"][aria-live="polite"]')).map((e) => e.textContent.trim())`);
    check(live.some((t) => /^Usage limit: low priority$/.test(t)), '#521: the status region announces the stage', live);
    await shoot(cdp, '2-usage-limit-chip');
    // The next reply carries no usageLimit, like an omp that stopped reporting one.
    writeFileSync(limitFile, 'null');
    await sendMessage(cdp, 'second turn');
    await cdp.waitFor(`document.body.innerText.includes('limit2230b')`, { timeoutMs: 60_000, label: 'second turn answered' });
    await cdp.waitFor(`!(${CHIP})`, { timeoutMs: 30_000, label: 'chip gone' });
    const liveAfter = await cdp.evaluate(`Array.from(document.querySelectorAll('[role="status"][aria-live="polite"]')).map((e) => e.textContent.trim()).filter(Boolean)`);
    check(!liveAfter.some((t) => /Usage limit/.test(t)), '#521: with no usageLimit the chip is absent and nothing is announced', liveAfter);
    await shoot(cdp, '2-usage-limit-absent');
  } finally {
    run.cdp.close();
    await stopLauncher(run.child).catch(() => {});
  }
}

/** Stack B: Settings > Advanced (#2527) and the cost-cap flow (#2523). */
async function stackBStages(env) {
  const store = path.join(TASK_DIR, 'p3-config-store.json');
  writeFileSync(store, JSON.stringify({ 'session.maxCost': 5, 'session.warnCost': 2, 'providers.cacheWarming': 'off' }));
  const debugLog = path.join(TASK_DIR, 'p3-omp-debug.log');
  writeFileSync(debugLog, '');
  const repoDir = makeScratchRepo(path.join(TASK_DIR, 'repo', 'stackb-2230'), 'verify-2230-b');
  const run = await launch(env, 'stackb', { REFRACT_FAKE_OMP_SCENARIO: 'cost-cap-2230', REFRACT_FAKE_OMP_DEBUG_LOG: debugLog, REFRACT_FAKE_OMP_CONFIG_STORE: store, REFRACT_FAKE_OMP_CONFIG_LIST: '1' });
  try {
    const { cdp } = run;
    await addProject(cdp, repoDir);
    if (STAGES.has('5')) {
      await openSettingsSection(cdp, 'Advanced', 'Prompt cache');
      const rows = await cdp.evaluate(`(() => { const labelEls = Array.from(document.querySelectorAll('[id^="advanced-providers.cacheWarming"][id$="-label"]')); const rows = labelEls.map((e) => ({ key: e.id.replace(/^advanced-/, '').replace(/-label$/, ''), label: e.textContent.trim() })); return { keys: rows.map((r) => r.key), labels: rows.map((r) => r.label), extended: /extended.?context/i.test(document.body.innerText) }; })()`);
      // FR-543 names three keys; the strategy key's row ships beside them, so the check requires the three and tolerates the fourth.
      const REQUIRED = ['providers.cacheWarming', 'providers.cacheWarmingCompactPercent', 'providers.cacheWarmingCompactTokens'];
      check(REQUIRED.every((k) => rows.keys.includes(k)) && new Set(rows.labels).size === rows.labels.length && rows.labels.every(Boolean), '#2527: the three FR-543 cache-warming rows are present with distinct labels', rows);
      check(!rows.extended, '#2527: no extended-context row', rows);
      // The Advanced page is long and CDP clicks and screenshots use viewport coordinates, so the rows are scrolled to first.
      await cdp.evaluate(`document.getElementById('advanced-providers.cacheWarmingStrategy-label')?.scrollIntoView({ block: 'center' })`);
      await sleep(300);
      await shoot(cdp, '5-cache-warming-rows');
      const mark = readDebugLog(debugLog).length;
      await cdp.click(`document.querySelector('[role="radio"][id="advanced-providers.cacheWarmingStrategy-compact"]')`);
      const set = await waitForConfigSet(debugLog, 'providers.cacheWarmingStrategy', mark);
      check(set?.value === 'compact', '#2527: choosing "Compact" runs `omp config set providers.cacheWarmingStrategy "compact"`', set);
      const checkedAfter = await cdp.evaluate(`Array.from(document.querySelectorAll('[id^="advanced-providers.cacheWarmingStrategy-"][role="radio"][aria-checked="true"]')).map((x) => x.id)`);
      check(checkedAfter.length === 1 && checkedAfter[0].endsWith('-compact'), '#2527: only the Compact radio is checked afterwards', checkedAfter);
      await shoot(cdp, '5-cache-warming-compact');
    }
    if (STAGES.has('6')) {
      await openSettingsSection(cdp, 'Advanced', 'Spend limits');
      const costRows = await cdp.evaluate(`['session.maxCost', 'session.warnCost'].map((k) => { const e = document.getElementById('advanced-' + k); const row = e?.closest('[data-slot="setting-row"]') ?? e?.parentElement?.parentElement?.parentElement; const described = (e?.getAttribute('aria-describedby') ?? '').split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' '); return { key: k, found: !!e, text: row?.innerText ?? '', described, rowText: (row?.textContent ?? '') + ' ' + described }; })`);
      check(costRows.every((r) => r.found && /\$|USD/.test(r.text)), '#2523: Settings shows session.maxCost and session.warnCost as USD rows', costRows);
      check(costRows.every((r) => /memory extraction is neither counted nor refused/i.test(r.rowText)), '#2523: both cost rows say memory extraction is neither counted nor refused (FR-547)', costRows);
      await cdp.evaluate(`document.getElementById('advanced-session.maxCost')?.scrollIntoView({ block: 'center' })`);
      await sleep(300);
      await shoot(cdp, '6-cost-settings');
      // The page was scrolled to the rows, which can leave the header's Back button above the viewport where a CDP click misses it.
      await cdp.evaluate(`document.querySelector('[aria-label="Back to chat"]').scrollIntoView({ block: 'center' })`);
      await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
      await cdp.waitFor(`!document.querySelector('[aria-label="Back to chat"]') && !!document.querySelector('[data-repository-id]')`, { timeoutMs: 15_000, label: 'Settings closed, sidebar back' });
      await createSessionViaQuickCreate(cdp, path.basename(repoDir));
      const BANNER = `document.querySelector('[data-testid="cost-cap-banner"]')`;
      const bannerFacts = () => cdp.evaluate(`(() => { const b = ${BANNER}; return b ? { role: b.getAttribute('role'), label: b.getAttribute('aria-label'), text: b.innerText, hasRaiseForm: !!b.querySelector('form[aria-label="Raise spend cap"] input') } : null; })()`);
      const checkBanner = async (which) => {
        const b = await bannerFacts();
        check(b !== null && b.role === 'region' && b.label === 'Spend cap reached', `#2523: ${which}: the banner is a labelled region "Spend cap reached" (FR-546)`, b);
        check(b !== null && /Spend cap reached/.test(b.text) && /global cap/.test(b.text) && /prompt was not sent/.test(b.text), `#2523: ${which}: the banner explains the cap (FR-546)`, b?.text);
        check(b !== null && /Memory extraction is neither counted nor refused/.test(b.text), `#2523: ${which}: the banner says memory extraction is neither counted nor refused (FR-547)`, b?.text);
        check(b !== null && b.hasRaiseForm && /Raise cap/.test(b.text), `#2523: ${which}: the banner offers an inline Raise (FR-546)`, b?.text);
      };
      await sendMessage(cdp, 'spend more');
      await cdp.waitFor(`!!(${BANNER})`, { timeoutMs: 60_000, label: 'cost-cap banner' });
      await checkBanner('first refusal');
      await shoot(cdp, '6-cost-cap-banner');
      const mark = readDebugLog(debugLog).length;
      await cdp.click(`document.querySelector('[data-testid="cost-cap-banner"] form[aria-label="Raise spend cap"] input')`);
      await cdp.send('Input.insertText', { text: '20' });
      await cdp.clickByText('Raise cap');
      const raised = await waitForConfigSet(debugLog, 'session.maxCost', mark);
      check(raised?.value === 20, '#2523: inline Raise writes `omp config set session.maxCost 20`', raised);
      await cdp.waitFor(`!(${BANNER})`, { timeoutMs: 30_000, label: 'banner cleared by Raise' });
      await sendMessage(cdp, 'spend again');
      await cdp.waitFor(`!!(${BANNER})`, { timeoutMs: 60_000, label: 'banner re-shown by the second refusal' });
      await checkBanner('second refusal');
      await shoot(cdp, '6-cost-cap-banner-second');
    }
  } finally {
    run.cdp.close();
    await stopLauncher(run.child).catch(() => {});
  }
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const exeDir = path.join(TASK_DIR, 'exe');
  const launcherDir = path.join(TASK_DIR, 'launcher');
  const shimDir = path.join(TASK_DIR, 'shim');
  for (const d of [exeDir, launcherDir]) mkdirSync(d, { recursive: true });
  const exe = path.join(exeDir, 'refract-tauri.exe');
  const registryBefore = existsSync(REAL_REGISTRY) ? statSync(REAL_REGISTRY).mtimeMs : null;
  try {
    const launcherExe = buildLauncher(launcherDir);
    copyFileSync(path.join(BUILD_OUTPUT_DIR, 'refract-tauri.exe'), exe);
    report.inputs = { head: gitHead(REPO_ROOT), dirty: computeDirty(REPO_ROOT), exeSha256: sha256OfFile(exe) };
    // The fake gh keeps the Copilot plan lookup off Stuart's real login; omp is the shared recorded-frame fake.
    buildFakeClis(shimDir);
    writeFileSync(path.join(shimDir, 'omp-logic.cjs'), `const r = require('node:child_process').spawnSync('node', [${JSON.stringify(path.join(__dirname, 'verify-tauri-fake-omp.mjs'))}, ...process.argv.slice(2)], { stdio: 'inherit' });\nprocess.exit(r.status ?? 1);\n`);
    const env = { launcherExe, exe, shimDir };
    if (['1', '3', '4'].some((s) => STAGES.has(s))) await usageStages(env);
    if (STAGES.has('2')) await chipStage(env);
    if (STAGES.has('5') || STAGES.has('6')) await stackBStages(env);
  } catch (err) {
    report.checks.push({ label: 'run crashed', ok: false, error: String(err && err.stack ? err.stack : err) });
    console.error(err);
    process.exitCode = 1;
  } finally {
    const registryAfter = existsSync(REAL_REGISTRY) ? statSync(REAL_REGISTRY).mtimeMs : null;
    report.realRegistryMtime = { before: registryBefore, after: registryAfter, untouched: registryBefore === registryAfter };
    report.screenshots = shotNames.map((name) => ({ name, sha256: sha256OfFile(path.join(EVIDENCE_DIR, name)) }));
    writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), JSON.stringify(report, null, 2));
  }
  if (report.checks.some((r) => !r.ok)) process.exitCode = 1;
  console.log(`${LOG}: done; evidence in ${EVIDENCE_DIR}; ${readdirSync(EVIDENCE_DIR).length} files`);
}

main();

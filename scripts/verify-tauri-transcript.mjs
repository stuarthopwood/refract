#!/usr/bin/env node
// Long-Conversation render measurement for #2341 (FR-466): a scratch debug exe against the fake `omp` in serve mode, seeded with a
// linear Conversation of 500 and of 3000 messages (REFRACT_FAKE_OMP_TREE_SEED, so `get_messages_page` returns them all). Per run
// the exe is launched fresh with its own data dir and profile; Session A is created, then Session B, then the script clicks A's row
// in the Session list and records, in the page, the time until A's last message is in the Transcript viewport and the long tasks
// (>50 ms main-thread tasks, PerformanceObserver `longtask`) that started in that window. A measured run, not a test; all data is scratch.
// Usage: CARGO_TARGET_DIR=<shared target> [REFRACT_2341_TRANSCRIPT_DIR=<scratch dir>] [REFRACT_2341_RUNS=5] node scripts/verify-tauri-transcript.mjs

import { mkdirSync, mkdtempSync, writeFileSync, existsSync, statSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, buildAndCopyExeFresh, safeRmSync, requireSharedCargoTarget, assertExeUnchanged } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';
import { summarise, round1 } from './verify-tauri-perf-stats.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TASK_DIR = process.env.REFRACT_2341_TRANSCRIPT_DIR || path.join(tmpdir(), 'scratch', 'live-2341-transcript');
const EVIDENCE_DIR = path.join(TASK_DIR, 'evidence');
const RUNS = Number(process.env.REFRACT_2341_RUNS || 5);
const SIZES = [500, 3000];
const LOG = 'verify-transcript';
const METRICS = ['renderMs', 'longTaskCount', 'longTaskTotalMs', 'longestTaskMs'];

const ts = (n) => new Date(Date.UTC(2026, 0, 1, 10, 0, n)).toISOString();
const message = (role, text) => ({ role, content: [{ type: 'text', text }], timestamp: 0 });
const entryId = (n) => `e${n.toString(16).padStart(7, '0')}`;
export const lastMarker = (size) => `LAST-MESSAGE-OF-${size}`;

const answer = (n) =>
  `Reading module ${n} first. It retries the request up to three times with a growing delay.\n\n` +
  `- the delay starts at \`${n % 7 + 1}00 ms\`\n- a failure on the third try is returned to the caller\n- the retry count is read from the config\n\n` +
  '```ts\nconst delay = base * 2 ** attempt\nawait sleep(delay)\n```\n\nThat covers the retry path.';

/** A linear chain of `size` messages, alternating user and assistant, the last one carrying a unique marker. */
export function seedEntries(size) {
  return Array.from({ length: size }, (_, i) => {
    const isUser = i % 2 === 0;
    const body = i === size - 1 ? `${answer(i)}\n\n${lastMarker(size)}` : isUser ? `Question ${i}: how does module ${i} handle retries?` : answer(i);
    return { type: 'message', id: entryId(i), parentId: i === 0 ? null : entryId(i - 1), timestamp: ts(i), message: message(isUser ? 'user' : 'assistant', body) };
  });
}

/** Starts the probe in the page and returns at once; `window.__perf.done` flips when the last message is in view. */
const startProbe = (sessionId, marker) => `(() => {
  const pane = () => document.querySelector('[data-session-pane="${sessionId}"]');
  const rows = () => pane()?.querySelectorAll('[data-message-id]').length ?? 0;
  const p = (window.__perf = { done: false, longTasks: [], rowsBefore: rows() });
  new PerformanceObserver((list) => { for (const e of list.getEntries()) p.longTasks.push({ start: e.startTime, duration: e.duration }); }).observe({ type: 'longtask' });
  const inView = () => {
    const viewport = pane()?.querySelector('[aria-label="Transcript"]');
    const all = viewport?.querySelectorAll('[data-message-id]');
    const last = all?.[all.length - 1];
    if (!last || !last.textContent.includes(${JSON.stringify(marker)})) return false;
    const r = last.getBoundingClientRect();
    const v = viewport.getBoundingClientRect();
    return r.height > 0 && r.bottom > v.top && r.top < v.bottom;
  };
  const tick = () => {
    if (inView()) { p.end = performance.now(); p.rowsAfter = rows(); p.done = true; } else requestAnimationFrame(tick);
  };
  p.start = performance.now();
  document.querySelector('[data-session-open="${sessionId}"]').click();
  requestAnimationFrame(tick);
})()`;

const readProbe = `(() => {
  const p = window.__perf;
  const inside = p.longTasks.filter((t) => t.start >= p.start && t.start <= p.end);
  return { renderMs: p.end - p.start, longTaskCount: inside.length, longTaskTotalMs: inside.reduce((s, t) => s + t.duration, 0), longestTaskMs: Math.max(0, ...inside.map((t) => t.duration)), rowsBefore: p.rowsBefore, rowsAfter: p.rowsAfter };
})()`;

async function runOnce({ size, index, runDir, tools, repoDir }) {
  const dirs = Object.fromEntries(['data', 'import', 'serve', 'logs'].map((n) => [n, path.join(runDir, `${size}-${index}-${n}`)]));
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  const seedPath = path.join(dirs.logs, 'seed.json');
  writeFileSync(seedPath, JSON.stringify({ entries: seedEntries(size) }));
  const logFile = path.join(dirs.logs, 'app.log');
  const repoName = path.basename(repoDir);
  const port = await getFreePort();
  const launched = await launchBuiltExeWithEnv(tools.launcherExe, tools.exePath, {
    port,
    dataDir: dirs.data,
    importSourceDir: dirs.import,
    pathPrepend: tools.shimDir,
    logFile,
    extraEnv: {
      REFRACT_OMP_SESSIONS_DIR: dirs.serve,
      REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
      REFRACT_FAKE_OMP_NODE: process.execPath,
      REFRACT_FAKE_OMP_SCENARIO: 'conversations-1861',
      REFRACT_FAKE_OMP_SERVE_ROOT: dirs.serve,
      REFRACT_FAKE_OMP_TREE_SEED: seedPath
    }
  });
  let cdp;
  try {
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, launched.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${launched.targetPid}`);
    assertExeUnchanged(tools.exePath, tools.exeHash, 'after launch', LOG);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    await addRepository(cdp, repoDir);
    const created = [];
    for (const label of ['A', 'B']) {
      const before = (await cdp.evaluate(`window.refract.sessions.list().then((r) => r.value.map((s) => s.id))`)) ?? [];
      await createSessionViaQuickCreate(cdp, repoName);
      const found = await latestSessionIdAndName(cdp, repoName, before);
      await waitForSessionStatus(cdp, found.id, 'idle');
      created.push(found.id);
      console.log(`${LOG}: ${size} run ${index}: Session ${label} ready`);
    }
    await sleep(1500);
    await cdp.evaluate(startProbe(created[0], lastMarker(size)));
    await cdp.waitFor('window.__perf.done === true', { timeoutMs: 120_000, intervalMs: 100, label: `last of ${size} messages visible` });
    await sleep(500);
    return await cdp.evaluate(readProbe);
  } catch (err) {
    if (cdp) await cdp.screenshot(path.join(EVIDENCE_DIR, `zz-error-${size}-${index}.png`)).catch(() => {});
    if (existsSync(logFile)) copyFileSync(logFile, path.join(EVIDENCE_DIR, `error-${size}-${index}-app.log`));
    throw err;
  } finally {
    if (cdp) cdp.close();
    await stopLauncher(launched.child).catch(() => {});
  }
}

async function main() {
  const realRegistry = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
  const registryBefore = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
  const failures = [];
  const report = { gitHead: gitHead(REPO_ROOT), runsPerSize: RUNS, sizes: {} };
  let runDir;
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const buildOutputDir = requireSharedCargoTarget(REPO_ROOT);
    runDir = mkdtempSync(path.join(TASK_DIR, 'run-'));
    const shimDir = path.join(runDir, 'shim');
    buildOmpShim(shimDir);
    const built = buildAndCopyExeFresh(path.join(runDir, 'exe'), buildOutputDir, REPO_ROOT, { label: LOG });
    report.exeSha256 = built.hash;
    const tools = { launcherExe: buildLauncher(path.join(runDir, 'launcher')), exePath: built.dest, exeHash: built.hash, shimDir };
    const repoDir = makeScratchRepo(path.join(runDir, 'repo', 'proj2341'), LOG);
    for (const size of SIZES) {
      const runs = [];
      for (let index = 1; index <= RUNS; index += 1) {
        const run = await runOnce({ size, index, runDir, tools, repoDir });
        runs.push(run);
        console.log(`${LOG}: ${size} messages run ${index}/${RUNS}: last message visible after ${round1(run.renderMs)} ms, ${run.longTaskCount} long task(s) totalling ${round1(run.longTaskTotalMs)} ms (longest ${round1(run.longestTaskMs)} ms), ${run.rowsBefore} rows mounted before, ${run.rowsAfter} after`);
      }
      assertExeUnchanged(built.dest, built.hash, `after the ${size}-message runs`, LOG);
      const summary = summarise(runs, METRICS);
      report.sizes[size] = { summary, runs };
      console.log(`${LOG}: ${size} messages: render median ${round1(summary.renderMs.median)} ms, worst ${round1(summary.renderMs.worst)} ms; long tasks median ${summary.longTaskCount.median}, worst ${summary.longTaskCount.worst}; longest task worst ${round1(summary.longestTaskMs.worst)} ms`);
    }
  } catch (err) {
    failures.push(`unhandled: ${err?.stack ?? err}`);
    console.error(`${LOG}: unhandled error:`, err?.stack ?? err);
  } finally {
    const registryAfter = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
    if (registryBefore !== registryAfter) failures.push('the real %APPDATA%\\refract-tauri\\registry.json mtime changed during the run');
    report.failures = failures;
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(path.join(EVIDENCE_DIR, 'transcript-report.json'), JSON.stringify(report, null, 2));
    if (runDir) await safeRmSync(runDir, LOG);
    console.log(`${LOG}: ${failures.length === 0 ? 'DONE' : `${failures.length} FAILURE(S)`}; evidence in ${EVIDENCE_DIR}`);
    if (failures.length > 0) process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`${LOG}: unhandled error:`, err?.stack ?? err);
    process.exitCode = 1;
  });
}

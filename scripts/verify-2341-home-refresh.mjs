#!/usr/bin/env node
// Home refresh before and after the concurrency change: two Projects on a fake owner, `gh` replaced by the fake in
// verify-2341-fake-gh.mjs (each call held REFRACT_2341_GH_DELAY_MS, default 400), one refresh on a prebuilt exe from before the
// concurrency change and one from after it, over the same scratch layout. The caller builds the exes; this never builds or touches
// the shared target, and the real %APPDATA%\refract-tauri is never touched. Wall time is first gh start to last end; "overlap" is
// summed call time over wall time (1.0 = strictly sequential).
// Usage: REFRACT_2341_BEFORE_EXE=<exe> REFRACT_2341_AFTER_EXE=<exe> [REFRACT_2341_HOME_DIR=<dir>] [REFRACT_2341_RUNS=5] node scripts/verify-2341-home-refresh.mjs

import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, copyFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { buildLauncher, safeRmSync, sha256OfFile, citeScreenshots, switchTheme } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository } from './verify-tauri-session-list-helpers.mjs';
import { buildFakeGh2341 } from './verify-2341-fake-gh.mjs';
import { summarise, round1 } from './verify-tauri-perf-stats.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TASK_DIR = process.env.REFRACT_2341_HOME_DIR || path.join(tmpdir(), 'scratch', 'live-2341-home');
const EVIDENCE_DIR = path.join(TASK_DIR, 'evidence');
const RUNS = Number(process.env.REFRACT_2341_RUNS || 5);
const DELAY_MS = Number(process.env.REFRACT_2341_GH_DELAY_MS || 400);
const LOG = 'verify-2341-home';
const SLUGS = ['fake-owner/alpha-2341', 'fake-owner/beta-2341'];
const REFRESH = `document.querySelector('[aria-label="Refresh Home"]')`;
const HOME_NAV = `document.querySelector('[role="group"][aria-label="Views"] [aria-label^="Home"]')`;

function gitHead(dir) {
  return spawnSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
}

function makeProject(root, slug) {
  const dir = path.join(root, slug.split('/')[1]);
  mkdirSync(dir, { recursive: true });
  const git = (...args) => {
    const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  };
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=v2341', '-c', 'user.email=v2341@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init');
  git('remote', 'add', 'origin', `https://github.com/${slug}.git`);
  return dir;
}

function readCalls(logFile) {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** Wall time, summed call time and call count of one refresh's gh log; `maxInFlight` is the most calls open at once. */
function analyse(calls) {
  const starts = calls.map((c) => c.start);
  const wallMs = Math.max(...calls.map((c) => c.end)) - Math.min(...starts);
  const sumMs = calls.reduce((s, c) => s + (c.end - c.start), 0);
  const maxInFlight = Math.max(...calls.map((c) => calls.filter((o) => o.start < c.end && o.end > c.start).length));
  const byKind = {};
  for (const c of calls) {
    const kind = c.args.split(' ').slice(0, 2).join(' ');
    byKind[kind] = (byKind[kind] ?? 0) + 1;
  }
  return { calls: calls.length, wallMs, sumMs, overlap: sumMs / wallMs, maxInFlight, byKind };
}

async function runOnce({ build, exePath, index, runDir, tools, shots }) {
  const dir = path.join(runDir, `${build}-${index}`);
  const dirs = Object.fromEntries(['data', 'import', 'projects', 'ghcfg'].map((n) => [n, path.join(dir, n)]));
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  const ghLog = path.join(dir, 'gh.jsonl');
  const port = await getFreePort();
  const launched = await launchBuiltExeWithEnv(tools.launcherExe, exePath, {
    port,
    dataDir: dirs.data,
    importSourceDir: dirs.import,
    pathPrepend: `${tools.shimDir};${tools.ghDir}`,
    logFile: path.join(dir, 'app.log'),
    extraEnv: {
      GH_CONFIG_DIR: dirs.ghcfg,
      REFRACT_2341_GH_LOG: ghLog,
      REFRACT_2341_GH_DELAY_MS: String(DELAY_MS),
      REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
      REFRACT_FAKE_OMP_NODE: process.execPath
    }
  });
  let cdp;
  try {
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, launched.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${launched.targetPid}`);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    for (const slug of SLUGS) {
      await addRepository(cdp, makeProject(dirs.projects, slug));
      await cdp.waitFor(`document.body.innerText.includes(${JSON.stringify(slug.split('/')[1])})`, { timeoutMs: 30_000, label: `Project ${slug} listed` });
    }
    await cdp.click(HOME_NAV);
    await cdp.waitFor(`!!(${REFRESH})`, { timeoutMs: 15_000, label: 'Home open' });
    await cdp.waitFor(`document.body.innerText.includes('Add the picker to ${SLUGS[1]}') && document.body.innerText.includes('Crash when saving a draft in ${SLUGS[1]}') && ${REFRESH}.getAttribute('aria-disabled') !== 'true'`, { timeoutMs: 60_000, label: 'Home first load settled' });
    await sleep(1500);
    writeFileSync(ghLog, '');
    await cdp.click(REFRESH);
    await cdp.waitFor(`${REFRESH}.getAttribute('aria-disabled') === 'true'`, { timeoutMs: 10_000, label: 'refresh started' });
    await cdp.waitFor(`${REFRESH}.getAttribute('aria-disabled') !== 'true'`, { timeoutMs: 120_000, label: 'refresh finished' });
    await sleep(500);
    const result = analyse(readCalls(ghLog));
    const rows = await cdp.evaluate(`${JSON.stringify(SLUGS)}.every((s) => document.body.innerText.includes(s))`);
    if (!rows) throw new Error('Home does not list both Projects after the refresh');
    if (shots) {
      for (const [id, name, file] of [['dark', 'Dark', `${build}-home-dark.png`], ['light', 'Light', `${build}-home-light.png`]]) {
        await switchTheme(cdp, id, name);
        await sleep(500);
        await cdp.screenshot(path.join(EVIDENCE_DIR, file));
        shots.push(file);
      }
    }
    return result;
  } finally {
    if (cdp) cdp.close();
    await stopLauncher(launched.child).catch(() => {});
  }
}

const describe = (summary, key) => `median ${round1(summary[key].median)}, worst ${round1(summary[key].worst)}`;

async function main() {
  const realRegistry = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
  const registryBefore = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
  const builds = { before: process.env.REFRACT_2341_BEFORE_EXE, after: process.env.REFRACT_2341_AFTER_EXE };
  const failures = [];
  const report = { gitHead: gitHead(path.join(__dirname, '..')), runsPerBuild: RUNS, ghDelayMs: DELAY_MS, builds: {} };
  let runDir;
  try {
    for (const [name, exe] of Object.entries(builds)) if (!exe || !existsSync(exe)) throw new Error(`REFRACT_2341_${name.toUpperCase()}_EXE does not name an existing exe`);
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    runDir = mkdtempSync(path.join(TASK_DIR, 'run-'));
    const shimDir = path.join(runDir, 'shim');
    const tools = { launcherExe: buildLauncher(path.join(runDir, 'launcher')), shimDir, ghDir: buildFakeGh2341(path.join(runDir, 'fake-gh')) };
    buildOmpShim(shimDir);
    const shots = [];
    for (const [name, source] of Object.entries(builds)) {
      const exePath = path.join(runDir, `${name}.exe`);
      copyFileSync(source, exePath);
      const hash = sha256OfFile(exePath);
      const runs = [];
      for (let i = 1; i <= RUNS; i += 1) {
        const run = await runOnce({ build: name, exePath, index: i, runDir, tools, shots: name === 'after' && i === RUNS ? shots : null });
        if (sha256OfFile(exePath) !== hash) throw new Error(`the ${name} exe changed during its runs`);
        runs.push(run);
        console.log(`${LOG}: ${name} run ${i}/${RUNS}: ${run.calls} gh calls, refresh ${run.wallMs} ms, calls summed ${run.sumMs} ms, overlap ${round1(run.overlap)}, at most ${run.maxInFlight} in flight ${JSON.stringify(run.byKind)}`);
      }
      const summary = summarise(runs, ['wallMs', 'sumMs', 'overlap', 'maxInFlight', 'calls']);
      report.builds[name] = { exeSha256: hash, summary, runs };
      console.log(`${LOG}: ${name}: refresh wall ${describe(summary, 'wallMs')} ms; summed ${describe(summary, 'sumMs')} ms; overlap ${describe(summary, 'overlap')}; in flight ${describe(summary, 'maxInFlight')}`);
    }
    report.screenshots = citeScreenshots(EVIDENCE_DIR, shots);
  } catch (err) {
    failures.push(`unhandled: ${err?.stack ?? err}`);
    console.error(`${LOG}: unhandled error:`, err?.stack ?? err);
  } finally {
    const registryAfter = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
    if (registryBefore !== registryAfter) failures.push('the real %APPDATA%\\refract-tauri\\registry.json mtime changed during the run');
    report.failures = failures;
    writeFileSync(path.join(EVIDENCE_DIR, 'home-refresh-report.json'), JSON.stringify(report, null, 2));
    if (runDir) await safeRmSync(runDir, LOG);
    console.log(`${LOG}: ${failures.length === 0 ? 'DONE' : `${failures.length} FAILURE(S)`}; evidence in ${EVIDENCE_DIR}`);
    if (failures.length > 0) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`${LOG}: unhandled error:`, err?.stack ?? err);
  process.exitCode = 1;
});

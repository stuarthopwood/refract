#!/usr/bin/env node
// Startup phase measurement for #2341 (FR-465): launches the scratch debug exe 5 times with no custom theme and 5 times with one,
// and reads the phase log `shell/startup_phases.rs` writes at debug level once the window shows. The cost of
// `ipc::themes::bootstrap` is the `theme bootstrap done` gap (it follows the `setup entered` mark). Data, profile and omp are all
// scratch (REFRACT_DATA_DIR, WEBVIEW2_USER_DATA_FOLDER, the fake `omp` shim); the real %APPDATA%\refract-tauri is never touched.
// The custom theme is proven loaded by `settings.json` still naming it after launch: a theme that fails to load is cleared there.
// Usage: CARGO_TARGET_DIR=<shared target> [REFRACT_2341_DIR=<scratch dir>] [REFRACT_2341_RUNS=5] node scripts/verify-tauri-startup-theme.mjs

import { mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { getFreePort, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, buildAndCopyExeFresh, safeRmSync, requireSharedCargoTarget, assertExeUnchanged } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { summarise, round1 } from './verify-tauri-perf-stats.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TASK_DIR = process.env.REFRACT_2341_DIR || path.join(tmpdir(), 'scratch', 'live-2341-startup');
const EVIDENCE_DIR = path.join(TASK_DIR, 'evidence');
const RUNS = Number(process.env.REFRACT_2341_RUNS || 5);
const LOG = 'verify-startup-theme';
const THEME_ID = 'per-element';
const CUSTOM = { version: 1, name: 'Per Element', base: 'dark', tokens: { 'scrollbar-thumb': '#00c853' } };
const PHASE_LINE = /startup: ([a-z ]+?) at \+(\d+)ms \(phase (\d+)ms\)/g;

/** `{ phase: { at, gap } }` from every `startup:` line in the log; the logger may colour them, so only the text is matched. */
export function parsePhases(logText) {
  const phases = {};
  for (const [, phase, at, gap] of logText.matchAll(PHASE_LINE)) phases[phase] = { at: Number(at), gap: Number(gap) };
  return phases;
}

async function waitForWindowShown(logFile, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const text = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
    const phases = parsePhases(text);
    if (phases['window shown']) return phases;
    await sleep(200);
  }
  throw new Error(`no "window shown" startup line in ${logFile} within ${timeoutMs} ms`);
}

async function runOnce({ runDir, launcherExe, exePath, shimDir, custom, index }) {
  const dir = path.join(runDir, `${custom ? 'custom' : 'plain'}-${index}`);
  const dataDir = path.join(dir, 'data');
  const importDir = path.join(dir, 'import');
  for (const d of [dataDir, importDir]) mkdirSync(d, { recursive: true });
  if (custom) {
    mkdirSync(path.join(dataDir, 'themes'), { recursive: true });
    writeFileSync(path.join(dataDir, 'themes', `${THEME_ID}.json`), JSON.stringify(CUSTOM));
    writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ version: 13, customTheme: THEME_ID }));
  }
  const logFile = path.join(dir, 'app.log');
  const extraEnv = { REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'), REFRACT_FAKE_OMP_NODE: process.execPath };
  const { child } = await launchBuiltExeWithEnv(launcherExe, exePath, { port: await getFreePort(), dataDir, importSourceDir: importDir, pathPrepend: shimDir, logFile, extraEnv });
  try {
    const phases = await waitForWindowShown(logFile, 60_000);
    if (custom) {
      const settings = JSON.parse(readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
      if (settings.customTheme !== THEME_ID) throw new Error(`the custom theme was dropped at bootstrap (settings.json customTheme=${settings.customTheme})`);
    }
    return { phases, bootstrapMs: phases['theme bootstrap done'].gap, windowShownMs: phases['window shown'].at };
  } finally {
    await stopLauncher(child).catch(() => {});
  }
}

const describe = (summary, key) => `median ${round1(summary[key].median)} ms, worst ${round1(summary[key].worst)} ms`;

async function main() {
  const realRegistry = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
  const registryBefore = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
  const failures = [];
  const report = { gitHead: gitHead(REPO_ROOT), runsPerVariant: RUNS, variants: {} };
  let runDir;
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const buildOutputDir = requireSharedCargoTarget(REPO_ROOT);
    runDir = mkdtempSync(path.join(TASK_DIR, 'run-'));
    const shimDir = path.join(runDir, 'shim');
    const exeDir = path.join(runDir, 'exe');
    const launcherExe = buildLauncher(path.join(runDir, 'launcher'));
    buildOmpShim(shimDir);
    const built = buildAndCopyExeFresh(exeDir, buildOutputDir, REPO_ROOT, { label: LOG });
    report.exeSha256 = built.hash;
    for (const custom of [false, true]) {
      const name = custom ? 'customTheme' : 'noCustomTheme';
      const runs = [];
      for (let i = 1; i <= RUNS; i += 1) {
        const run = await runOnce({ runDir, launcherExe, exePath: built.dest, shimDir, custom, index: i });
        runs.push(run);
        console.log(`${LOG}: ${name} run ${i}/${RUNS}: theme bootstrap ${run.bootstrapMs} ms, window shown at +${run.windowShownMs} ms`);
      }
      assertExeUnchanged(built.dest, built.hash, `after the ${name} runs`, LOG);
      const phaseNames = Object.keys(runs[0].phases);
      const perPhase = summarise(runs.map((r) => Object.fromEntries(phaseNames.map((p) => [p, r.phases[p]?.gap ?? 0]))), phaseNames);
      report.variants[name] = { summary: summarise(runs, ['bootstrapMs', 'windowShownMs']), phaseGapsMs: perPhase, runs };
      console.log(`${LOG}: ${name}: theme bootstrap ${describe(report.variants[name].summary, 'bootstrapMs')}; window shown ${describe(report.variants[name].summary, 'windowShownMs')}`);
    }
  } catch (err) {
    failures.push(`unhandled: ${err?.stack ?? err}`);
    console.error(`${LOG}: unhandled error:`, err?.stack ?? err);
  } finally {
    const registryAfter = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
    if (registryBefore !== registryAfter) failures.push('the real %APPDATA%\\refract-tauri\\registry.json mtime changed during the run');
    report.failures = failures;
    writeFileSync(path.join(EVIDENCE_DIR, 'startup-theme-report.json'), JSON.stringify(report, null, 2));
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

#!/usr/bin/env node
// Live CDP check for two lanes against one scratch debug build.
//   #2151: both rail toggles read Hide/Show chat (Ctrl+Shift+H) and Hide/Show right pane (Ctrl+Shift+B) in their
//          tooltips and swap glyphs between states, in Dark and Light.
//   #463:  in a 1500+ file Explorer, End then Home then End leaves `document.activeElement` on the last, first, then
//          last row (never <body>, sampled for 3 s after each key); type-ahead long jumps also land focus.
// Isolation per skill refract-tauri-live-check-isolation: scratch data dir, WebView2 profile and import dir, fake omp,
// scratch git repo, and the real %APPDATA%\refract-tauri\registry.json hashed before and after.
// Env: REFRACT_2151_463_SCRATCH_DIR, REFRACT_2151_463_PORT (default 9354). Needs the shared CARGO_TARGET_DIR.

import { mkdtempSync, writeFileSync, existsSync, copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, waitForCdpTarget, isTargetOwningPort, stopLauncher } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, buildAndCopyExeFresh, safeRmSync, requireSharedCargoTarget, switchTheme } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate, hoverRow, pressKey } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SCRATCH = process.env.REFRACT_2151_463_SCRATCH_DIR || 'C:/Users/shopwood/AppData/Local/Temp/scratch/refract-live-2151-463';
const PORT = Number(process.env.REFRACT_2151_463_PORT || 9354);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DIRS = 12;
const FILES_PER_DIR = 100;
const SUB_FILES = 26;
const KEY = { End: [35, 'End', 'End'], Home: [36, 'Home', 'Home'], Right: [39, 'ArrowRight', 'ArrowRight'], Up: [38, 'ArrowUp', 'ArrowUp'], Down: [40, 'ArrowDown', 'ArrowDown'] };
const RIGHT = `document.querySelector('[data-rail-toggle]')`;
const CHAT = `document.querySelector('[data-chat-toggle]')`;
const TOOLTIP = `document.querySelector('[data-slot="tooltip-content"]')`;
const dirName = (d) => `d${String(d).padStart(2, '0')}`;

function git(repoDir, args) {
  const r = spawnSync('git', ['-C', repoDir, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
}

/** 12 folders x (100 files + a `sub` folder with 26 files) = 1512 files in nested folders, committed so none is ignored. */
function seedFiles(repoDir) {
  for (let d = 0; d < DIRS; d += 1) {
    const dir = path.join(repoDir, dirName(d));
    mkdirSync(path.join(dir, 'sub'), { recursive: true });
    for (let f = 0; f < FILES_PER_DIR; f += 1) writeFileSync(path.join(dir, `f${String(f).padStart(3, '0')}.txt`), `${d}/${f}\n`);
    for (let f = 0; f < SUB_FILES; f += 1) writeFileSync(path.join(dir, 'sub', `g${String(f).padStart(3, '0')}.txt`), `${d}/sub/${f}\n`);
  }
  git(repoDir, ['add', '-A']);
  git(repoDir, ['-c', 'user.name=v', '-c', 'user.email=v@example.invalid', 'commit', '-q', '-m', 'seed 1512 files']);
}

const realRegistry = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
const realRegistryHash = () => (existsSync(realRegistry) ? createHash('sha256').update(readFileSync(realRegistry)).digest('hex') : 'absent');

async function main() {
  const findings = [];
  const failures = [];
  const check = (name, ok, detail) => {
    findings.push(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
    if (!ok) failures.push(name);
  };
  const dirs = {};
  const evidence = path.join(SCRATCH, 'evidence');
  let child, cdp, headSha = null;
  const registryBefore = realRegistryHash();
  try {
    mkdirSync(evidence, { recursive: true });
    const BUILD_OUTPUT_DIR = requireSharedCargoTarget(REPO_ROOT);
    headSha = gitHead(REPO_ROOT);
    for (const n of ['shim', 'data', 'import', 'exe', 'launcher']) dirs[n] = mkdtempSync(path.join(SCRATCH, `${n}-`));
    dirs.repo = makeScratchRepo(mkdtempSync(path.join(SCRATCH, 'repo-')), 'verify-2151-463');
    seedFiles(dirs.repo);
    buildOmpShim(dirs.shim);
    const launcherExe = buildLauncher(dirs.launcher);
    const built = buildAndCopyExeFresh(dirs.exe, BUILD_OUTPUT_DIR, REPO_ROOT, { label: 'verify-2151-463' });
    findings.push(`head ${headSha}; exe sha256 ${built.hash} (mtime ${built.mtime}, built this run: ${built.builtDuringThisRun}); real registry.json sha256 before: ${registryBefore}`);
    const launched = await launchBuiltExeWithEnv(launcherExe, built.dest, {
      port: PORT,
      dataDir: dirs.data,
      importSourceDir: dirs.import,
      pathPrepend: dirs.shim,
      logFile: path.join(dirs.exe, 'app.log'),
      extraEnv: { REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'), REFRACT_FAKE_OMP_NODE: process.execPath }
    });
    child = launched.child;
    cdp = await CdpSession.connect(await waitForCdpTarget(PORT, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(PORT, launched.targetPid)) throw new Error('CDP target is not owned by the launched process');
    findings.push(`launched pid ${launched.targetPid} on CDP port ${PORT}, data dir ${dirs.data}`);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 90_000, label: 'Readiness green' });

    const repoName = path.basename(dirs.repo);
    await addRepository(cdp, dirs.repo);
    await createSessionViaQuickCreate(cdp, repoName);
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');
    await cdp.waitFor(`!!(${RIGHT}) && !!(${CHAT})`, { timeoutMs: 15_000, label: 'both rail toggles rendered' });
    await sleep(800);

    const expanded = (finder) => cdp.evaluate(`(${finder}).getAttribute('aria-expanded') === 'true'`);
    const setExpanded = async (finder, want, label) => {
      if ((await expanded(finder)) === want) return;
      await cdp.click(finder);
      await cdp.waitFor(`(${finder}).getAttribute('aria-expanded') === '${want}'`, { timeoutMs: 8000, label: `${label} aria-expanded=${want}` });
    };

    // Each story runs in its own section so one failure never skips the other.
    const section = async (name, fn) => {
      try {
        await fn();
      } catch (err) {
        failures.push(`ERROR in ${name}: ${err?.stack ?? err}`);
        console.error(`verify-2151-463: ${name} FAILED:`, err?.stack ?? err);
        await cdp.screenshot(path.join(evidence, `error-${name.replace(/\W+/g, '-')}.png`)).catch(() => {});
      }
    };

    // ---- #2151 ----
    // Radix closes a tooltip on a pointermove outside the trigger's grace area, so one jump is not enough: walk the pointer
    // away from the trigger, then fall back to Escape if the tooltip is still there.
    const dismissTooltip = async () => {
      await cdp.evaluate(`document.activeElement?.blur?.()`);
      for (const [x, y] of [[400, 300], [380, 320], [360, 340], [340, 360]]) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await sleep(60);
      }
      if (await cdp.evaluate(`!!${TOOLTIP}`)) await pressKey(cdp, 27, 'Escape', 'Escape');
      await cdp.waitFor(`!${TOOLTIP}`, { timeoutMs: 8000, label: 'previous tooltip closed' });
    };
    const hoverTooltip = async (finder, verb, shortcut, shot) => {
      await dismissTooltip();
      await hoverRow(cdp, finder);
      await cdp.waitFor(`!!${TOOLTIP}`, { timeoutMs: 8000, label: `tooltip for ${verb}` });
      await sleep(450);
      const text = await cdp.evaluate(`${TOOLTIP}.textContent.replace(/\\s+/g, ' ').trim()`);
      const glyph = await cdp.evaluate(`(${finder}).querySelector('svg')?.getAttribute('class') ?? null`);
      await cdp.screenshot(path.join(evidence, shot));
      return { ok: text.startsWith(verb) && text.includes(shortcut), text, glyph, shot };
    };
    const railStates = async (tag) => {
      await setExpanded(CHAT, true, 'chat toggle');
      await setExpanded(RIGHT, false, 'right pane toggle');
      const a = await hoverTooltip(RIGHT, 'Show right pane', 'Ctrl+Shift+B', `2151-${tag}-1-right-pane-collapsed.png`);
      await setExpanded(RIGHT, true, 'right pane toggle');
      const b = await hoverTooltip(RIGHT, 'Hide right pane', 'Ctrl+Shift+B', `2151-${tag}-2-right-pane-open.png`);
      const c = await hoverTooltip(CHAT, 'Hide chat', 'Ctrl+Shift+H', `2151-${tag}-3-chat-showing.png`);
      await setExpanded(CHAT, false, 'chat toggle');
      const d = await hoverTooltip(CHAT, 'Show chat', 'Ctrl+Shift+H', `2151-${tag}-4-chat-hidden.png`);
      for (const s of [a, b, c, d]) check(`#2151 ${tag} tooltip "${s.text}"`, s.ok, `${s.shot}; glyph class ${s.glyph}`);
      check(`#2151 ${tag} right pane glyph changes`, a.glyph !== b.glyph, `${a.glyph} -> ${b.glyph}`);
      check(`#2151 ${tag} chat glyph changes`, c.glyph !== d.glyph, `${c.glyph} -> ${d.glyph}`);
      await setExpanded(CHAT, true, 'chat toggle');
      await setExpanded(RIGHT, false, 'right pane toggle');
    };
    await section('2151-dark', () => railStates('dark'));

    // ---- #463 ----
    await section('463-explorer-focus', async () => {
      const active = () =>
        cdp.evaluate(`(() => { const a = document.activeElement; return { tag: a?.tagName ?? null, path: a?.getAttribute?.('data-tree-row-path') ?? null, pos: a?.getAttribute?.('aria-posinset') ?? null, set: a?.getAttribute?.('aria-setsize') ?? null, expanded: a?.getAttribute?.('aria-expanded') ?? null }; })()`);
      const waitActivePath = async (p, label) => {
        try {
          await cdp.waitFor(`document.activeElement?.getAttribute?.('data-tree-row-path') === ${JSON.stringify(p)}`, { timeoutMs: 20_000, label });
        } catch (err) {
          const state = await active();
          const tabbable = await cdp.evaluate(`[...document.querySelectorAll('[role="tree"] [data-tree-row-path][tabindex="0"]')].map((r) => r.getAttribute('data-tree-row-path'))`);
          const visible = await cdp.evaluate(`[...document.querySelectorAll('[role="tree"] [data-tree-row-path]')].map((r) => r.getAttribute('data-tree-row-path')).filter((_, i, a) => i === 0 || i === a.length - 1)`);
          throw new Error(`${err.message}; active ${JSON.stringify(state)}; tabbable ${JSON.stringify(tabbable)}; mounted first/last ${JSON.stringify(visible)}`);
        }
      };
      const typeAhead = async (text, gapMs = 120) => {
        for (const ch of text) {
          const code = /\d/.test(ch) ? `Digit${ch}` : `Key${ch.toUpperCase()}`;
          const vk = ch.toUpperCase().charCodeAt(0);
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, code, windowsVirtualKeyCode: vk, text: ch });
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code, windowsVirtualKeyCode: vk });
          await sleep(gapMs);
        }
      };
      const expandFocused = async (label) => {
        await pressKey(cdp, ...KEY.Right);
        await cdp.waitFor(`document.activeElement?.getAttribute('aria-expanded') === 'true'`, { timeoutMs: 20_000, label });
        await sleep(800);
      };

      await setExpanded(RIGHT, true, 'right pane toggle');
      await cdp.click(`document.querySelector('[data-rail-button="file-explorer"]')`);
      await cdp.waitFor(`!!document.querySelector('[role="tree"][aria-label="Files"] [data-tree-row-path="${dirName(0)}"]')`, { timeoutMs: 30_000, label: 'Explorer root rows' });
      // Expand bottom-up with one-row arrow moves, so setup never depends on a long jump: a folder's rows grow below it and
      // never shift the folders above (the Rust listing puts folders first, so `sub` is the first child).
      await cdp.evaluate(`document.querySelector('[data-tree-row-path="${dirName(DIRS - 1)}"]').focus()`);
      for (let d = DIRS - 1; d >= 0; d -= 1) {
        const dir = dirName(d);
        await waitActivePath(dir, `focus on ${dir}`);
        await expandFocused(`${dir} expanded`);
        await pressKey(cdp, ...KEY.Down);
        await waitActivePath(`${dir}/sub`, `ArrowDown from ${dir} lands on its sub folder`);
        await expandFocused(`${dir}/sub expanded`);
        await pressKey(cdp, ...KEY.Up);
        await waitActivePath(dir, `ArrowUp returns to ${dir}`);
        if (d > 0) await pressKey(cdp, ...KEY.Up);
      }
      await sleep(700);
      findings.push(`Explorer expanded: ${DIRS} folders and their nested sub folders (${DIRS * (FILES_PER_DIR + SUB_FILES)} files)`);

      const results = [];
      for (const key of ['End', 'Home', 'End']) {
        await pressKey(cdp, ...KEY[key]);
        const samples = [];
        for (let i = 0; i < 40; i += 1) {
          await sleep(75);
          samples.push(await active());
        }
        const final = samples.at(-1);
        const bodySamples = samples.filter((s) => s.tag === 'BODY').length;
        const shot = `463-${results.length + 1}-after-${key}.png`;
        await cdp.screenshot(path.join(evidence, shot));
        results.push({ key, final, bodySamples });
        check(`#463 ${key} #${results.length} focus is a row, stable, never <body>`, final.path !== null && final.tag !== 'BODY' && bodySamples === 0 && samples.slice(-10).every((s) => s.path === final.path), `${JSON.stringify(final)}; <body> in ${bodySamples}/40 samples; ${shot}`);
      }
      const [end1, home, end2] = results;
      check('#463 Home lands on the first row', home.final.path === dirName(0) && home.final.pos === '1', JSON.stringify(home.final));
      for (const [i, end] of [end1, end2].entries()) {
        check(`#463 End #${i + 1} lands on the last row`, !!end.final.path?.startsWith(`${dirName(DIRS - 1)}/`) && end.final.pos === end.final.set && end.final.expanded !== 'true', JSON.stringify(end.final));
      }
      check('#463 both End presses land on the same row', end1.final.path === end2.final.path, `${end1.final.path} vs ${end2.final.path}`);

      await sleep(700);
      await typeAhead(dirName(3));
      await waitActivePath(dirName(3), 'type-ahead long jump to d03');
      const ta1 = await active();
      await cdp.screenshot(path.join(evidence, '463-4-typeahead-d03.png'));
      await sleep(700);
      await typeAhead(dirName(10));
      await waitActivePath(dirName(10), 'type-ahead long jump to d10');
      const ta2 = await active();
      check('#463 type-ahead long jumps land focus on the row', ta1.tag !== 'BODY' && ta2.tag !== 'BODY', `${JSON.stringify(ta1)} then ${JSON.stringify(ta2)}`);

      // Informational only: a 40 ms burst is faster than a person types, so it is recorded, not asserted.
      await sleep(700);
      await typeAhead(dirName(5), 40);
      const burst = await cdp.waitFor(`document.activeElement?.getAttribute?.('data-tree-row-path') === ${JSON.stringify(dirName(5))}`, { timeoutMs: 20_000, label: 'burst' }).then(() => 'landed on d05', () => 'did NOT land on d05');
      findings.push(`INFO #463 40 ms burst type-ahead "d05": ${burst}; active ${JSON.stringify(await active())}`);
    });

    // ---- #2151 in Light, through the real Profile menu ----
    await section('2151-light', async () => {
      await setExpanded(RIGHT, false, 'right pane toggle');
      await switchTheme(cdp, 'light', 'Light');
      await sleep(600);
      await railStates('light');
    });

    const registryAfter = realRegistryHash();
    check('real %APPDATA%\\refract-tauri\\registry.json untouched', registryAfter === registryBefore, `before ${registryBefore}, after ${registryAfter}`);
  } catch (err) {
    failures.push(`ERROR ${err?.stack ?? err}`);
    if (cdp) await cdp.screenshot(path.join(evidence, 'error.png')).catch(() => {});
    console.error('verify-2151-463: FAILED:', err?.stack ?? err);
  } finally {
    writeFileSync(path.join(evidence, 'report.json'), JSON.stringify({ gitHead: headSha, findings, failures, exitCode: failures.length ? 1 : 0 }, null, 2));
    if (cdp) cdp.close();
    if (child) await stopLauncher(child).catch(() => {});
    try {
      if (dirs.exe && existsSync(path.join(dirs.exe, 'app.log'))) copyFileSync(path.join(dirs.exe, 'app.log'), path.join(evidence, 'app.log'));
    } catch {}
    for (const d of Object.values(dirs)) await safeRmSync(d);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

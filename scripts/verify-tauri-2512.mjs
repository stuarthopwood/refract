#!/usr/bin/env node
// Live CDP check for the Personal Agent character (#2512, T330). A scratch copy of the debug exe runs against a scratch
// REFRACT_DATA_DIR and the recorded-frame fake `omp` in serve mode; the real Rust avatar driver follows the Session, and the
// poses a model would cause (thinking, tool, approval, error) are injected as OMP frames. Never %APPDATA%\refract-tauri.
// Usage: CARGO_TARGET_DIR=<shared target dir> node scripts/verify-tauri-2512.mjs   (REFRACT_2512_DIR overrides the scratch dir; REFRACT_2512_EXE_DIR runs a pinned copy of the exe and its DLLs instead of the shared target's)
import { mkdirSync, mkdtempSync, writeFileSync, appendFileSync, copyFileSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, safeRmSync, requireSharedCargoTarget, assertExeUnchanged, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { addRepository } from './verify-tauri-session-list-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TASK_DIR = process.env.REFRACT_2512_DIR || path.join(tmpdir(), 'scratch', 'avatar2512');
const EVIDENCE_DIR = path.join(TASK_DIR, 'evidence');
const LOG = 'verify-2512';
const SLEEPY_AFTER_MS = 300_000; // driver.rs SLEEPY_AFTER
const MAX_IDLE_CORE_FRACTION = 0.02; // spec plan risk 5 target
const REST_POSES = ['idle', 'listening', 'thinking', 'working', 'waiting', 'concerned', 'sleepy'];

const ps = (script) => spawnSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true }).stdout.trim();

async function main() {
  const failures = [];
  const results = [];
  const poses = {};
  const timings = {};
  let current = null;
  const check = (condition, message) => {
    current?.[condition ? 'pass' : 'fail'].push(message);
    if (!condition) {
      failures.push(`${current?.name ?? '-'}: ${message}`);
      console.error(`${LOG}: FAIL: ${message}`);
    }
  };
  const realRegistry = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
  const realRegistryMtimeBefore = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
  let child, cdp, exeHash, runDir, appPid;
  const shots = [];
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    // Other lanes rebuild the shared target's refract-tauri.exe from their own branches, and a build without the embedded
    // frontend loads devUrl ("localhost refused to connect"), so Readiness never goes green. REFRACT_2512_EXE_DIR pins a copy built from this checkout.
    const sharedBuildDir = requireSharedCargoTarget(REPO_ROOT);
    const buildOutputDir = process.env.REFRACT_2512_EXE_DIR || sharedBuildDir;
    runDir = mkdtempSync(path.join(TASK_DIR, 'run-'));
    const dirs = Object.fromEntries(['shim', 'data', 'import', 'repo', 'exe', 'launcher', 'serve'].map((n) => [n, path.join(runDir, n)]));
    for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
    for (const f of ['refract-tauri.exe', 'refract-voice.exe', 'onnxruntime.dll', 'sherpa-onnx-c-api.dll']) {
      if (existsSync(path.join(buildOutputDir, f))) copyFileSync(path.join(buildOutputDir, f), path.join(dirs.exe, f));
    }
    const exePath = path.join(dirs.exe, 'refract-tauri.exe');
    exeHash = sha256OfFile(exePath);
    const callsFile = path.join(dirs.exe, 'host-calls.jsonl');
    writeFileSync(path.join(dirs.data, 'settings.json'), JSON.stringify({ personalAgentCharacterId: 'skippy' }));
    writeFileSync(callsFile, '');

    buildOmpShim(dirs.shim);
    const launcherExe = buildLauncher(dirs.launcher);
    const port = await getFreePort();
    const launched = await launchBuiltExeWithEnv(launcherExe, exePath, {
      port, dataDir: dirs.data, importSourceDir: dirs.import, pathPrepend: dirs.shim, logFile: path.join(dirs.exe, 'app.log'),
      extraEnv: {
        REFRACT_OMP_SESSIONS_DIR: dirs.serve,
        REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
        REFRACT_FAKE_OMP_NODE: process.execPath,
        REFRACT_FAKE_OMP_SCENARIO: 'conversations-1861',
        REFRACT_FAKE_OMP_SERVE_ROOT: dirs.serve,
        REFRACT_FAKE_OMP_HOST_TOOL_CALLS: callsFile
      }
    });
    child = launched.child;
    appPid = launched.targetPid;
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, appPid)) throw new Error(`${LOG}: CDP target on port ${port} is not owned by pid ${appPid}`);
    assertExeUnchanged(exePath, exeHash, 'after launch', LOG);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });

    const q = (expr) => cdp.evaluate(expr);
    const shot = async (name) => { await cdp.screenshot(path.join(EVIDENCE_DIR, name)); shots.push(name); };
    const ONLY = process.env.REFRACT_2512_ONLY ? process.env.REFRACT_2512_ONLY.split(',') : null;
    const scenario = async (name, title, fn) => {
      if (ONLY && !ONLY.includes(name)) return;
      current = { name, title, pass: [], fail: [], verdict: 'PASS' };
      try { await fn(); } catch (err) { failures.push(`${name}: threw ${err?.message ?? err}`); current.fail.push(`threw ${err?.message ?? err}`); await cdp.screenshot(path.join(EVIDENCE_DIR, `zz-${name}-error.png`)).catch(() => {}); }
      if (current.fail.length) current.verdict = 'FAIL';
      results.push(current);
      console.log(`${LOG}: [${current.verdict}] ${name}: ${title}`);
      current = null;
    };

    // The Personal Agent row only shows once a Project exists; the character itself belongs to the Personal Agent Session alone.
    await addRepository(cdp, makeScratchRepo(path.join(dirs.repo, 'proj2512'), LOG));
    const opened = await q(`window.refract.sessions.openPersonalAgent()`);
    if (!opened?.ok) throw new Error(`${LOG}: openPersonalAgent failed: ${JSON.stringify(opened)}`);
    const pa = opened.value.id;
    const started = await q(`window.refract.sessions.open(${JSON.stringify(pa)}, true)`);
    if (!started?.ok) throw new Error(`${LOG}: sessions.open(Personal Agent) failed: ${JSON.stringify(started)}`);
    await cdp.waitFor(`window.refract.sessions.list().then((r) => r.ok && ['idle', 'working', 'needs-you'].includes(r.value.find((s) => s.id === ${JSON.stringify(pa)})?.status))`, { timeoutMs: 60_000, label: 'Personal Agent running' });
    const PANE = `[data-session-pane="${pa}"]`;
    const CHARACTER = `${PANE} [aria-label^="Personal Agent character"]`;
    const COMPOSER = `document.querySelector('${PANE} [aria-label="Message"]')`;
    const showPane = async () => {
      if (!(await q(`!!document.querySelector('${PANE}')`))) {
        await cdp.click(`Array.from(document.querySelectorAll('button, a, [role="treeitem"], [role="option"]')).find((el) => /^(Personal Agent|My Agent)/.test(el.textContent.trim()))`);
      }
      await cdp.waitFor(`!!document.querySelector('${PANE}')`, { timeoutMs: 15_000, label: 'Personal Agent pane shown' });
    };
    await showPane();
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await cdp.send('Performance.enable');

    // Counts every rAF request and every canvas drawImage, so a "draws nothing" claim has a number behind it.
    await q(`(() => { if (window.__n) return true; window.__n = { raf: 0, draws: 0 }; const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => { window.__n.raf++; return raf(cb); }; const di = CanvasRenderingContext2D.prototype.drawImage; CanvasRenderingContext2D.prototype.drawImage = function (...a) { window.__n.draws++; return di.apply(this, a); }; return true; })()`);
    await q(`(() => { if (window.__errs) return true; window.__errs = []; window.addEventListener('error', (e) => window.__errs.push(String(e.message))); window.addEventListener('unhandledrejection', (e) => window.__errs.push(String(e.reason))); return true; })()`);
    const count = async (ms) => { await q(`(window.__n.raf = 0, window.__n.draws = 0, true)`); await sleep(ms); return q(`({ ...window.__n })`); };
    const label = () => q(`document.querySelector('${CHARACTER}')?.getAttribute('aria-label') ?? null`);
    const waitPose = async (emotion, timeoutMs = 15_000) => {
      await cdp.waitFor(`document.querySelector('${CHARACTER}')?.getAttribute('aria-label')?.endsWith(', ${emotion}') === true`, { timeoutMs, label: `pose ${emotion}` });
      poses[emotion] = true;
    };
    const cornerShot = async (name) => {
      const r = await q(`(() => { const c = document.querySelector('${CHARACTER}'); if (!c) return null; const b = c.getBoundingClientRect(); return { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: b.width + 48, height: b.height + 48 }; })()`);
      if (!r) return shot(name);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } });
      writeFileSync(path.join(EVIDENCE_DIR, name), Buffer.from(data, 'base64'));
      shots.push(name);
    };
    const inject = (frame) => appendFileSync(callsFile, `${JSON.stringify(frame)}\n`);
    const send = async (text) => {
      const r = await q(`window.refract.chat.send(${JSON.stringify(pa)}, ${JSON.stringify(text)}).then((r) => ({ ok: r.ok, error: r.ok ? null : r.error }))`);
      if (!r?.ok) throw new Error(`chat.send failed: ${JSON.stringify(r)}`);
    };
    const idle = () => waitForSessionStatus(cdp, pa, 'idle', { timeoutMs: 60_000 });
    const key = (type, k, vk, extra = {}) => cdp.send('Input.dispatchKeyEvent', { type, key: k, windowsVirtualKeyCode: vk, ...extra });
    const cpu = async (ms) => {
      const m = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
      const a = await m();
      await sleep(ms);
      const b = await m();
      const wall = b.Timestamp - a.Timestamp;
      return { wallS: wall, taskS: b.TaskDuration - a.TaskDuration, scriptS: b.ScriptDuration - a.ScriptDuration, fraction: (b.TaskDuration - a.TaskDuration) / wall };
    };

    // --- The seven rest poses, driven by the real driver from real Session status plus injected OMP frames. ---
    await scenario('poses', 'idle, listening, thinking, working, waiting, concerned', async () => {
      await send('Say hello');
      await idle();
      await cdp.waitFor(`!!document.querySelector('${CHARACTER}')`, { timeoutMs: 15_000, label: 'character mounted' });
      await waitPose('idle');
      check((await label()) === 'Personal Agent character, idle', `idle label reads ${await label()}`);
      await cornerShot('pose-idle.png');
      await shot('full-idle.png');

      await cdp.click(COMPOSER);
      await cdp.send('Input.insertText', { text: 'a draft the character must not read' });
      await waitPose('listening');
      await cornerShot('pose-listening.png');
      await key('keyDown', 'a', 65, { modifiers: 2, commands: ['selectAll'] });
      await key('keyUp', 'a', 65, { modifiers: 2 });
      await key('rawKeyDown', 'Backspace', 8);
      await key('keyUp', 'Backspace', 8);
      await waitPose('idle');
      check(true, 'clearing the draft returns the character to idle');

      await send('HOLD think about it');
      await waitPose('thinking');
      await cornerShot('pose-thinking.png');
      inject({ type: 'tool_execution_start', toolCallId: 'call-2512', toolName: 'write', args: { path: 'note.txt', content: 'hi' }, intent: 'Creating note.txt' });
      await waitPose('working');
      await cornerShot('pose-working.png');
      inject({ type: 'extension_ui_request', id: 'dlg-2512', method: 'select', title: 'Allow tool: write\nPath: note.txt\nContent:\nhi', options: ['Allow', 'Deny'] });
      await waitPose('waiting');
      await cornerShot('pose-waiting.png');
      const answered = await q(`window.refract.chat.answer(${JSON.stringify(pa)}, 'dlg-2512', { approve: true, option: 'Allow' }).then((r) => r.ok)`);
      check(answered === true, 'the approval was answered through the app');
      // An unfinished tool row keeps a spinner animating on the page, which the idle-cost scenario would charge to the character.
      inject({ type: 'tool_execution_end', toolCallId: 'call-2512', toolName: 'write', result: { content: [{ type: 'text', text: 'Successfully wrote 2 bytes to note.txt' }] }, isError: false });
      inject({ type: 'message_end', messageId: 'msg-err-2512', message: { role: 'assistant', content: [{ type: 'text', text: '' }], stopReason: 'error', errorMessage: 'The model request failed.', timestamp: 0 } });
      await waitPose('concerned');
      await cornerShot('pose-concerned.png');
      inject({ __serve_settle__: true });
      await idle();
      const afterError = await label();
      check(afterError === 'Personal Agent character, concerned', `concerned outlasts the failed turn's idle: ${afterError}`);
      poses.concernedPersistsAfterIdleStatus = afterError === 'Personal Agent character, concerned';

      await send('Say hello again');
      await idle();
      await waitPose('idle');
      await cornerShot('pose-idle-after-error.png');
    });
    const lastSignalAt = Date.now();

    await scenario('idle-cost', 'main-thread cost of the animated idle character in a focused pane', async () => {
      const focus = await q(`({ hasFocus: document.hasFocus(), visibility: document.visibilityState })`);
      check(focus.hasFocus && focus.visibility === 'visible', `the window is focused and visible: ${JSON.stringify(focus)}`);
      const animated = await count(2000);
      // Calm poses draw from a 10 fps timer (539012df1), so the proof of animation is draws, not rAF requests.
      check(animated.draws > 0, `the focused idle character animates: ${JSON.stringify(animated)}`);
      timings.animatedWithCharacter = await cpu(30_000);
      console.log(`${LOG}: idle cost with character ${JSON.stringify(timings.animatedWithCharacter)}`);
      // The same pane with the character hidden isolates what the character itself costs.
      await q(`window.refract.settings.setPersonalAgentCharacter(false).then((r) => r.ok)`);
      await cdp.waitFor(`!document.querySelector('${CHARACTER}')`, { timeoutMs: 10_000, label: 'character removed' });
      timings.baselineWithoutCharacter = await cpu(30_000);
      console.log(`${LOG}: idle cost without character ${JSON.stringify(timings.baselineWithoutCharacter)}`);
      await q(`window.refract.settings.setPersonalAgentCharacter(true).then((r) => r.ok)`);
      await cdp.waitFor(`!!document.querySelector('${CHARACTER}')`, { timeoutMs: 10_000, label: 'character restored' });
      const delta = timings.animatedWithCharacter.fraction - timings.baselineWithoutCharacter.fraction;
      timings.characterDeltaFraction = delta;
      check(timings.animatedWithCharacter.fraction <= MAX_IDLE_CORE_FRACTION, `total main-thread load ${(timings.animatedWithCharacter.fraction * 100).toFixed(2)}% of one core (target at most 2%; the character adds ${(delta * 100).toFixed(2)} points over the same pane without it)`);
    });

    // Settings always opens on Appearance, so every visit picks its section again.
    const openSettingsSection = async (sectionLabel) => {
      await cdp.click(`document.querySelector('button[aria-label="Settings"]')`);
      await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]') && !!document.querySelector('nav[aria-label="Settings sections"]')`, { timeoutMs: 15_000, label: 'Settings open' });
      const item = `Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === ${JSON.stringify(sectionLabel)})`;
      await cdp.click(item);
      await cdp.waitFor(`${item}?.getAttribute('aria-current') === 'page'`, { timeoutMs: 10_000, label: `${sectionLabel} selected` });
    };

    await scenario('hide-show', 'Hide character turns the Settings switch off and the switch brings it back', async () => {
      const hide = `document.querySelector('${PANE} button[aria-label="Hide character"]')`;
      check(await q(`!!${hide}`), 'Hide character is in the corner');
      await cdp.click(hide);
      await cdp.waitFor(`!document.querySelector('${CHARACTER}')`, { timeoutMs: 10_000, label: 'hidden' });
      check(await q(`window.refract.settings.get().then((r) => r.ok && r.value.personalAgentCharacter === false)`), 'Hide wrote the persisted Show character setting');
      check(await q(`!document.querySelector('${PANE} button[aria-label^="Show character"]')`), 'no Show character button is offered after Hide');
      await cdp.waitFor(`document.activeElement === document.querySelector('${PANE} [aria-label="Message"]')`, { timeoutMs: 5000, label: 'focus in the composer' }).catch(() => check(false, 'the composer took keyboard focus after Hide'));
      const hiddenDraws = await count(2000);
      check(hiddenDraws.draws === 0, `a hidden character draws nothing: ${JSON.stringify(hiddenDraws)}`);
      await shot('hidden.png');
      await openSettingsSection('Personal Agent');
      await cdp.waitFor(`!!document.getElementById('character-toggle')`, { timeoutMs: 15_000, label: 'Personal Agent settings' });
      check((await q(`document.getElementById('character-toggle').getAttribute('aria-checked')`)) === 'false', 'the Settings switch reads off after Hide');
      await cdp.click(`document.getElementById('character-toggle')`);
      await cdp.waitFor(`document.getElementById('character-toggle').getAttribute('aria-checked') === 'true'`, { timeoutMs: 5000, label: 'switch on' });
      await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
      await showPane();
      await cdp.waitFor(`!!document.querySelector('${CHARACTER}')`, { timeoutMs: 10_000, label: 'character back' });
      await shot('shown-again.png');
    });
    // The scratch settings.json is seeded with a retired id ("skippy"), so everything before the `characters` scenario also runs on the fallback.
    await scenario('unknown-stored-id', 'a stored id outside the catalogue resolves to Bolt in the picker and on the canvas', async () => {
      const stored = await q(`window.refract.settings.get().then((r) => r.ok && r.value.personalAgentCharacterId)`);
      const manifest = await q(`window.refract.avatar.getManifest().then((r) => r.ok ? { id: r.value.id, name: r.value.name } : null)`);
      check(manifest?.id === 'bot-1', `the corner manifest is bot-1 (settings read ${JSON.stringify(stored)}): ${JSON.stringify(manifest)}`);
      const canvas = await q(`(() => { const c = document.querySelector('${CHARACTER}'); if (!c) return null; const blank = document.createElement('canvas'); blank.width = c.width; blank.height = c.height; return { w: c.width, h: c.height, drawn: c.toDataURL() !== blank.toDataURL() }; })()`);
      check(canvas?.drawn === true, `the corner canvas shows drawn art, not a blank: ${JSON.stringify(canvas)}`);
      check((await q(`window.__errs.length`)) === 0, `no page error or unhandled rejection since launch: ${JSON.stringify(await q(`window.__errs`))}`);
      await openSettingsSection('Personal Agent');
      await cdp.waitFor(`document.querySelectorAll('button[role="radio"]').length === 6`, { timeoutMs: 15_000, label: 'six picker tiles' });
      const checked = await q(`Array.from(document.querySelectorAll('button[role="radio"]')).filter((el) => el.getAttribute('aria-checked') === 'true').map((el) => el.getAttribute('aria-label'))`);
      check(checked.length === 1 && checked[0] === manifest?.name, `exactly one tile is checked and it is ${manifest?.name}: ${JSON.stringify(checked)}`);
      await shot('picker-unknown-stored-id.png');
      await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
      await showPane();
    });
    await scenario('settings-switch', 'Settings > Personal Agent > Show character, off then on', async () => {
      await openSettingsSection('Personal Agent');
      await cdp.waitFor(`!!document.getElementById('character-toggle')`, { timeoutMs: 15_000, label: 'Personal Agent settings' });
      const on = () => q(`document.getElementById('character-toggle').getAttribute('aria-checked')`);
      check((await on()) === 'true', `the switch starts on: ${await on()}`);
      await cdp.click(`document.getElementById('character-toggle')`);
      await cdp.waitFor(`document.getElementById('character-toggle').getAttribute('aria-checked') === 'false'`, { timeoutMs: 5000, label: 'switch off' });
      const pickerOff = await q(`(() => { const tiles = Array.from(document.querySelectorAll('button[role="radio"]')); return { count: tiles.length, enabled: tiles.filter((t) => !t.disabled && t.getAttribute('aria-disabled') !== 'true').length, note: /Turn on a character placement/.test(document.body.textContent) }; })()`);
      check(pickerOff.count === 6 && pickerOff.enabled === 0 && pickerOff.note, `every character placement off: the picker is disabled with its note: ${JSON.stringify(pickerOff)}`);
      await shot('picker-disabled.png');
      await shot('settings-off.png');
      await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
      await showPane();
      await sleep(500);
      check(await q(`!document.querySelector('${CHARACTER}')`), 'switched off: no character');
      await shot('chat-switched-off.png');
      await openSettingsSection('Personal Agent');
      await cdp.waitFor(`!!document.getElementById('character-toggle')`, { timeoutMs: 15_000, label: 'Personal Agent settings reopened' });
      await cdp.click(`document.getElementById('character-toggle')`);
      await cdp.waitFor(`document.getElementById('character-toggle').getAttribute('aria-checked') === 'true'`, { timeoutMs: 5000, label: 'switch on' });
      await shot('settings-on.png');
      await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
      await showPane();
      await cdp.waitFor(`!!document.querySelector('${CHARACTER}')`, { timeoutMs: 10_000, label: 'character back after switch on' });
      check(true, 'switched on: the character is back');
    });

    const stillCheck = async (name, title, enter, leave, shotName) => scenario(name, title, async () => {
      await enter();
      await sleep(600);
      const c = await count(3000);
      check(c.raf === 0 && c.draws === 0, `no rAF request and no draw for 3 s: ${JSON.stringify(c)}`);
      check(await q(`!!document.querySelector('${CHARACTER}')`), 'the still character is still shown');
      await cornerShot(shotName);
      await leave();
      await sleep(600);
      const back = await count(2000);
      check(back.draws > 0, `the loop resumes when the signal clears: ${JSON.stringify(back)}`);
    });
    const media = (features) => cdp.send('Emulation.setEmulatedMedia', { features });
    await stillCheck('reduced-motion-os', 'OS prefers-reduced-motion leaves no rAF', () => media([{ name: 'prefers-reduced-motion', value: 'reduce' }]), () => media([{ name: 'prefers-reduced-motion', value: 'no-preference' }]), 'still-os-reduced.png');
    await stillCheck('reduced-motion-app', 'Settings Reduce motion leaves no rAF', () => q(`window.refract.settings.setReduceMotion(true).then((r) => r.ok)`), () => q(`window.refract.settings.setReduceMotion(false).then((r) => r.ok)`), 'still-app-reduced.png');
    await stillCheck('forced-colours', 'forced-colors: active leaves no rAF and draws the outlined idle frame', () => media([{ name: 'forced-colors', value: 'active' }]), () => media([{ name: 'forced-colors', value: 'none' }]), 'still-forced-colours.png');

    await scenario('hidden-window', 'a minimised window draws nothing', async () => {
      const hwnd = `Add-Type 'using System; using System.Runtime.InteropServices; public class W { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); }'; $p = Get-Process -Id ${Number(appPid)}; $h = $p.MainWindowHandle; [W]::ShowWindow($h, %CMD%) | Out-Null; Start-Sleep -Milliseconds 500; "handle=$h iconic=$([W]::IsIconic($h))"`;
      const minimised = ps(hwnd.replace('%CMD%', '6'));
      console.log(`${LOG}: minimise -> ${minimised}`);
      try {
        // The scenario setup forces focus emulation on; a real minimise is only visible to the page once it is off.
        await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
        const state = `({ vis: document.visibilityState, focus: document.hasFocus(), sx: window.screenX, sy: window.screenY, ow: window.outerWidth, oh: window.outerHeight, iw: window.innerWidth, ih: window.innerHeight, ax: screen.availWidth })`;
        await sleep(1500);
        console.log(`${LOG}: minimised page state ${JSON.stringify(await q(state))}`);
        const c = await count(3000);
        check(c.raf === 0 && c.draws === 0, `no rAF request and no draw while minimised (page state ${JSON.stringify(await q(state))}): ${JSON.stringify(c)}`);
      } finally {
        console.log(`${LOG}: restore -> ${ps(hwnd.replace('%CMD%', '9'))}`);
        await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      }
      await cdp.waitFor(`document.visibilityState === 'visible'`, { timeoutMs: 10_000, label: 'document visible again' });
      await sleep(600);
      const back = await count(2000);
      check(back.draws > 0, `drawing resumes when the window is restored: ${JSON.stringify(back)}`);
    });

    await scenario('sleepy', 'a silent idle Session falls asleep after 300 s', async () => {
      const left = lastSignalAt + SLEEPY_AFTER_MS - Date.now();
      if (left > 0) await sleep(left);
      await waitPose('sleepy', 90_000);
      await cornerShot('pose-sleepy.png');
      await shot('full-sleepy.png');
    });

    // Runs after `sleepy`: the injected snapshots carry a seq above any real one, so the driver's own events are dropped from here on.
    const FRAME_EMOTIONS = { idle: 'idle', working: 'working', thinking: 'thinking', excited: 'excited', surprised: 'surprised', concerned: 'concerned' };
    let injectedSeq = 1_000_000;
    const emitAvatarState = (emotion, restEmotion, frameKey) => q(`window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'avatar:state', payload: ${JSON.stringify({ agentId: pa, emotion, restEmotion, frameKey, ttlMs: 600_000, seq: ++injectedSeq })} })`);
    const canvasFingerprint = () => q(`(() => { const c = document.querySelector('${CHARACTER}'); if (!c) return null; try { const d = c.toDataURL(); let h = 0; for (let i = 0; i < d.length; i++) h = (h * 31 + d.charCodeAt(i)) | 0; return h; } catch { return null; } })()`);
    await scenario('characters', 'each of the six characters, in each of its six frames', async () => {
      const catalog = await q(`window.refract.avatar.getCharacters()`);
      check(catalog?.ok && catalog.value.characters.length === 6, `the catalog holds six characters: ${catalog?.ok ? catalog.value.characters.map((c) => c.id).join(',') : JSON.stringify(catalog)}`);
      const bad = await q(`window.refract.settings.setPersonalAgentCharacterId('no-such-character').then((r) => r.ok)`);
      check(bad === false, 'an id outside the catalog is rejected');
      const idleFingerprints = new Map();
      for (const { id } of catalog.value.characters) {
        const set = await q(`window.refract.settings.setPersonalAgentCharacterId(${JSON.stringify(id)}).then((r) => r.ok && r.value.personalAgentCharacterId)`);
        check(set === id, `${id}: the setting is saved as ${set}`);
        // The manifest and the frames swap live, with no reload: wait for the manifest the corner reads.
        await cdp.waitFor(`window.refract.avatar.getManifest().then((r) => r.ok && r.value.id === ${JSON.stringify(id)})`, { timeoutMs: 10_000, label: `${id} manifest` });
        for (const [frame, emotion] of Object.entries(FRAME_EMOTIONS)) {
          await emitAvatarState(emotion, REST_POSES.includes(emotion) ? emotion : 'idle', frame);
          await waitPose(emotion);
          await sleep(400);
          if (frame === 'idle') idleFingerprints.set(id, await canvasFingerprint());
          await cornerShot(`character-${id}-${frame}.png`);
        }
      }
      const prints = [...idleFingerprints.values()];
      check(prints.every((p) => p !== null) && new Set(prints).size === prints.length, `each character draws its own idle art: ${JSON.stringify([...idleFingerprints])}`);
      await q(`window.refract.settings.setPersonalAgentCharacterId('bot-1').then((r) => r.ok)`);
    });

    await scenario('character-picker', 'Settings > Personal Agent character picker at 100% and 200% zoom', async () => {
      await openSettingsSection('Personal Agent');
      await cdp.waitFor(`!!document.getElementById('character-toggle')`, { timeoutMs: 15_000, label: 'Personal Agent settings' });
      const { w, h } = await q(`({ w: window.innerWidth, h: window.innerHeight })`);
      try {
        for (const zoom of [1, 2]) {
          // 200% zoom is half the CSS viewport at twice the pixel density, the layout a browser zoom produces.
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: Math.round(w / zoom), height: Math.round(h / zoom), deviceScaleFactor: zoom, mobile: false });
          await sleep(600);
          await q(`(document.querySelector('[role="radiogroup"][aria-labelledby="personal-agent-character-label"]')?.scrollIntoView({ block: 'center' }), true)`);
          await sleep(300);
          const overflow = await q(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
          check(overflow <= 0, `${zoom * 100}% zoom: the page has no horizontal overflow (${overflow}px)`);
          await shot(`character-picker-${zoom * 100}.png`);
        }
      } finally {
        await cdp.send('Emulation.clearDeviceMetricsOverride');
      }
      await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
    });

    // Backing-store steps and fit steps mirror characterSize.ts; the page is asserted against them, not against the app's own helper.
    const BACKING = [64, 128, 256, 512];
    const FIT = [256, 128, 64, 32, 16, 8];
    const CHOSEN = { small: 64, medium: 128, large: 256 };
    const placementInfo = (placement) => q(`(() => {
      const root = document.querySelector('[data-character-placement="${placement}"]');
      if (!root) return null;
      const canvas = root.querySelector('canvas');
      const slot = root.closest('[data-character-slot]');
      const ctx = canvas.getContext('2d');
      return { size: root.getAttribute('data-character-size'), css: parseFloat(canvas.style.width), cssH: parseFloat(canvas.style.height), w: canvas.width, h: canvas.height, dpr: window.devicePixelRatio, slotWidth: slot ? slot.clientWidth : null, slotHeight: slot ? slot.getBoundingClientRect().height : null, smoothing: ctx.imageSmoothingEnabled };
    })()`);
    const assertPlacementGeometry = (placement, size, info) => {
      check(info !== null, `${placement}: the character is on the page`);
      if (info === null) return;
      check(info.size === size, `${placement}: data-character-size is ${size}: ${JSON.stringify(info)}`);
      const expectedCss = info.slotWidth === null ? CHOSEN[size] : (FIT.find((s) => s <= Math.min(CHOSEN[size], info.slotWidth)) ?? 8);
      check(info.css === expectedCss && info.cssH === expectedCss, `${placement}/${size}: CSS size is ${expectedCss} (slot ${info.slotWidth}px wide): ${JSON.stringify(info)}`);
      const expectedBacking = BACKING.find((s) => s >= expectedCss * Math.min(Math.max(info.dpr, 1), 2)) ?? 512;
      check(info.w === info.h && info.w === expectedBacking && 512 % info.w === 0, `${placement}/${size}: backing store ${info.w}x${info.h} is ${expectedBacking}, a whole divisor of 512, at DPR ${info.dpr}`);
      check(info.smoothing === false, `${placement}/${size}: image smoothing is off`);
      if (info.slotHeight !== null) check(info.slotHeight >= expectedCss, `${placement}/${size}: the slot (${info.slotHeight}px) grows to hold the ${expectedCss}px character`);
    };
    const setPlacement = async (placement, enabled) => check(await q(`window.refract.settings.setPersonalAgentCharacterPlacement(${JSON.stringify(placement)}, ${enabled}).then((r) => r.ok)`), `${placement} switch written ${enabled ? 'on' : 'off'}`);
    const setSize = async (placement, size) => check(await q(`window.refract.settings.setPersonalAgentCharacterSize(${JSON.stringify(placement)}, ${JSON.stringify(size)}).then((r) => r.ok)`), `${placement} size written ${size}`);
    const waitSize = (placement, size) => cdp.waitFor(`document.querySelector('[data-character-placement="${placement}"]')?.getAttribute('data-character-size') === '${size}'`, { timeoutMs: 10_000, label: `${placement} ${size}` });

    await scenario('placements', 'Session list row and Above Add project: switches, sizes, crisp backing stores, Hide, no Session', async () => {
      await showPane();
      check(await q(`!document.querySelector('[data-character-placement="row"]') && !document.querySelector('[data-character-placement="footer"]')`), 'the row and footer characters are off by default');
      assertPlacementGeometry('corner', 'medium', await placementInfo('corner'));

      await setPlacement('row', true);
      await setPlacement('footer', true);
      for (const placement of ['row', 'footer']) await cdp.waitFor(`!!document.querySelector('[data-character-placement="${placement}"] canvas')`, { timeoutMs: 10_000, label: `${placement} character mounted` });
      check(await q(`(() => { const slot = document.querySelector('[data-character-slot="footer"]'); const next = slot?.nextElementSibling; return !!next && /Add project/i.test(next.textContent + (next.getAttribute('aria-label') ?? '')); })()`), 'the footer character sits directly above the Add project control');

      const originalViewport = await q(`({ w: window.innerWidth, h: window.innerHeight })`);
      try {
        for (const dpr of [1, 2]) {
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: originalViewport.w, height: originalViewport.h, deviceScaleFactor: dpr, mobile: false });
          await sleep(600);
          for (const size of ['small', 'medium', 'large']) {
            for (const placement of ['row', 'footer']) await setSize(placement, size);
            for (const placement of ['row', 'footer']) await waitSize(placement, size);
            await sleep(500);
            for (const placement of ['row', 'footer']) assertPlacementGeometry(placement, size, await placementInfo(placement));
            await shot(`placements-${size}-dpr${dpr}.png`);
          }
        }
      } finally {
        await cdp.send('Emulation.clearDeviceMetricsOverride');
      }
      for (const placement of ['row', 'footer']) await setSize(placement, 'medium');

      // The hover Hide control is 24 px and is revealed by keyboard focus, not only by hover.
      const hideBox = await q(`(() => { const b = document.querySelector('${PANE} [data-character-placement="corner"] button[aria-label="Hide character"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
      check(hideBox !== null && hideBox.w === 24 && hideBox.h === 24, `Hide character is 24x24: ${JSON.stringify(hideBox)}`);
      const opacity = () => q(`parseFloat(getComputedStyle(document.querySelector('${PANE} [data-character-placement="corner"] button[aria-label="Hide character"]')).opacity)`);
      await q(`(document.activeElement?.blur?.(), true)`);
      await cdp.waitFor(`parseFloat(getComputedStyle(document.querySelector('${PANE} [data-character-placement="corner"] button[aria-label="Hide character"]')).opacity) === 0`, { timeoutMs: 5000, label: 'Hide not shown at rest' }).catch(() => check(false, 'Hide character is invisible while neither hovered nor focused'));
      await q(`(document.querySelector('${PANE} [data-character-placement="corner"] button[aria-label="Hide character"]').focus(), true)`);
      await cdp.waitFor(`parseFloat(getComputedStyle(document.querySelector('${PANE} [data-character-placement="corner"] button[aria-label="Hide character"]')).opacity) === 1`, { timeoutMs: 5000, label: 'Hide revealed on focus' }).catch(() => check(false, 'Hide character is revealed by keyboard focus'));
      check((await opacity()) === 1, 'Hide character reads opacity 1 while focused');
      await shot('placements-hide-focused.png');
      await q(`(document.activeElement?.blur?.(), true)`);

      // Neither list character may remain once the Personal Agent Session is gone, and no height is reserved for it.
      const deleted = await q(`window.refract.sessions.delete(${JSON.stringify(pa)}, { confirmed: true }).then((r) => ({ ok: r.ok, error: r.ok ? null : r.error }))`);
      check(deleted?.ok === true, `the Personal Agent Session was deleted: ${JSON.stringify(deleted)}`);
      await cdp.waitFor(`window.refract.sessions.list().then((r) => r.ok && !r.value.some((s) => s.id === ${JSON.stringify(pa)}))`, { timeoutMs: 30_000, label: 'Personal Agent Session gone' });
      await sleep(500);
      const leftovers = await q(`document.querySelectorAll('[data-character-placement], [data-character-slot]').length`);
      check(leftovers === 0, `no character or slot remains with no Personal Agent Session: ${leftovers}`);
      await shot('placements-no-session.png');
    });

    if (!ONLY) for (const p of REST_POSES) if (!poses[p]) failures.push(`rest pose ${p} was never seen`);
  } catch (err) {
    failures.push(`unhandled: ${err?.stack ?? err}`);
    console.error(`${LOG}: unhandled error:`, err?.stack ?? err);
    if (cdp) await cdp.screenshot(path.join(EVIDENCE_DIR, 'zz-error.png')).catch(() => {});
  } finally {
    if (cdp) cdp.close();
    if (child) await stopLauncher(child).catch(() => {});
    const realRegistryMtimeAfter = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
    if (realRegistryMtimeBefore !== realRegistryMtimeAfter) failures.push('the real %APPDATA%\\refract-tauri\\registry.json mtime changed during the run');
    try {
      writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), JSON.stringify({ gitHead: gitHead(REPO_ROOT), exeSha256: exeHash ?? null, poses, timings, results, failures, screenshots: shots, realRegistryMtimeBefore, realRegistryMtimeAfter }, null, 2));
    } catch (err) {
      console.warn(`${LOG}: could not write report.json: ${err.message}`);
    }
    if (runDir) safeRmSync(runDir, LOG);
    for (const r of results) console.log(`${LOG}: [${r.verdict}] ${r.name}${r.fail.length ? ` -- ${r.fail.join(' | ')}` : ''}`);
    console.log(`${LOG}: ${failures.length === 0 ? 'ALL PASS' : `${failures.length} FAILURE(S)`}; evidence in ${EVIDENCE_DIR}`);
    if (failures.length > 0) process.exitCode = 1;
  }
}

main();

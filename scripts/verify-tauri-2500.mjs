#!/usr/bin/env node
// Live CDP check for push-to-talk voice input (#2500, T030). A scratch copy of the debug exe, with the sidecar and both
// sherpa DLLs beside it, runs against a scratch REFRACT_DATA_DIR and the fake `omp`; never %APPDATA%\refract-tauri.
// Covers what runs without a person: the Settings > Voice section, the real model download, the composer mic button,
// the Ctrl+Shift+Space chord, Escape, the too-short tap, the microphone error path, sidecar idle exit and a corrupted model file.
// Speech itself needs a real voice at a real microphone and the product has no audio test hook: that step is reported NOT-RUN.
// Usage: CARGO_TARGET_DIR=<shared target dir> node scripts/verify-tauri-2500.mjs   (REFRACT_2500_SKIP_IDLE=1 skips the 150 s idle wait)
import { mkdirSync, mkdtempSync, writeFileSync, copyFileSync, existsSync, statSync, statfsSync, readdirSync, truncateSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, safeRmSync, requireSharedCargoTarget, assertExeUnchanged, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TASK_DIR = process.env.REFRACT_2500_DIR || path.join(tmpdir(), 'scratch', 'live2500');
const EVIDENCE_DIR = path.join(TASK_DIR, 'evidence');
const LOG = 'verify-2500';
const MIN_FREE_BYTES = 3e9;
const MODEL_SUBDIR = ['voice', 'fluid-speech-pro'];
const CHORD_MODS = 2 | 8; // CDP bitmask: Ctrl 2, Shift 8.
const DRAFT = 'keep this draft';
const COMPOSER = `document.querySelector('[data-session-pane="%ID%"] [aria-label="Message"]')`;

const ps = (script) => {
  const out = spawnSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true });
  return out.stdout.trim();
};
/** Sidecar processes whose parent is this run's app: another Refract's sidecar is never counted. */
const sidecarsOf = (appPid) => {
  const raw = ps(`Get-CimInstance Win32_Process -Filter "Name='refract-voice.exe'" | Where-Object { $_.ParentProcessId -eq ${Number(appPid)} } | Select-Object ProcessId,ParentProcessId,WorkingSetSize,CommandLine | ConvertTo-Json -Compress`);
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
};
const freeBytes = (dir) => {
  const s = statfsSync(dir);
  return Number(s.bavail) * Number(s.bsize);
};

async function axDump(cdp, file) {
  await cdp.send('Accessibility.enable');
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const lines = nodes.filter((n) => !n.ignored && n.role?.value && !['none', 'generic', 'InlineTextBox'].includes(n.role.value)).map((n) => `${n.role.value} ${JSON.stringify(n.name?.value ?? '')}${n.value?.value ? ` = ${JSON.stringify(n.value.value)}` : ''}`);
  writeFileSync(path.join(EVIDENCE_DIR, file), lines.join('\n'));
}

async function main() {
  const failures = [];
  const results = [];
  const timings = {};
  let passed = 0;
  let current = null;
  const check = (condition, message) => {
    if (condition) passed += 1;
    else failures.push(`${current?.name ?? '-'}: ${message}`);
    current?.[condition ? 'pass' : 'fail'].push(message);
    if (!condition) console.error(`${LOG}: FAIL: ${message}`);
  };
  const realRegistry = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
  const realRegistryMtimeBefore = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
  let child, cdp, exeHash, runDir, appPid;
  const shots = [];
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const buildOutputDir = requireSharedCargoTarget(REPO_ROOT);
    runDir = mkdtempSync(path.join(TASK_DIR, 'run-'));
    const dirs = Object.fromEntries(['shim', 'data', 'import', 'repo', 'exe', 'launcher', 'serve'].map((n) => [n, path.join(runDir, n)]));
    for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
    const repoDir = makeScratchRepo(path.join(dirs.repo, 'proj2500'), LOG);
    const repoName = path.basename(repoDir);
    // The installed layout: sidecar and both DLLs beside the exe (T017).
    for (const f of ['refract-tauri.exe', 'refract-voice.exe', 'onnxruntime.dll', 'sherpa-onnx-c-api.dll']) copyFileSync(path.join(buildOutputDir, f), path.join(dirs.exe, f));
    const exePath = path.join(dirs.exe, 'refract-tauri.exe');
    exeHash = sha256OfFile(exePath);
    const modelDir = path.join(dirs.data, ...MODEL_SUBDIR);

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
        REFRACT_FAKE_OMP_DEBUG_LOG: path.join(dirs.exe, 'fake-omp-invocations.log')
      }
    });
    child = launched.child;
    appPid = launched.targetPid;
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, appPid)) throw new Error(`${LOG}: CDP target on port ${port} is not owned by pid ${appPid}`);
    assertExeUnchanged(exePath, exeHash, 'after launch', LOG);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });

    const shot = async (name) => { await cdp.screenshot(path.join(EVIDENCE_DIR, name)); shots.push(name); };
    const scenario = async (name, title, fn) => {
      current = { name, title, pass: [], fail: [], verdict: 'PASS' };
      try { await fn(); } catch (err) {
        failures.push(`${name}: threw ${err?.message ?? err}`);
        current.fail.push(`threw ${err?.message ?? err}`);
        console.error(`${LOG}: ${name} threw:`, err?.message ?? err);
        await cdp.screenshot(path.join(EVIDENCE_DIR, `zz-${name}-error.png`)).catch(() => {});
      }
      if (current.verdict !== 'NOT-RUN') current.verdict = current.fail.length === 0 && current.pass.length > 0 ? 'PASS' : 'FAIL';
      results.push(current);
      console.log(`${LOG}: [${current.verdict}] ${name}: ${title}`);
      current = null;
    };
    const notRun = (reason) => { current.verdict = 'NOT-RUN'; current.notRun = reason; };
    const voiceStatus = () => cdp.evaluate(`window.refract.voice.getStatus().then((r) => r.ok ? r.value : { error: r.error })`);
    const q = (expr) => cdp.evaluate(expr);
    const soft = (expr, opts) => cdp.waitFor(expr, opts).catch(() => null);
    const key = (type, k, code, vk, modifiers = 0) => cdp.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers, text: type === 'keyDown' && k === ' ' ? ' ' : undefined });
    let lastRecordingAt = Date.now();
    const chordDown = async () => { await key('rawKeyDown', 'Control', 'ControlLeft', 17, 2); await key('rawKeyDown', 'Shift', 'ShiftLeft', 16, CHORD_MODS); await key('rawKeyDown', ' ', 'Space', 32, CHORD_MODS); };
    const chordUp = async () => { await key('keyUp', ' ', 'Space', 32, CHORD_MODS); await key('keyUp', 'Shift', 'ShiftLeft', 16, 2); await key('keyUp', 'Control', 'ControlLeft', 17, 0); lastRecordingAt = Date.now(); };
    const mouse = async (type, x, y) => { await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }); if (type === 'mouseReleased') lastRecordingAt = Date.now(); };
    const micRect = (id) => cdp.waitFor(`(() => { const el = document.querySelector('[data-session-pane="${id}"] button[aria-label^="Dictate"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`, { timeoutMs: 15_000, label: 'mic button' });
    const phase = (id) => q(`document.querySelector('[data-session-pane="${id}"] [data-voice-status]')?.getAttribute('data-voice-status') ?? null`);
    const alertText = (id) => q(`document.querySelector('[data-session-pane="${id}"] [role="alert"]')?.textContent ?? null`);
    const announced = (id) => q(`Array.from(document.querySelectorAll('[data-session-pane="${id}"] [role="status"]')).map((e) => e.textContent).join(' | ')`);
    const draftOf = (id) => q(`${COMPOSER.replace('%ID%', id)}?.value ?? null`);
    /** Waits for the recording to settle back to idle with no sidecar phase showing. */
    const settle = (id, label) => cdp.waitFor(`!document.querySelector('[data-session-pane="${id}"] [data-voice-status]')`, { timeoutMs: 30_000, label });
    const openSettingsVoice = async () => {
      await cdp.click(`document.querySelector('[aria-label="Settings"]')`);
      await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 15_000, label: 'Settings open' });
      await cdp.click(`Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === 'Voice')`);
      await cdp.waitFor(`!!document.getElementById('voice-input')`, { timeoutMs: 15_000, label: 'Voice section mounted' });
    };
    const backToChat = () => cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
    const modelText = () => q(`document.querySelector('#voice-model [role="status"]')?.textContent?.trim() ?? Array.from(document.querySelectorAll('[role="status"]')).map((e) => e.textContent.trim()).find((t) => /Not downloaded|Downloading|Ready|Damaged|Checking|Not available/.test(t)) ?? null`);

    // --- Project, trust and one Session (composer for every later step). ---
    await addRepository(cdp, repoDir);
    const repoId = await q(`window.refract.repositories.list().then((r) => r.value.find((x) => x.path === ${JSON.stringify(repoDir)} || x.name === ${JSON.stringify(repoName)})?.id)`);
    if (!repoId) throw new Error(`${LOG}: added repository ${repoName} not found`);
    const trusted = await q(`window.refract.repositories.setTrusted(${JSON.stringify(repoId)}, true)`);
    if (!trusted?.ok) throw new Error(`${LOG}: setTrusted failed: ${JSON.stringify(trusted)}`);
    await cdp.send('Page.reload', {});
    await sleep(1500);
    await cdp.waitFor(`document.body.innerText.includes(${JSON.stringify(repoName)}) && !document.body.innerText.includes('Not trusted')`, { timeoutMs: 30_000, label: 'Project trusted' });
    const before = (await q(`window.refract.sessions.list().then((r) => r.value.map((s) => s.id))`)) ?? [];
    await createSessionViaQuickCreate(cdp, repoName);
    const sid = (await latestSessionIdAndName(cdp, repoName, before)).id;
    await waitForSessionStatus(cdp, sid, 'idle');

    await scenario('s0-off', 'with voice off: no mic button, no sidecar process, no model on disk (SC-004)', async () => {
      check((await q(`!!document.querySelector('button[aria-label^="Dictate"]')`)) === false, 'no Dictate button while voice input is off');
      check((await sidecarsOf(appPid)).length === 0, 'no refract-voice process while voice is off');
      check(!existsSync(modelDir), 'no model folder in the data dir');
      await shot('00-voice-off-composer.png');
    });

    await scenario('s1-settings', 'Settings > Voice renders and offers the model download before voice can be enabled (FR-010)', async () => {
      await openSettingsVoice();
      const state = await q(`(() => { const sw = document.getElementById('voice-input'); return { exists: !!sw, disabled: !!(sw?.disabled || sw?.getAttribute('aria-disabled') === 'true'), checked: sw?.getAttribute('aria-checked'), text: document.body.innerText }; })()`);
      check(state.exists, 'Voice input switch is rendered');
      check(state.disabled, 'Voice input is disabled until the model is ready');
      check(state.text.includes('Download the speech model below to turn this on.'), 'the note points at the model download');
      check(state.text.includes('Push-to-talk key') && state.text.includes('Send on release') && state.text.includes('Fluid Speech Pro'), 'push-to-talk key, send-on-release and the model row render');
      check((await modelText()) === 'Not downloaded', `model state reads "Not downloaded" (got ${JSON.stringify(await modelText())})`);
      check(await q(`Array.from(document.querySelectorAll('button')).some((b) => b.textContent.trim() === 'Download')`), 'a Download button is offered');
      check((await voiceStatus()).model === 'missing', 'voice.getStatus reports model missing');
      await shot('01-settings-voice-missing.png');
      await axDump(cdp, '01-settings-voice-missing.ax.txt');
    });

    await scenario('s2-download', 'the real model download runs into the scratch data dir and the status turns ready (FR-010)', async () => {
      const free = freeBytes(dirs.data);
      timings.freeBytesBeforeDownload = free;
      if (free < MIN_FREE_BYTES) return notRun(`only ${(free / 1e9).toFixed(2)} GB free, under the 3 GB floor`);
      const t0 = Date.now();
      await cdp.click(`Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Download')`);
      const during = await soft(`window.refract.voice.getStatus().then((r) => r.ok && r.value.model === 'downloading')`, { timeoutMs: 10_000, intervalMs: 100 });
      check(during === true, 'getStatus reports downloading while it runs');
      const progressShown = await soft(`(document.querySelector('[role="progressbar"]') != null) || /Downloading/.test(document.body.innerText)`, { timeoutMs: 10_000 });
      await shot('02-download-progress.png');
      check(!!progressShown, 'the panel shows download progress while it runs (needs voice:downloadProgress to reach the renderer)');
      await cdp.waitFor(`window.refract.voice.getStatus().then((r) => r.ok && (r.value.model === 'ready' || r.value.model === 'corrupt' || r.value.model === 'missing'))`, { timeoutMs: 1_800_000, intervalMs: 2000, label: 'download finished' });
      timings.downloadMs = Date.now() - t0;
      const status = await voiceStatus();
      check(status.model === 'ready', `getStatus reports ready (got ${status.model})`);
      check((await modelText()) === 'Ready', `the panel reads Ready (got ${JSON.stringify(await modelText())})`);
      check(existsSync(path.join(modelDir, 'NOTICE')), 'NOTICE is written beside the weights');
      check(readdirSync(modelDir, { recursive: true }).length >= 8, 'at least the eight model files are on disk');
      const stuck = readdirSync(modelDir, { recursive: true }).filter((f) => String(f).endsWith('.part'));
      check(stuck.length === 0, `no .part file is left behind (${stuck.join(',')})`);
      await shot('02-download-ready.png');
      await axDump(cdp, '02-settings-voice-ready.ax.txt');
    });

    const ready = (await voiceStatus()).model === 'ready';
    await scenario('s3-enable', 'enabling voice shows the mic button in the composer (FR-001)', async () => {
      if (!ready) return notRun('the model is not ready (s2)');
      const sw = `document.getElementById('voice-input')`;
      check(!(await q(`!!(${sw}.disabled)`)), 'Voice input is enabled once the model is ready');
      await cdp.click(sw);
      await cdp.waitFor(`${sw}.getAttribute('aria-checked') === 'true'`, { timeoutMs: 10_000, label: 'voice input switched on' });
      await backToChat();
      await cdp.waitFor(`!!document.querySelector('[data-session-pane="${sid}"] button[aria-label^="Dictate"]')`, { timeoutMs: 15_000, label: 'mic button mounted' });
      const tip = await q(`document.querySelector('[data-session-pane="${sid}"] button[aria-label^="Dictate"]').getAttribute('aria-label')`);
      check(/Dictate/.test(tip), `the mic button is labelled (${tip})`);
      check((await sidecarsOf(appPid)).length === 0, 'enabling voice alone does not spawn the sidecar (spawn is on first key-down)');
      await shot('03-composer-mic.png');
      await axDump(cdp, '03-composer-mic.ax.txt');
    });

    let micWorks = false;
    await scenario('s4-chord', 'Ctrl+Shift+Space starts and stops a recording; a mic that cannot open surfaces one inline error (FR-002, FR-008)', async () => {
      if (!ready) return notRun('the model is not ready (s2)');
      await cdp.click(COMPOSER.replace('%ID%', sid));
      await cdp.send('Input.insertText', { text: DRAFT });
      const t0 = Date.now();
      await chordDown();
      const outcome = (await soft(`(() => { const p = document.querySelector('[data-session-pane="${sid}"] [data-voice-status]')?.getAttribute('data-voice-status'); if (p) return 'phase:' + p; const a = document.querySelector('[data-session-pane="${sid}"] [role="alert"]'); return a ? 'error' : null; })()`, { timeoutMs: 20_000, intervalMs: 20 })) ?? 'none';
      timings.chordToFeedbackMs = Date.now() - t0;
      micWorks = outcome === 'phase:listening';
      writeFileSync(path.join(EVIDENCE_DIR, 'mic-observation.txt'), `chord down -> ${outcome} in ${timings.chordToFeedbackMs} ms\n`);
      await shot('04-chord-down.png');
      if (micWorks) {
        check((await phase(sid)) === 'listening', 'Listening shows on the originating Session composer');
        check(await q(`document.querySelector('[data-session-pane="${sid}"] button[aria-label^="Dictate"]').getAttribute('aria-pressed') === 'true'`), 'the mic button reads pressed while listening');
        check(/Listening/.test(await announced(sid)), 'the polite live region announces Listening');
        await sleep(1500);
        await chordUp();
        await cdp.waitFor(`!!document.querySelector('[data-session-pane="${sid}"] [data-voice-status="transcribing"]') || !document.querySelector('[data-session-pane="${sid}"] [data-voice-status]')`, { timeoutMs: 10_000, label: 'transcribing or already settled' });
        await shot('04-chord-up.png');
        await settle(sid, 'recording settles after release');
      } else if (outcome === 'none') {
        check(false, 'neither Listening nor an inline error appeared within 20 s of the chord (voice:state never reached the renderer)');
        await chordUp();
      } else {
        const text = await alertText(sid);
        await axDump(cdp, '04-mic-error.ax.txt');
        check(/microphone|Microphone/.test(text ?? ''), `the inline error names the microphone (${JSON.stringify(text)})`);
        check(!/\\|C:|panic|Os \{/.test(text ?? ''), 'the error text carries no path or raw backend text');
        check(await q(`!!document.querySelector('[data-session-pane="${sid}"] [role="alert"] button')`), 'the error offers a Retry action');
        await chordUp();
      }
      check((await draftOf(sid)) === DRAFT, `the draft is untouched (${JSON.stringify(await draftOf(sid))})`);
      const procs = await sidecarsOf(appPid);
      check(procs.length === 1, `the sidecar runs as a child of the app after the first key-down (${procs.length})`);
      timings.sidecarWorkingSetBytes = procs[0]?.WorkingSetSize ?? null;
      writeFileSync(path.join(EVIDENCE_DIR, 'sidecar-process.json'), JSON.stringify(procs, null, 2));
      check((await voiceStatus()).recording == null, 'the backend is idle after the chord is released');
      await shot('04-after-chord.png');
    });

    await scenario('s5-button', 'the mic button holds to dictate and a too-short tap is discarded (FR-006)', async () => {
      if (!ready) return notRun('the model is not ready (s2)');
      await q(`window.dispatchEvent(new Event('blur'))`);
      const r = await micRect(sid);
      await mouse('mouseMoved', r.x, r.y);
      await mouse('mousePressed', r.x, r.y);
      await sleep(80);
      await mouse('mouseReleased', r.x, r.y);
      await sleep(1500);
      const text = await announced(sid);
      const err = await alertText(sid);
      writeFileSync(path.join(EVIDENCE_DIR, 'tap-observation.txt'), `after a ~80 ms tap: announced=${JSON.stringify(text)} alert=${JSON.stringify(err)}\n`);
      await shot('05-too-short-tap.png');
      if (micWorks) check(/Too short|nothing recorded/i.test(text), `a tap under 300 ms announces "Too short" (${JSON.stringify(text)})`);
      else check(err !== null, 'with no usable microphone the tap ends in the inline error, not a hang');
      check((await phase(sid)) === null, 'no Listening or Transcribing state is left behind');
      check((await draftOf(sid)) === DRAFT, 'the draft is untouched');
      // Hold, then release: the pointer path.
      await mouse('mousePressed', r.x, r.y);
      const held = (await soft(`(() => { const p = document.querySelector('[data-session-pane="${sid}"] [data-voice-status]')?.getAttribute('data-voice-status'); return p ?? (document.querySelector('[data-session-pane="${sid}"] [role="alert"]') ? 'error' : null); })()`, { timeoutMs: 20_000 })) ?? 'none';
      await sleep(1200);
      await mouse('mouseReleased', r.x, r.y);
      await sleep(1000);
      check(held === 'listening' || held === 'error', `holding the button shows Listening or the error (${held})`);
      await shot('05-after-hold.png');
      // A chord is refused while the previous recording is still transcribing, so the next scenario must start from idle.
      await settle(sid, 'the held recording finishes transcribing');
    });

    await scenario('s6-escape', 'Escape while listening cancels without clearing the draft (FR-005)', async () => {
      if (!ready) return notRun('the model is not ready (s2)');
      if (!micWorks) return notRun('no usable microphone here, so no recording can be running when Escape is pressed');
      await cdp.click(COMPOSER.replace('%ID%', sid));
      await chordDown();
      await cdp.waitFor(`document.querySelector('[data-session-pane="${sid}"] [data-voice-status="listening"]') != null`, { timeoutMs: 20_000, label: 'listening' });
      await key('rawKeyDown', 'Escape', 'Escape', 27);
      await key('keyUp', 'Escape', 'Escape', 27);
      await settle(sid, 'Escape ends the recording');
      await chordUp();
      await sleep(800);
      check((await draftOf(sid)) === DRAFT, 'the draft survives Escape');
      check(/cancelled/i.test(await announced(sid)), `Dictation cancelled is announced (${JSON.stringify(await announced(sid))})`);
      await shot('06-escape-cancel.png');
    });

    await scenario('s7-transcript', 'a transcript lands in the originating draft', async () => {
      notRun('speech needs a person speaking into a real microphone; the sidecar test input (REFRACT_VOICE_WAV) exists only in its unit tests and the brief forbids adding a product hook. Covered by deliverTranscript.test.ts and the sidecar engine test.');
    });

    await scenario('s8-idle-exit', 'the sidecar exits 120 s after the last recording (SC-003)', async () => {
      if (process.env.REFRACT_2500_SKIP_IDLE === '1') return notRun('REFRACT_2500_SKIP_IDLE=1');
      const procs = await sidecarsOf(appPid);
      if (procs.length === 0) return notRun('the sidecar was never spawned');
      const t0 = lastRecordingAt;
      const deadline = t0 + 190_000;
      let gone = false;
      while (Date.now() < deadline) {
        if ((await sidecarsOf(appPid)).length === 0) { gone = true; break; }
        await sleep(2000);
      }
      timings.idleExitSecondsAfterLastRecording = Math.round((Date.now() - t0) / 1000);
      check(gone, 'the sidecar process is gone within 190 s of the last recording');
      check(!gone || (timings.idleExitSecondsAfterLastRecording >= 100 && timings.idleExitSecondsAfterLastRecording <= 150), `the sidecar exited about 120 s after the last recording (${timings.idleExitSecondsAfterLastRecording} s)`);
      writeFileSync(path.join(EVIDENCE_DIR, 'idle-exit.txt'), `last recording ended at t0, sidecar gone=${gone}, exit observed ${timings.idleExitSecondsAfterLastRecording} s later (poll step 2 s)\n`);
    });

    await scenario('s9-corrupt', 'a model file of the wrong size reads corrupt and voice cannot stay on (SC-007; the hash-mismatch delete-and-refetch path is Rust-test only)', async () => {
      if (!ready) return notRun('the model is not ready (s2)');
      // The sidecar may still hold the large weights mapped (Windows refuses to truncate a mapped file), so damage the smallest manifest file.
      const files = readdirSync(modelDir, { recursive: true }).map((f) => path.join(modelDir, String(f))).filter((f) => statSync(f).isFile() && !f.endsWith('.part') && path.basename(f) !== 'NOTICE' && statSync(f).size > 4);
      const target = files.sort((a, b) => statSync(a).size - statSync(b).size)[0];
      truncateSync(target, statSync(target).size - 1);
      await openSettingsVoice();
      await cdp.waitFor(`true`, { timeoutMs: 1000 });
      await cdp.send('Page.reload', {});
      await sleep(2500);
      await openSettingsVoice();
      const st = await voiceStatus();
      writeFileSync(path.join(EVIDENCE_DIR, 'corrupt-observation.txt'), `truncated ${path.basename(target)} by 1 byte -> getStatus.model=${st.model}; panel=${JSON.stringify(await modelText())}\n`);
      await shot('09-corrupt.png');
      await axDump(cdp, '09-corrupt.ax.txt');
      check(st.model === 'corrupt', `getStatus reports corrupt (got ${st.model})`);
      check((await modelText()) === 'Damaged: download it again', `the panel says Damaged (got ${JSON.stringify(await modelText())})`);
      check(await q(`document.getElementById('voice-input').getAttribute('aria-checked') !== 'true' || !!(document.getElementById('voice-input').disabled)`), 'voice input cannot stay on over a damaged model');
    });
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
      if (runDir && existsSync(path.join(runDir, 'exe', 'app.log'))) copyFileSync(path.join(runDir, 'exe', 'app.log'), path.join(EVIDENCE_DIR, 'app.log'));
      const dirty = spawnSync('git', ['-C', REPO_ROOT, 'status', '--porcelain'], { encoding: 'utf8', windowsHide: true }).stdout.split('\n').filter(Boolean);
      writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), JSON.stringify({ gitHead: gitHead(REPO_ROOT), dirty, exeSha256: exeHash ?? null, realRegistryMtimeBefore, realRegistryMtimeAfter, timings, results, failures, screenshots: shots, passed }, null, 2));
    } catch (err) {
      console.warn(`${LOG}: could not write report.json: ${err.message}`);
    }
    if (runDir) await safeRmSync(runDir, LOG);
    for (const r of results) console.log(`${LOG}: ${r.verdict} ${r.name}${r.notRun ? ` -- ${r.notRun}` : ''}${r.fail.length ? ` -- ${r.fail.join(' | ')}` : ''}`);
    console.log(`${LOG}: ${failures.length === 0 ? 'ALL SCORED PASS' : `${failures.length} FAILURE(S)`} (${passed} checks passed); evidence in ${EVIDENCE_DIR}`);
    if (failures.length > 0) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`${LOG}: unhandled error:`, err?.stack ?? err);
  process.exitCode = 1;
});

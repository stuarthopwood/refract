#!/usr/bin/env node
// Live CDP check for spoken replies of the Personal Agent (#2502, T130). A scratch copy of the debug exe, with the sidecar and both
// sherpa DLLs beside it, runs against a scratch REFRACT_DATA_DIR and the fake `omp`; never %APPDATA%\refract-tauri.
// The fake streams a 2- and a 6-sentence reply (`STREAM_REPLY:<key>`, fixtures/omp-frames/stream-replies.json). The TTS model is
// downloaded through the app; the reference clip (kyutai alba-mackenna casual.wav, CC BY 4.0) is fetched by pinned SHA-256 and seeded.
// First audio is send-to-speaking, stop latency stop-to-idle; push-to-talk uses placeholder STT files; no output-device check (hardware).
// Usage: CARGO_TARGET_DIR=<shared target dir> node scripts/verify-tauri-2502.mjs   (REFRACT_2502_SKIP_IDLE=1 skips the 190 s idle wait)
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, copyFileSync, existsSync, statSync, statfsSync, readdirSync, truncateSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
const TASK_DIR = process.env.REFRACT_2502_DIR || path.join(tmpdir(), 'scratch', 'live2502');
const EVIDENCE_DIR = path.join(TASK_DIR, 'evidence');
const LOG = 'verify-2502';
const MIN_FREE_BYTES = 3e9;
const MODEL_SUBDIR = ['voice', 'fluid-speech-pro'];
const TTS_SUBDIR = ['voice', 'pockettts'];
const STT_FILES = JSON.parse(readFileSync(new URL('../src-tauri/src/voice/manifest.json', import.meta.url), 'utf8')).files.map((f) => [f.path, f.bytes]);
const CLIP_URL = 'https://huggingface.co/kyutai/tts-voices/resolve/main/alba-mackenna/casual.wav';
const CLIP_SHA256 = '46264e83cb99115c3d210260e029117566d9c64f20266d10daa78107759ede3e';
const CLIP_NAME = 'casual.wav';
const MAX_TTS_WORKING_SET = Number(process.env.REFRACT_2502_MAX_WS_MB || 1024) * 1048576;
const SC001_FIRST_AUDIO_MS = 1000; // SC-001: warm first audio.
const SC002_STOP_MS = 250; // SC-002: stop to silence.
const CHORD_MODS = 2 | 8; // CDP bitmask: Ctrl 2, Shift 8.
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
    const repoDir = makeScratchRepo(path.join(dirs.repo, 'proj2502'), LOG);
    const repoName = path.basename(repoDir);
    // The installed layout: sidecar and both DLLs beside the exe (T017).
    for (const f of ['refract-tauri.exe', 'refract-voice.exe', 'onnxruntime.dll', 'sherpa-onnx-c-api.dll']) copyFileSync(path.join(buildOutputDir, f), path.join(dirs.exe, f));
    const exePath = path.join(dirs.exe, 'refract-tauri.exe');
    exeHash = sha256OfFile(exePath);
    const modelDir = path.join(dirs.data, ...MODEL_SUBDIR);

    const ttsDir = path.join(dirs.data, ...TTS_SUBDIR);
    const sttDir = modelDir;
    // The reply-voice clip is seeded on disk with its settings key, so the native file dialog is never driven.
    const clipPath = path.join(dirs.data, 'voice', 'reference', 'voice.wav');
    const clipBytes = Buffer.from(await (await fetch(CLIP_URL)).arrayBuffer());
    const clipSha = createHash('sha256').update(clipBytes).digest('hex');
    if (clipSha !== CLIP_SHA256) throw new Error(`${LOG}: clip SHA-256 ${clipSha} is not the pinned ${CLIP_SHA256}`);
    mkdirSync(path.dirname(clipPath), { recursive: true });
    writeFileSync(clipPath, clipBytes);
    writeFileSync(path.join(dirs.data, 'settings.json'), JSON.stringify({ voiceReplyClip: CLIP_NAME, voiceRepliesEnabled: false }));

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

    // --- Speech probes: every voice:speakState and voice:speakError, stamped with page time. ---
    // SC-001 starts its clock when the first sentence is sent, so each bridge `speak` call is stamped too.
    const installProbe = () => q(`(() => { if (window.__speak) return true; window.__speak = []; window.__speakErr = []; window.__speakSent = []; const v = window.refract.voice; const orig = v.speak; v.speak = (...a) => { window.__speakSent.push({ sessionId: a[0], replyId: a[1], index: a[2], at: Date.now() }); return orig.apply(v, a); }; v.onSpeakState((p) => window.__speak.push({ ...p, at: Date.now() })); v.onSpeakError((p) => window.__speakErr.push({ ...p, at: Date.now() })); return true; })()`);
    const reloadAndProbe = async () => { await cdp.send('Page.reload', {}); await sleep(2500); await installProbe(); };
    const speakEvents = (since) => q(`(window.__speak ?? []).filter((e) => e.at >= ${since})`);
    const speakErrors = (since) => q(`(window.__speakErr ?? []).filter((e) => e.at >= ${since})`);
    const waitSpeak = (sessionId, state, since, timeoutMs) => soft(`(window.__speak ?? []).find((e) => e.sessionId === ${JSON.stringify(sessionId)} && e.state === '${state}' && e.at >= ${since}) ?? null`, { timeoutMs, intervalMs: 50 });
    const stopButton = (id) => `document.querySelector('[data-session-pane="${id}"] button[aria-label="Stop speaking"]')`;
    /** Sends `text` and returns the page time just before the send; the fake streams its first chunk at once. */
    const send = async (id, text) => {
      const r = await q(`(async () => { const t = Date.now(); const r = await window.refract.chat.send(${JSON.stringify(id)}, ${JSON.stringify(text)}); return { t, ok: r.ok, error: r.ok ? null : r.error }; })()`);
      if (!r?.ok) throw new Error(`chat.send failed: ${JSON.stringify(r)}`);
      return r.t;
    };
    const sampleSidecar = () => { const s = sidecarsOf(appPid); return s.length ? Math.max(...s.map((p) => Number(p.WorkingSetSize))) : 0; };
    let maxSidecarWs = 0;
    /** Samples the sidecar working set every second until `until()` holds or `ms` passes. */
    const sampleWhile = async (until, ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        maxSidecarWs = Math.max(maxSidecarWs, sampleSidecar());
        if (await until()) return true;
        await sleep(1000);
      }
      return false;
    };
    const turnDone = (id) => waitForSessionStatus(cdp, id, 'idle', { timeoutMs: 60_000 });
    let lastSpeechAt = Date.now();

    // --- The TTS model (real download through the app) and spoken replies on. ---
    // `voice.download` resolves when the download ends, which outlasts one CDP evaluate: start it and poll the result.
    await q(`(window.__dl = null, window.refract.voice.download('tts').then((r) => { window.__dl = { ok: r.ok, error: r.ok ? null : r.error }; }), true)`);
    await cdp.waitFor(`window.__dl !== null`, { timeoutMs: 15 * 60_000, intervalMs: 2000, label: 'TTS download finished' });
    const dl = await q(`window.__dl`);
    if (!dl?.ok) throw new Error(`${LOG}: voice.download('tts') failed: ${JSON.stringify(dl)}`);
    const t0dl = Date.now();
    await cdp.waitFor(`window.refract.voice.getStatus().then((r) => r.ok && r.value.tts.model === 'ready')`, { timeoutMs: 15 * 60_000, intervalMs: 2000, label: 'TTS model ready' });
    timings.ttsDownloadMs = Date.now() - t0dl;
    const on = await q(`window.refract.voice.setRepliesEnabled(true).then((r) => ({ ok: r.ok, error: r.ok ? null : r.error }))`);
    if (!on?.ok) throw new Error(`${LOG}: setRepliesEnabled(true) failed: ${JSON.stringify(on)}`);
    await reloadAndProbe();
    const tts0 = (await voiceStatus()).tts;
    writeFileSync(path.join(EVIDENCE_DIR, 'tts-status-ready.json'), JSON.stringify(tts0, null, 2));
    if (tts0?.clip?.name !== CLIP_NAME) throw new Error(`${LOG}: the seeded clip did not load: ${JSON.stringify(tts0?.clip)}`);

    // --- The Personal Agent (verify-tauri-1861-cross `personalAgent`). ---
    const opened = await q(`window.refract.sessions.openPersonalAgent()`);
    if (!opened?.ok) throw new Error(`${LOG}: openPersonalAgent failed: ${JSON.stringify(opened)}`);
    const pa = opened.value.id;
    const started = await q(`window.refract.sessions.open(${JSON.stringify(pa)}, true)`);
    if (!started?.ok) throw new Error(`${LOG}: sessions.open(Personal Agent) failed: ${JSON.stringify(started)}`);
    await cdp.waitFor(`window.refract.sessions.list().then((r) => r.ok && ['idle', 'working', 'needs-you'].includes(r.value.find((s) => s.id === ${JSON.stringify(pa)})?.status))`, { timeoutMs: 60_000, label: 'Personal Agent running' });
    await send(pa, 'First message of the Personal Agent');
    await turnDone(pa);
    // A reload lands on Home; the scenarios that reload put the Personal Agent pane back, as the first open does.
    const showPane = async () => {
      if (!(await q(`!!document.querySelector('[data-session-pane="${pa}"]')`))) {
        await cdp.click(`Array.from(document.querySelectorAll('button, a, [role="treeitem"], [role="option"]')).find((el) => /^(Personal Agent|My Agent)/.test(el.textContent.trim()))`);
      }
      await cdp.waitFor(`!!document.querySelector('[data-session-pane="${pa}"]')`, { timeoutMs: 15_000, label: 'Personal Agent pane shown' });
    };
    await showPane();

    const cpuLoad = () => Number(ps(`(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average`)) || null;
    /** A first-audio run: reply-stream start to the first `speaking`. A cold run (first after a model load) is recorded, not scored. */
    const firstAudio = async (keyName, sentences, shotName, cold = false) => {
      const label = `${keyName}${cold ? '_cold' : '_warm'}`;
      const since = await send(pa, `STREAM_REPLY:${keyName} please`);
      const first = await waitSpeak(pa, 'speaking', since, 60_000);
      check(first != null, `a speaking state arrives for the ${sentences}-sentence reply (${cold ? 'cold' : 'warm'})`);
      if (!first) return;
      const sent = await q(`(window.__speakSent ?? []).find((e) => e.replyId === ${JSON.stringify(first.replyId)} && e.index === 0) ?? null`);
      timings[`replyStartToAudioMs_${label}`] = first.at - since;
      check(sent != null && sent.at <= first.at, `the first sentence's speak call was stamped (${JSON.stringify(sent)})`);
      if (!sent) return;
      const ms = first.at - sent.at;
      timings[`firstAudioMs_${label}`] = ms;
      // The button and announcement are read before the slow CPU sample, which can outlast a short reply.
      check(await soft(`!!${stopButton(pa)}`, { timeoutMs: 2000, intervalMs: 50 }), 'a Stop speaking button shows in the Personal Agent pane');
      check(/Speaking/.test(await announced(pa) ?? ''), 'the polite status announces Speaking');
      timings[`cpuLoadPct_${label}`] = cpuLoad();
      if (!cold) check(ms <= SC001_FIRST_AUDIO_MS, `warm first audio within ${SC001_FIRST_AUDIO_MS} ms (SC-001; got ${ms} ms, CPU ${timings[`cpuLoadPct_${label}`]}%)`);
      await shot(shotName);
      await turnDone(pa);
      const idle = await sampleWhile(async () => (await speakEvents(since)).some((e) => e.state === 'idle' && e.replyId === first.replyId), 120_000);
      check(idle, 'the reply finishes speaking and returns to idle');
      const errs = await speakErrors(since);
      check(errs.length === 0, `no speech error (got ${JSON.stringify(errs)})`);
      const done = (await speakEvents(since)).find((e) => e.state === 'idle' && e.replyId === first.replyId);
      if (done) timings[`speechMs_${keyName}`] = done.at - first.at;
      lastSpeechAt = Date.now();
    };

    await scenario('s1-first-audio-2', 'a 2-sentence Personal Agent reply starts speaking before it is complete (SC-001; cold run recorded, warm run scored)', async () => {
      await firstAudio('two', 2, '01-speaking-two-cold.png', true);
      await firstAudio('two', 2, '01-speaking-two.png');
    });

    await scenario('s2-first-audio-6', 'a 6-sentence Personal Agent reply starts speaking at its first sentence (SC-001, SC-002)', async () => {
      await firstAudio('six', 6, '02-speaking-six.png');
      // The renderer sees only per-reply states; per-sentence gaps need a backend or sidecar log line per sentence.
      const log = existsSync(path.join(dirs.exe, 'app.log')) ? readFileSync(path.join(dirs.exe, 'app.log'), 'utf8') : '';
      const lines = log.split(/\r?\n/).filter((l) => /speakStarted|speakDone|speak_started|speak_done/.test(l));
      writeFileSync(path.join(EVIDENCE_DIR, 'speak-log-lines.txt'), `${lines.join('\n')}\n`);
      timings.sentenceGap = lines.length >= 2 ? `${lines.length} per-sentence log lines; see speak-log-lines.txt` : 'NOT-RUN: app.log has no per-sentence speak lines';
    });

    /** Starts the 6-sentence reply and resolves once it is speaking. */
    const speakingSix = async () => {
      const since = await send(pa, 'STREAM_REPLY:six please');
      const first = await waitSpeak(pa, 'speaking', since, 60_000);
      if (!first) throw new Error('the 6-sentence reply never started speaking');
      await cdp.waitFor(`!!${stopButton(pa)}`, { timeoutMs: 5000, label: 'Stop speaking shown' });
      return { since, replyId: first.replyId };
    };
    /** After a stop: idle within `ms`, and the rest of that reply stays silent while it keeps streaming. */
    const stopped = async ({ since, replyId }, clickedAt, label) => {
      const idle = await waitSpeak(pa, 'idle', clickedAt, 5000);
      check(idle != null && idle.replyId === replyId, `${label}: the reply goes idle`);
      if (idle) {
        timings[`stopLatencyMs_${label}`] = idle.at - clickedAt;
        check(idle.at - clickedAt <= SC002_STOP_MS, `${label}: idle within ${SC002_STOP_MS} ms of the stop (SC-002; got ${idle.at - clickedAt} ms)`);
      }
      await turnDone(pa);
      await sleep(1500);
      const later = (await speakEvents(clickedAt)).filter((e) => e.state === 'speaking' && e.replyId === replyId);
      check(later.length === 0, `${label}: the rest of the stopped reply stays silent`);
      check(!(await q(`!!${stopButton(pa)}`)), `${label}: the Stop speaking button is gone`);
      lastSpeechAt = Date.now();
      return since;
    };

    await scenario('s3-stop-button', 'the Stop speaking button silences the reply and the next reply speaks (FR-006)', async () => {
      const run = await speakingSix();
      const at = await q(`(() => { const t = Date.now(); ${stopButton(pa)}.click(); return t; })()`);
      await stopped(run, at, 'button');
      await shot('03-stopped-button.png');
      const since = await send(pa, 'STREAM_REPLY:two please');
      check((await waitSpeak(pa, 'speaking', since, 30_000)) != null, 'the next reply speaks normally');
      await turnDone(pa);
      await waitSpeak(pa, 'idle', since, 60_000);
      lastSpeechAt = Date.now();
    });

    await scenario('s4-stop-palette', 'the Stop speaking palette action silences the reply (FR-006)', async () => {
      const run = await speakingSix();
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 2 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 2 });
      await cdp.waitFor(`!!document.querySelector('[role="dialog"] input')`, { timeoutMs: 5000, label: 'palette open' });
      await cdp.send('Input.insertText', { text: 'Stop speaking' });
      const option = `Array.from(document.querySelectorAll('[role="option"]')).find((o) => o.textContent.includes('Stop speaking'))`;
      await cdp.waitFor(`!!${option}`, { timeoutMs: 5000, label: 'Stop speaking action listed' });
      await shot('04-palette.png');
      const at = await q(`(() => { const t = Date.now(); ${option}.click(); return t; })()`);
      await stopped(run, at, 'palette');
    });

    await scenario('s5-project-silent', 'a Project Session reply is never spoken (FR-003)', async () => {
      const since = await send(sid, 'STREAM_REPLY:two please');
      await turnDone(sid);
      await sleep(3000);
      const events = (await speakEvents(since)).filter((e) => e.sessionId === sid);
      check(events.length === 0, `no speak state for the Project Session (got ${JSON.stringify(events)})`);
      check(!(await q(`!!${stopButton(sid)}`)), 'no Stop speaking button in the Project Session pane');
      check((await speakErrors(since)).length === 0, 'no speech error from the Project Session');
    });

    await scenario('s6-ptt-stops', 'pressing push-to-talk while speaking stops speech (FR-021; placeholder STT files, no real dictation)', async () => {
      // Deviation: sparse placeholder STT files pass the size-only ready check, so the chord is real but no dictation runs.
      for (const [rel, bytes] of STT_FILES) {
        const f = path.join(sttDir, rel);
        mkdirSync(path.dirname(f), { recursive: true });
        writeFileSync(f, '');
        ps(`fsutil sparse setflag "${f}"`);
        truncateSync(f, bytes);
      }
      const inOn = await q(`window.refract.voice.setInputEnabled(true).then((r) => ({ ok: r.ok, error: r.ok ? null : r.error }))`);
      check(inOn?.ok === true, `voice input turns on with the placeholder STT files (${JSON.stringify(inOn)})`);
      if (!inOn?.ok) return;
      await reloadAndProbe();
      await showPane();
      const run = await speakingSix();
      await q(`${COMPOSER.replace('%ID%', pa)}?.focus()`);
      const at = await q(`Date.now()`);
      await chordDown();
      const idle = await waitSpeak(pa, 'idle', at, 3000);
      check(idle != null && idle.replyId === run.replyId, 'the push-to-talk chord stops the reply');
      if (idle) timings.pttStopLatencyMs = idle.at - at;
      await shot('06-ptt-while-speaking.png');
      await key('keyDown', 'Escape', 'Escape', 27);
      await key('keyUp', 'Escape', 'Escape', 27);
      await chordUp();
      await turnDone(pa);
      await sleep(1500);
      check((await speakEvents(at)).filter((e) => e.state === 'speaking' && e.replyId === run.replyId).length === 0, 'the stopped reply stays silent after the chord');
      writeFileSync(path.join(EVIDENCE_DIR, 'ptt-errors.json'), JSON.stringify({ speak: await speakErrors(run.since), alert: await alertText(pa) }, null, 2));
      await q(`window.refract.voice.setInputEnabled(false)`);
      await reloadAndProbe();
      await showPane();
      lastSpeechAt = Date.now();
    });

    await scenario('s10-working-set', 'the sidecar working set while speaking stays bounded (SC-008)', async () => {
      timings.sidecarMaxWorkingSetMB = Math.round(maxSidecarWs / 1048576);
      check(maxSidecarWs > 0, 'the sidecar working set was sampled while speaking');
      check(maxSidecarWs <= MAX_TTS_WORKING_SET, `sidecar working set at most ${MAX_TTS_WORKING_SET / 1048576} MB (got ${timings.sidecarMaxWorkingSetMB} MB)`);
      writeFileSync(path.join(EVIDENCE_DIR, 'working-set.txt'), `max refract-voice working set while speaking: ${maxSidecarWs} bytes (${timings.sidecarMaxWorkingSetMB} MB)\n`);
    });

    await scenario('s9-idle-exit', 'the sidecar exits about 120 s after the last speech (FR-013)', async () => {
      if (process.env.REFRACT_2502_SKIP_IDLE === '1') return notRun('REFRACT_2502_SKIP_IDLE=1');
      // The s6 chord makes the sidecar load the placeholder recogniser, which ends it, so speak again to start the idle clock.
      const since = await send(pa, 'STREAM_REPLY:two please');
      check((await waitSpeak(pa, 'speaking', since, 60_000)) != null, 'a reply speaks before the idle wait');
      await turnDone(pa);
      await soft(`(window.__speak ?? []).some((e) => e.state === 'idle' && e.at >= ${since})`, { timeoutMs: 60_000, intervalMs: 200 });
      lastSpeechAt = Date.now();
      check(sidecarsOf(appPid).length > 0, 'the sidecar is running after speech');
      let gone = false;
      while (Date.now() - lastSpeechAt < 190_000) {
        if (sidecarsOf(appPid).length === 0) { gone = true; break; }
        await sleep(5000);
      }
      timings.idleExitSecondsAfterLastSpeech = Math.round((Date.now() - lastSpeechAt) / 1000);
      check(gone, 'the sidecar process is gone within 190 s of the last speech');
      check(!gone || (timings.idleExitSecondsAfterLastSpeech >= 100 && timings.idleExitSecondsAfterLastSpeech <= 150), `exit about 120 s after the last speech (${timings.idleExitSecondsAfterLastSpeech} s, poll step 5 s)`);
      writeFileSync(path.join(EVIDENCE_DIR, 'idle-exit.txt'), `sidecar gone=${gone}, ${timings.idleExitSecondsAfterLastSpeech} s after the last speech\n`);
    });

    await scenario('s8-corrupt', 'a corrupt download fails verification, is deleted and reports tts_model_corrupt (US3 #4, SC-007)', async () => {
      // The spec verifies at download time only: a damaged archive or extracted file is deleted.
      // A full-size wrong `.part` is hashed without any fetch, so this needs no network.
      const tts = JSON.parse(readFileSync(new URL('../src-tauri/src/voice/manifest_tts.json', import.meta.url), 'utf8'));
      const archiveName = path.basename(new URL(tts.archive.url).pathname);
      const part = path.join(`${ttsDir}-download`, `${archiveName}.part`);
      const target = path.join(ttsDir, 'vocab.json');
      truncateSync(target, statSync(target).size - 1);
      mkdirSync(path.dirname(part), { recursive: true });
      writeFileSync(part, Buffer.alloc(tts.archive.bytes, 0x5a));
      const res = await q(`window.refract.voice.download('tts').then((r) => ({ ok: r.ok, error: r.ok ? null : r.error }))`);
      const st = await voiceStatus();
      writeFileSync(path.join(EVIDENCE_DIR, 'corrupt-observation.txt'), `vocab.json one byte short, full-size wrong archive .part -> download=${JSON.stringify(res)}; tts.model=${st?.tts?.model}; .part exists=${existsSync(part)}\n`);
      await shot('08-corrupt.png');
      await axDump(cdp, '08-corrupt.ax.txt');
      check(res?.ok === false && res?.error?.code === 'tts_model_corrupt', `the download fails with tts_model_corrupt (got ${JSON.stringify(res)})`);
      check(!existsSync(part), 'the corrupt archive is deleted');
      check(st?.tts?.model !== 'ready', `the model does not read ready (got ${st?.tts?.model})`);
      // Restore the model for s7.
      await q(`(window.refract.voice.download('tts'), true)`);
      await soft(`window.refract.voice.getStatus().then((r) => r.ok && r.value.tts.model === 'ready')`, { timeoutMs: 15 * 60_000, intervalMs: 2000 });
    });

    await scenario('s7-remove-clip', 'removing the clip while speaking stops speech and the next reply uses the default voice (FR-016)', async () => {
      if ((await voiceStatus())?.tts?.model !== 'ready') return notRun('the TTS model is not ready (s8 restore)');
      await reloadAndProbe();
      await showPane();
      const run = await speakingSix();
      const at = await q(`Date.now()`);
      const removed = await q(`window.refract.voice.removeReplyClip().then((r) => ({ ok: r.ok, value: r.ok ? r.value : null, error: r.ok ? null : r.error }))`);
      check(removed?.ok === true, `removeReplyClip succeeds (${JSON.stringify(removed?.error)})`);
      const idle = await waitSpeak(pa, 'idle', at, 3000);
      check(idle != null && idle.replyId === run.replyId, 'removing the clip stops the reply');
      if (idle) timings.removeClipStopLatencyMs = idle.at - at;
      check(removed?.value?.clip == null, 'the TTS status has no clip');
      check(!existsSync(clipPath), 'the clip copy is deleted from the data dir');
      const saved = JSON.parse(readFileSync(path.join(dirs.data, 'settings.json'), 'utf8'));
      check(saved.voiceRepliesEnabled === true && saved.voiceReplyClip == null, `settings.json keeps replies on with no clip (${saved.voiceRepliesEnabled}, ${saved.voiceReplyClip})`);
      await turnDone(pa);
      await shot('07-clip-removed.png');
      const since = await send(pa, 'STREAM_REPLY:two please');
      await turnDone(pa);
      await sleep(2000);
      check((await speakEvents(since)).filter((e) => e.state === 'speaking').length > 0, 'the next reply speaks in the default voice');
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

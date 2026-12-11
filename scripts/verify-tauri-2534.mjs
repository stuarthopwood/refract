#!/usr/bin/env node
// Live CDP check for #2534: a 5,000-message Conversation, nested one level per message in `get_tree`, sent through `rpc_chunk`
// by the fake `omp`, must open in the Conversation tree dialog with no "recursion limit exceeded" error, and the app must
// survive closing it. All data is scratch (REFRACT_DATA_DIR, REFRACT_OMP_SESSIONS_DIR), never %APPDATA%\refract-tauri or ~/.omp.
// Usage: CARGO_TARGET_DIR=<shared target> node scripts/verify-tauri-2534.mjs [REFRACT_2534_REUSE_EXE=<exe> skips the rebuild].

import { mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync, statSync, copyFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, buildAndCopyExeFresh, safeRmSync, requireSharedCargoTarget, assertExeUnchanged, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TASK_DIR = process.env.REFRACT_2534_DIR || path.join(tmpdir(), 'scratch', 'live2534');
const EVIDENCE_DIR = path.join(TASK_DIR, 'evidence');
const LOG = 'verify-2534';
const DEPTH = 5000;
const CHUNK_BYTES = 16 * 1024;
const ERROR_TEXT = /recursion limit|malformed rpc_chunk|stack overflow/i;

const id = (n) => `e${n.toString(16).padStart(7, '0')}`;
const ts = (n) => new Date(Date.UTC(2026, 0, 1, 10, 0, n)).toISOString();
const msg = (role, text) => ({ role, content: [{ type: 'text', text }], timestamp: 0 });
const seedEntries = () => [
  { type: 'model_change', id: id(0), parentId: null, timestamp: ts(0), model: 'example-provider/example-model-1' },
  ...Array.from({ length: DEPTH }, (_, i) => ({
    type: 'message',
    id: id(i + 1),
    parentId: id(i),
    timestamp: ts(i + 1),
    message: msg(i % 2 === 0 ? 'user' : 'assistant', `Turn ${i + 1} of the deep Conversation`)
  }))
];

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function main() {
  const failures = [];
  const checks = [];
  const check = (condition, message) => {
    checks.push({ ok: !!condition, message });
    if (!condition) {
      failures.push(message);
      console.error(`${LOG}: FAIL: ${message}`);
    }
  };
  const realRegistry = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
  const realRegistryMtimeBefore = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
  let child, cdp, exeHash, runDir, targetPid;
  const shots = [];
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const buildOutputDir = requireSharedCargoTarget(REPO_ROOT);
    runDir = mkdtempSync(path.join(TASK_DIR, 'run-'));
    const dirs = Object.fromEntries(['shim', 'data', 'import', 'repo', 'exe', 'launcher', 'serve'].map((n) => [n, path.join(runDir, n)]));
    for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
    const repoDir = makeScratchRepo(path.join(dirs.repo, 'proj2534'), LOG);
    const repoName = path.basename(repoDir);
    const seedPath = path.join(dirs.exe, 'tree-seed.json');
    const recordFile = path.join(dirs.exe, 'host-tools.jsonl');
    writeFileSync(seedPath, JSON.stringify({ entries: seedEntries() }));
    writeFileSync(recordFile, '');

    buildOmpShim(dirs.shim);
    const launcherExe = buildLauncher(dirs.launcher);
    let built;
    if (process.env.REFRACT_2534_REUSE_EXE) {
      const dest = path.join(dirs.exe, 'refract-tauri.exe');
      copyFileSync(process.env.REFRACT_2534_REUSE_EXE, dest);
      built = { dest, hash: sha256OfFile(dest) };
    } else built = buildAndCopyExeFresh(dirs.exe, buildOutputDir, REPO_ROOT, { label: LOG });
    exeHash = built.hash;
    const port = await getFreePort();
    const launched = await launchBuiltExeWithEnv(launcherExe, built.dest, {
      port,
      dataDir: dirs.data,
      importSourceDir: dirs.import,
      pathPrepend: dirs.shim,
      logFile: path.join(dirs.exe, 'app.log'),
      extraEnv: {
        REFRACT_OMP_SESSIONS_DIR: dirs.serve,
        REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
        REFRACT_FAKE_OMP_NODE: process.execPath,
        REFRACT_FAKE_OMP_SCENARIO: 'conversations-1861',
        REFRACT_FAKE_OMP_SERVE_ROOT: dirs.serve,
        REFRACT_FAKE_OMP_TREE_SEED: seedPath,
        REFRACT_FAKE_OMP_TREE_CHUNK_BYTES: String(CHUNK_BYTES),
        REFRACT_FAKE_OMP_DEBUG_LOG: path.join(dirs.exe, 'fake-omp-invocations.log'),
        REFRACT_FAKE_OMP_HOST_TOOL_RECORD: recordFile
      }
    });
    child = launched.child;
    targetPid = launched.targetPid;
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, targetPid)) throw new Error(`${LOG}: CDP target on port ${port} is not owned by pid ${targetPid}`);
    assertExeUnchanged(built.dest, exeHash, 'after launch', LOG);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    const shot = async (name) => {
      await cdp.screenshot(path.join(EVIDENCE_DIR, name));
      shots.push(name);
    };

    await addRepository(cdp, repoDir);
    // An untrusted Project raises a "Trust this Project?" dialog on the first Session start, which blocks the create.
    const repoId = await cdp.evaluate(`window.refract.repositories.list().then((r) => r.value.find((x) => x.path === ${JSON.stringify(repoDir)} || x.name === ${JSON.stringify(repoName)})?.id)`);
    if (!repoId) throw new Error(`${LOG}: added repository ${repoName} not found in repositories.list`);
    const trusted = await cdp.evaluate(`window.refract.repositories.setTrusted(${JSON.stringify(repoId)}, true)`);
    if (!trusted?.ok) throw new Error(`${LOG}: setTrusted failed: ${JSON.stringify(trusted)}`);
    // The IPC call bypasses the renderer's repositories store, so reload to re-read the trust state.
    await cdp.send('Page.reload', {});
    await sleep(1500);
    await cdp.waitFor(`document.body.innerText.includes(${JSON.stringify(repoName)}) && !document.body.innerText.includes('Not trusted')`, { timeoutMs: 30_000, label: 'Project shows as trusted after reload' });
    const before = (await cdp.evaluate(`window.refract.sessions.list().then((r) => r.value.map((s) => s.id))`)) ?? [];
    await createSessionViaQuickCreate(cdp, repoName);
    const found = await latestSessionIdAndName(cdp, repoName, before);
    await waitForSessionStatus(cdp, found.id, 'idle');
    const sent = await cdp.evaluate(`window.refract.chat.send(${JSON.stringify(found.id)}, 'First message of the deep Conversation')`);
    if (!sent.ok) throw new Error(`chat.send failed: ${JSON.stringify(sent)}`);
    await cdp.waitFor(`window.refract.sessions.list().then((r) => r.ok && r.value.some((s) => s.id === ${JSON.stringify(found.id)} && s.sessionDir && s.currentConversation))`, { timeoutMs: 60_000, label: 'Session has a Conversation' });
    await waitForSessionStatus(cdp, found.id, 'idle', { timeoutMs: 60_000 });
    await cdp.click(`document.querySelector('[data-session-open="${found.id}"]')`);
    await cdp.waitFor(`document.querySelector('[data-session-open="${found.id}"]')?.getAttribute('aria-current') === 'true'`, { timeoutMs: 10_000, label: 'Session open' });

    const ipc = await cdp.evaluate(`window.refract.conversations.tree(${JSON.stringify(found.id)})`);
    check(ipc?.ok === true, `conversations.tree answered ok (${JSON.stringify(ipc).slice(0, 200)})`);
    const entries = ipc?.value?.entries ?? [];
    check(entries.length >= DEPTH, `the tree holds all ${DEPTH} seeded messages and the live turn (${entries.length} entries)`);
    check(!ERROR_TEXT.test(JSON.stringify(ipc).slice(0, 4000)), 'the IPC answer carries no recursion-limit error');

    const treeButton = `document.querySelector('[data-session-pane="${found.id}"] [aria-label="Conversation history"]') ?? document.querySelector('[aria-label="Conversation history"]')`;
    await cdp.click(treeButton);
    await cdp.waitFor(`document.querySelectorAll('[role="dialog"] [data-slot="conversation-tree-pane"] [data-slot="conversation-tree-row"]').length > 0`, { timeoutMs: 60_000, label: 'tree pane rows' });
    await sleep(500);
    const rows = await cdp.evaluate(`document.querySelectorAll('[role="dialog"] [data-slot="conversation-tree-row"]').length`);
    const dialogText = await cdp.evaluate(`document.querySelector('[role="dialog"]')?.innerText ?? ''`);
    check(rows > 0, `the open tree renders entries (${rows} rows mounted)`);
    check(!ERROR_TEXT.test(dialogText), 'the open tree shows no "recursion limit exceeded" error');
    await shot('01-deep-tree-open.png');

    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    // Escape does not reach a dialog that opened without focus inside it, so the Close button is the fallback (as in verify-tauri-696).
    await sleep(500);
    if (await cdp.evaluate(`!!document.querySelector('[role="dialog"]')`)) await cdp.click(`document.querySelector('[role="dialog"] [data-slot="dialog-close"], [role="dialog"] button:has(svg.lucide-x)')`);
    await cdp.waitFor(`!document.querySelector('[role="dialog"]')`, { timeoutMs: 15_000, label: 'tree dialog closed' });
    await sleep(1500);
    check(alive(targetPid), `the app process ${targetPid} is still alive after the tree closes`);
    const after = await cdp.evaluate(`window.refract.sessions.list().then((r) => r.ok)`);
    check(after === true, 'the app still answers IPC after the tree closes');
    await shot('02-after-close.png');

    const appLog = readFileSync(path.join(dirs.exe, 'app.log'), 'utf8');
    check(!ERROR_TEXT.test(appLog), 'app.log holds no recursion-limit, malformed-chunk or stack-overflow line');
    const fakeLog = readFileSync(path.join(dirs.exe, 'fake-omp-invocations.log'), 'utf8');
    const chunkWrites = (fakeLog.match(/WRITE \{"type":"rpc_chunk"/g) ?? []).length;
    check(chunkWrites > 1, `the get_tree answer went out as rpc_chunk lines (${chunkWrites} chunks)`);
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
      for (const name of ['app.log', 'fake-omp-invocations.log']) {
        const from = path.join(runDir ?? '', 'exe', name);
        if (runDir && existsSync(from)) copyFileSync(from, path.join(EVIDENCE_DIR, name));
      }
      const dirty = spawnSync('git', ['-C', REPO_ROOT, 'status', '--porcelain'], { encoding: 'utf8', windowsHide: true }).stdout.split('\n').filter(Boolean);
      writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), JSON.stringify({ gitHead: gitHead(REPO_ROOT), dirty, exeSha256: exeHash ?? null, realRegistryMtimeBefore, realRegistryMtimeAfter, checks, failures, screenshots: shots }, null, 2));
    } catch (err) {
      console.warn(`${LOG}: could not write report.json: ${err.message}`);
    }
    if (runDir) await safeRmSync(runDir, LOG);
    console.log(`${LOG}: ${failures.length === 0 ? 'ALL PASS' : `${failures.length} FAILURE(S)`} (${checks.filter((c) => c.ok).length} checks passed); evidence in ${EVIDENCE_DIR}`);
    if (failures.length > 0) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`${LOG}: unhandled error:`, err?.stack ?? err);
  process.exitCode = 1;
});

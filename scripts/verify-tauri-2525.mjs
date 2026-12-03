#!/usr/bin/env node
// Live CDP check for #2525 (per-Project restricted folders) and #2524 (bash.gitGuard row) against a scratch debug exe and a
// fake omp that records argv, each `--config` overlay and every `omp config get/set`.
// Usage: CARGO_TARGET_DIR=<shared target dir> REFRACT_2525_DIR=<task dir> node scripts/verify-tauri-2525.mjs
// Phase 1: the Settings > Projects editor, the launch overlay (Project folder plus a lower-layer entry), the approval card in
// dark and light, and the bash.gitGuard row. Phase 2: a failing `omp config get` makes the launch fail with a visible banner.

import { mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, stopLauncher } from './verify-tauri-cdp.mjs';
import { buildLauncher, makeScratchRepo, requireSharedCargoTarget, gitHead, computeDirty, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate } from './verify-tauri-session-list-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const LOG = 'verify-2525';
const BUILD_OUTPUT_DIR = requireSharedCargoTarget(REPO_ROOT);
const TASK_DIR = process.env.REFRACT_2525_DIR || path.join(tmpdir(), 'refract-2525');
const EVIDENCE_DIR = path.join(TASK_DIR, 'evidence');
const REAL_REGISTRY = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');

const report = { inputs: {}, checks: [] };
const shotNames = [];
function check(ok, label, evidence) {
  report.checks.push({ label, ok: ok === true, evidence });
  console.log(`${LOG}: ${ok ? 'PASS' : 'FAIL'} ${label} ${evidence === undefined ? '' : JSON.stringify(evidence)}`);
  if (ok !== true) process.exitCode = 1;
}
const shoot = async (cdp, name) => {
  await cdp.screenshot(path.join(EVIDENCE_DIR, name));
  shotNames.push(name);
};
const setTheme = (cdp, cls) =>
  cdp.evaluate(`(() => { const r = document.documentElement; window.__initialThemeClass ??= r.className; r.className = ${cls === 'theme-dark'} ? window.__initialThemeClass : window.__initialThemeClass.split(/\\s+/).filter((c) => c && c !== 'dark' && !c.startsWith('theme-')).concat('theme-light').join(' '); return r.className; })()`);
/** Lower-cased, forward-slashed, without a `\\?\` prefix: a path compared as the same folder. */
const norm = (p) => String(p).replace(/\\/g, '/').replace(/^\/\/\?\//, '').toLowerCase();
/** Same folder allowing for the app having normalised the stored path: equal, or one ends with the other's last two segments. */
const sameFolder = (a, b) => norm(a) === norm(b) || norm(a).endsWith(norm(b).split('/').slice(-2).join('/'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const navButton = (label) => `Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === ${JSON.stringify(label)})`;

async function openSettingsSection(cdp, section, marker) {
  if (!(await cdp.evaluate(`!!document.querySelector('[aria-label="Back to chat"]')`))) {
    await cdp.click(`document.querySelector('[aria-label="Settings"]')`);
    await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 15_000, label: 'Settings opened' });
  }
  await cdp.click(navButton(section));
  await cdp.waitFor(`document.body.textContent.includes(${JSON.stringify(marker)})`, { timeoutMs: 30_000, label: `${section} rendered` });
}

async function launch(env, name, extraEnv) {
  const port = await getFreePort();
  const dataDir = path.join(TASK_DIR, name, 'data');
  const importSourceDir = path.join(TASK_DIR, name, 'import');
  if (existsSync(dataDir)) throw new Error(`${dataDir} is left over from an earlier run: use a fresh REFRACT_2525_DIR`);
  for (const d of [dataDir, importSourceDir]) mkdirSync(d, { recursive: true });
  const launched = await launchBuiltExeWithEnv(env.launcherExe, env.exe, {
    port,
    dataDir,
    importSourceDir,
    pathPrepend: path.dirname(env.shimExe),
    logFile: path.join(TASK_DIR, name, `app-${port}.log`),
    extraEnv: { REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'), REFRACT_FAKE_OMP_NODE: process.execPath, ...extraEnv }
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

/** Settings > Projects with the scratch Project chosen in the Restricted folders group. */
async function openRestrictedEditor(cdp, repoName) {
  await openSettingsSection(cdp, 'Projects', 'Restricted folders');
  await cdp.click(`document.querySelector('[aria-label="Project"]')`);
  await cdp.click(`Array.from(document.querySelectorAll('[role="option"]')).find((el) => el.textContent.trim() === ${JSON.stringify(repoName)})`);
  await cdp.waitFor(`!!document.querySelector('input[aria-label^="Add to Restricted folders for"]')`, { timeoutMs: 15_000, label: 'Restricted folders editor shown' });
  // The closing Select leaves `pointer-events: none` on the body for a moment; a click then lands on the page root and does nothing.
  await cdp.waitFor(`!document.querySelector('[role="listbox"]') && getComputedStyle(document.body).pointerEvents !== 'none'`, { timeoutMs: 15_000, label: 'Project select closed, body clickable' });
}

async function addFolder(cdp, folder) {
  const before = await cdp.evaluate(`document.querySelectorAll('button[data-remove]').length`);
  const INPUT = `document.querySelector('input[aria-label^="Add to Restricted folders for"]')`;
  // CDP `Input.insertText` types into the focused element only, so focus the field and prove it before typing.
  await cdp.evaluate(`${INPUT}.focus()`);
  await cdp.waitFor(`document.activeElement === ${INPUT}`, { timeoutMs: 5_000, label: 'Folder path input focused' });
  await cdp.send('Input.insertText', { text: folder });
  await cdp.waitFor(`${INPUT}.value === ${JSON.stringify(folder)}`, { timeoutMs: 5_000, label: `Folder path input holds ${folder}` });
  await cdp.evaluate(`window.__ev = []; for (const t of ['click', 'submit', 'mousedown']) document.addEventListener(t, (e) => window.__ev.push({ t, target: e.target.tagName + ':' + (e.target.textContent || '').trim().slice(0, 20), defaultPrevented: e.defaultPrevented }), true)`);
  await cdp.click(`Array.from(document.querySelectorAll('form button[type="submit"]')).find((el) => el.textContent.trim() === 'Add' && el.getAttribute('aria-disabled') !== 'true')`);
  try {
    await cdp.waitFor(`Array.from(document.querySelectorAll('button[data-remove]')).length === ${before + 1}`, { timeoutMs: 15_000, label: `${folder} listed` });
  } catch (err) {
    // Say why: the visible error, the Add state, and the IPC's own answer to the same call.
    report.addFailure = await cdp.evaluate(`(async () => { const events = window.__ev; const repos = await window.refract.repositories.list(); return { events, visibleErrors: Array.from(document.querySelectorAll('[data-slot="inline-status"]')).map((e) => e.textContent.trim()), addDisabled: document.querySelector('form button[type="submit"]')?.getAttribute('aria-disabled'), input: document.querySelector('input[aria-label^="Add to Restricted folders for"]')?.value, repos }; })()`);
    throw err;
  }
}

const readDebugLog = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
const overlayFolders = (content) => Array.from(content.matchAll(/^\s*-\s*(".*"|'.*'|.+?)\s*$/gm)).map((m) => {
  const raw = m[1];
  try { return JSON.parse(raw); } catch { return raw.replace(/^['"]|['"]$/g, ''); }
});

async function startSession(cdp, repoName) {
  await createSessionViaQuickCreate(cdp, repoName);
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const exeDir = path.join(TASK_DIR, 'exe');
  const repoBase = path.join(TASK_DIR, 'repo');
  const launcherDir = path.join(TASK_DIR, 'launcher');
  for (const d of [exeDir, repoBase, launcherDir]) mkdirSync(d, { recursive: true });
  const repoDir = makeScratchRepo(path.join(repoBase, 'restricted-2525'), 'verify-2525');
  const repoName = path.basename(repoDir);
  const extraDir = path.join(repoDir, 'vault');
  mkdirSync(extraDir, { recursive: true });
  const lowerLayer = path.join(TASK_DIR, 'lower-layer-secrets');
  mkdirSync(lowerLayer, { recursive: true });
  const exe = path.join(exeDir, 'refract-tauri.exe');
  const registryBefore = existsSync(REAL_REGISTRY) ? statSync(REAL_REGISTRY).mtimeMs : null;
  const sessions = [];
  try {
    const launcherExe = buildLauncher(launcherDir);
    copyFileSync(path.join(BUILD_OUTPUT_DIR, 'refract-tauri.exe'), exe);
    report.inputs = { head: gitHead(REPO_ROOT), dirty: computeDirty(REPO_ROOT), exeSha256: sha256OfFile(exe), repoDir, lowerLayer };
    check([exe, repoDir, TASK_DIR].every((p) => norm(p).startsWith(`${norm(TASK_DIR)}/`) || norm(p) === norm(TASK_DIR)), 'Isolation: exe, Project and data are scratch paths under the task dir', { exe, repoDir, taskDir: TASK_DIR });
    const shimExe = buildOmpShim(path.join(TASK_DIR, 'shim'));
    const env = { launcherExe, exe, shimExe };

    // ---------- Phase 1 ----------
    const debugLog = path.join(TASK_DIR, 'p1-omp-debug.log');
    const store = path.join(TASK_DIR, 'p1-config-store.json');
    writeFileSync(store, JSON.stringify({ 'tools.restrictedFolders': [lowerLayer], 'bash.gitGuard': false }));
    writeFileSync(debugLog, '');
    const title = `Allow tool: write\nPath: ${path.join(repoDir, 'note.txt')}\nContent:\nhi\nReason: Restricted folder: ${repoDir}`;
    const p1 = await launch(env, 'p1', {
      REFRACT_FAKE_OMP_SCENARIO: 'restricted-folder-2525',
      REFRACT_FAKE_OMP_RESTRICTED_TITLE: title,
      REFRACT_FAKE_OMP_DEBUG_LOG: debugLog,
      REFRACT_FAKE_OMP_CONFIG_STORE: store,
      REFRACT_FAKE_OMP_CONFIG_LIST: '1'
    });
    sessions.push(p1);
    const cdp = p1.cdp;
    await addProject(cdp, repoDir);

    // Check 1a: the editor.
    await openRestrictedEditor(cdp, repoName);
    await addFolder(cdp, repoDir);
    await addFolder(cdp, extraDir);
    const announcedAdd = await cdp.evaluate(`Array.from(document.querySelectorAll('[data-slot="inline-status"]')).map((e) => e.textContent.trim()).filter(Boolean)`);
    await shoot(cdp, '1-editor-two-folders.png');
    await cdp.click(`Array.from(document.querySelectorAll('button[data-remove]')).find((b) => b.getAttribute('aria-label').toLowerCase().includes('vault'))`);
    await cdp.waitFor(`Array.from(document.querySelectorAll('button[data-remove]')).length === 1`, { timeoutMs: 15_000, label: 'vault removed' });
    await sleep(300);
    const afterRemove = await cdp.evaluate(`(() => { const a = document.activeElement; return { label: a?.getAttribute('aria-label') ?? null, isRemove: a?.hasAttribute('data-remove') === true, statuses: Array.from(document.querySelectorAll('[data-slot="inline-status"]')).map((e) => e.textContent.trim()).filter(Boolean) }; })()`);
    report.editor = { announcedAdd, afterRemove };
    check(afterRemove.isRemove && norm(afterRemove.label ?? '').includes(norm(path.basename(repoDir))), 'T1474: after Remove, focus moves to the remaining row\'s Remove button', afterRemove);
    check(afterRemove.statuses.some((t) => /^Removed .*vault/i.test(t)) && announcedAdd.some((t) => /^Added /.test(t)), 'T1474: the status line announces Added and Removed', { announcedAdd, afterRemove: afterRemove.statuses });
    await shoot(cdp, '2-editor-after-remove.png');

    // Check 1b: the launch overlay.
    await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
    await startSession(cdp, repoName);
    await cdp.waitFor(`(() => { const el = document.querySelector('[aria-label="Message"]'); return !!el && !el.disabled; })()`, { timeoutMs: 60_000, label: 'Session composer enabled' });
    await cdp.click(`document.querySelector('[aria-label="Message"]')`);
    await cdp.send('Input.insertText', { text: 'write a note' });
    await cdp.clickByLabel('Send message');
    await cdp.waitFor(`document.body.innerText.includes('Restricted folder')`, { timeoutMs: 30_000, label: 'Approval card with restricted-folder text' });
    const lines = readDebugLog(debugLog);
    // The readiness probe also runs `--mode rpc-ui`; the Session launch is the one that carries the restricted-folders overlay.
    const launchLine = lines.find((l) => l.includes('rpc-ui') && l.includes('restricted-folders'));
    const argv = launchLine ? JSON.parse(/argv=(\[.*\]) cwd=/.exec(launchLine)[1]) : [];
    const configFlags = argv.map((a, i) => (a === '--config' ? argv[i + 1] : null)).filter(Boolean);
    const overlays = lines.filter((l) => l.includes('CONFIG-OVERLAY')).map((l) => JSON.parse(l.slice(l.indexOf('CONFIG-OVERLAY ') + 'CONFIG-OVERLAY '.length)));
    const restrictedOverlay = overlays.find((o) => /restricted-folders/i.test(path.basename(o.file)) && configFlags.includes(o.file));
    const folders = restrictedOverlay ? overlayFolders(restrictedOverlay.content) : [];
    report.launch = { argv, configFlags, overlays, folders };
    check(configFlags.length >= 2, 'T1474: the launch passes a second --config', configFlags);
    check(!!restrictedOverlay && /tools:/.test(restrictedOverlay.content) && /restrictedFolders:/.test(restrictedOverlay.content), 'T1474: that overlay sets tools.restrictedFolders', restrictedOverlay);
    check(folders.some((f) => sameFolder(f, repoDir)), 'T1474: it contains the Project folder', folders);
    check(folders.some((f) => sameFolder(f, lowerLayer)), 'T1474: it keeps the lower-layer entry', folders);
    check(!folders.some((f) => norm(f).endsWith('/vault')), 'T1474: it omits the removed folder', folders);

    // Check 1c: the card, dark and light.
    const card = await cdp.evaluate(`(() => { const lines = document.body.innerText.split('\\n').map((s) => s.trim()).filter((s) => /restricted folder/i.test(s)); const btn = Array.from(document.querySelectorAll('button')).map((b) => b.textContent.trim()).filter((t) => /^(Approve|Deny)/.test(t)); return { lines, btn }; })()`);
    report.card = card;
    check(card.lines.some((l) => /^Restricted folder/i.test(l)) && card.lines.some((l) => sameFolder(l, repoDir) || norm(l).includes(norm(path.basename(repoDir)))) && card.btn.length >= 2, 'The approval card shows the restricted-folder text and its Approve/Deny buttons', card);
    await setTheme(cdp, 'theme-dark');
    await sleep(400);
    await shoot(cdp, '3-approval-card-dark.png');
    await setTheme(cdp, 'theme-light');
    await sleep(400);
    await shoot(cdp, '4-approval-card-light.png');

    // Check 2 (#2524): the bash.gitGuard row.
    await openSettingsSection(cdp, 'Agent features', 'Guard the main checkout');
    const SWITCH = `document.getElementById('agent-bash.gitGuard')`;
    await cdp.waitFor(`!!${SWITCH}`, { timeoutMs: 20_000, label: 'bash.gitGuard control' });
    await cdp.evaluate(`${SWITCH}.scrollIntoView({ block: 'center' })`);
    const row = await cdp.evaluate(`(() => { const el = ${SWITCH}; let root = el; for (let i = 0; i < 8 && root.parentElement && !(root.innerText.includes('Applies to new Sessions') && root.innerText.includes('Guard the main checkout')); i++) root = root.parentElement; return { text: root.innerText, checked: el.getAttribute('aria-checked') }; })()`);
    report.gitGuardRow = row;
    check(row.text.includes('Guard the main checkout from git commands that change branches or discard work') && row.text.includes('Applies to new Sessions'), '#2524: the row shows its label and "Applies to new Sessions"', row.text);
    await setTheme(cdp, 'theme-light');
    await sleep(300);
    await shoot(cdp, '5-git-guard-light.png');
    await cdp.click(SWITCH);
    await cdp.waitFor(`${SWITCH}.getAttribute('aria-checked') === 'true'`, { timeoutMs: 20_000, label: 'switch on' });
    // The switch flips before omp answers, so wait for the recorded call and the stored value rather than reading them at once.
    let setCall;
    let storeNow = {};
    for (let i = 0; i < 40 && !(setCall && storeNow['bash.gitGuard'] === true); i++) {
      await sleep(250);
      setCall = readDebugLog(debugLog).find((l) => /argv=\["config","set","bash\.gitGuard","--json","--","true"\]/.test(l));
      storeNow = JSON.parse(readFileSync(store, 'utf8'));
    }
    check(!!setCall && storeNow['bash.gitGuard'] === true, '#2524: toggling runs `omp config set bash.gitGuard --json -- true`', { setCall, stored: storeNow['bash.gitGuard'] });
    await setTheme(cdp, 'theme-dark');
    await sleep(300);
    await shoot(cdp, '6-git-guard-dark.png');

    p1.cdp.close();
    await stopLauncher(p1.child).catch(() => {});
    sessions.pop();

    // ---------- Phase 2: fail closed ----------
    const failFile = path.join(TASK_DIR, 'p2-restricted-get-fails.flag');
    writeFileSync(failFile, 'fail');
    const store2 = path.join(TASK_DIR, 'p2-config-store.json');
    writeFileSync(store2, JSON.stringify({}));
    const debugLog2 = path.join(TASK_DIR, 'p2-omp-debug.log');
    writeFileSync(debugLog2, '');
    const p2 = await launch(env, 'p2', {
      REFRACT_FAKE_OMP_SCENARIO: 'restricted-folder-2525',
      REFRACT_FAKE_OMP_RESTRICTED_TITLE: title,
      REFRACT_FAKE_OMP_DEBUG_LOG: debugLog2,
      REFRACT_FAKE_OMP_CONFIG_STORE: store2,
      REFRACT_FAKE_OMP_RESTRICTED_GET_FAIL_FILE: failFile
    });
    sessions.push(p2);
    await addProject(p2.cdp, repoDir);
    await openRestrictedEditor(p2.cdp, repoName);
    await addFolder(p2.cdp, repoDir);
    await p2.cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
    await startSession(p2.cdp, repoName);
    // The "Starting agent" notice carries `data-pane-banner` too; the failure is the banner that says the agent failed.
    await p2.cdp.waitFor(`Array.from(document.querySelectorAll('[data-pane-banner]')).some((b) => /failed to start|restricted folders/i.test(b.innerText))`, { timeoutMs: 60_000, label: 'start-failed banner' });
    const banner = await p2.cdp.evaluate(`Array.from(document.querySelectorAll('[data-pane-banner]')).map((b) => b.innerText).join('\\n---\\n')`);
    const rpcLaunches = readDebugLog(debugLog2).filter((l) => l.includes('rpc-ui') && !l.includes('readiness-probe'));
    report.failClosed = { banner, rpcLaunches };
    check(/failed to start|could not|restricted folders/i.test(banner), 'Fail-closed: a visible start-failed banner appears', banner);
    check(rpcLaunches.length === 0, 'Fail-closed: omp was never launched in rpc-ui mode', rpcLaunches);
    await shoot(p2.cdp, '7-fail-closed-banner.png');
    p2.cdp.close();
    await stopLauncher(p2.child).catch(() => {});
    sessions.pop();
  } catch (err) {
    report.checks.push({ label: 'run crashed', ok: false, error: String(err && err.stack ? err.stack : err) });
    console.error(err);
    for (const s of sessions) try { await s.cdp.screenshot(path.join(EVIDENCE_DIR, 'crash.png')); } catch {}
    process.exitCode = 1;
  } finally {
    const registryAfter = existsSync(REAL_REGISTRY) ? statSync(REAL_REGISTRY).mtimeMs : null;
    report.realRegistryMtime = { before: registryBefore, after: registryAfter, untouched: registryBefore === registryAfter };
    report.screenshots = shotNames.map((name) => ({ name, sha256: sha256OfFile(path.join(EVIDENCE_DIR, name)) }));
    writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), JSON.stringify(report, null, 2));
    for (const s of sessions) {
      s.cdp.close();
      await stopLauncher(s.child).catch(() => {});
    }
  }
  if (report.checks.some((r) => !r.ok)) process.exitCode = 1;
  console.log(`${LOG}: done; evidence in ${EVIDENCE_DIR}; ${readdirSync(EVIDENCE_DIR).length} files`);
}

main();

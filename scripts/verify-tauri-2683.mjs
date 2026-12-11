#!/usr/bin/env node
// Live CDP check for #2683: in the Personal Agent (no repository), a sent user message's avatar is the profile menu
// account's cached photo, not initials. A fake `gh` reports two accounts (octocat active, monalisa not) and the scratch
// profileCache.json seeds each a distinct PNG, so the right account is proved by pixels, not just by "an image shows".
// Runs a private exe copy, scratch data dir and WebView2 profile, never %APPDATA%\refract-tauri.
// Usage: CARGO_TARGET_DIR=<shared target dir> [REFRACT_2683_SCRATCH_DIR=<dir>] node scripts/verify-tauri-2683.mjs
// Env: REFRACT_2683_SCRATCH_DIR (default %TEMP%/scratch/2683-live), REFRACT_2683_SHOTS_DIR (default <scratch>/evidence).

import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, copyFileSync, existsSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, computeDirty, buildLauncher, safeRmSync, requireSharedCargoTarget, sha256OfFile, makeScratchRepo } from './verify-tauri-scratch-helpers.mjs';
import { addRepository } from './verify-tauri-session-list-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SCRATCH = process.env.REFRACT_2683_SCRATCH_DIR || path.join(tmpdir(), 'scratch', '2683-live');
const SHOTS_DIR = process.env.REFRACT_2683_SHOTS_DIR || path.join(SCRATCH, 'evidence');
const REAL_REGISTRY = process.env.APPDATA ? path.join(process.env.APPDATA, 'refract-tauri', 'registry.json') : null;
const DEFAULT_NAME = 'My Agent';
const SENT_TEXT = 'Hello from the Personal Agent avatar check';
const PROFILE_ACCOUNT = 'octocat';
const OTHER_ACCOUNT = 'monalisa';

const registryStamp = () => (REAL_REGISTRY && existsSync(REAL_REGISTRY) ? `${statSync(REAL_REGISTRY).mtimeMs}:${statSync(REAL_REGISTRY).size}` : 'absent');

function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (const byte of buf) {
    c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** A solid-colour 32x32 RGB PNG as a `data:image/png` URL: a distinct, decodable "photo" per account. */
function solidPngDataUrl([r, g, b]) {
  const size = 32;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(2, 9);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

const GH_LOGIC = (logPath) => `
const fs = require('node:fs');
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(a) + '\\n');
if (a[0] === 'auth' && a[1] === 'status') {
  process.stdout.write(JSON.stringify({ hosts: { 'github.com': [
    { host: 'github.com', login: ${JSON.stringify(PROFILE_ACCOUNT)}, active: true, state: 'success' },
    { host: 'github.com', login: ${JSON.stringify(OTHER_ACCOUNT)}, active: false, state: 'success' } ] } }));
  process.exit(0);
}
process.stderr.write('fake gh 2683: unsupported ' + JSON.stringify(a) + '\\n');
process.exit(1);
`;

/** `gh.exe` via the same native launcher as #1331 (CreateProcess only auto-appends `.exe`), logging every call. */
function buildFakeGh(shimDir) {
  const logPath = path.join(shimDir, 'gh-calls.log');
  writeFileSync(logPath, '');
  writeFileSync(path.join(shimDir, 'gh-logic.cjs'), GH_LOGIC(logPath));
  const result = spawnSync('rustc', ['--edition', '2021', '-O', path.join(__dirname, 'verify-1331-shim.rs'), '-o', path.join(shimDir, 'gh.exe')], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`rustc failed for gh.exe: ${result.stderr}`);
  return logPath;
}

async function main() {
  const findings = [];
  const failures = [];
  const dirs = {};
  const inputs = {};
  const outputs = {};
  const check = (name, ok, detail) => {
    findings.push(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
    if (!ok) failures.push(`#2683: ${name}: ${detail}`);
  };
  let child, cdp, gitHeadSha = null, dirty = null;
  const registryBefore = registryStamp();
  const shotNames = [];
  try {
    mkdirSync(SHOTS_DIR, { recursive: true });
    mkdirSync(SCRATCH, { recursive: true });
    const BUILD_OUTPUT_DIR = requireSharedCargoTarget(REPO_ROOT);
    gitHeadSha = gitHead(REPO_ROOT);
    dirty = computeDirty(REPO_ROOT);
    for (const n of ['shim', 'data', 'import', 'launcher']) dirs[n] = mkdtempSync(path.join(SCRATCH, `${n}-`));
    dirs.repo = makeScratchRepo(mkdtempSync(path.join(SCRATCH, 'repo-')), 'verify-2683');
    dirs.exe = path.join(SCRATCH, 'exe');
    mkdirSync(dirs.exe, { recursive: true });

    // The exe is the one the debug build just produced; its mtime must not predate this HEAD's commit time, or it is stale.
    const src = path.join(BUILD_OUTPUT_DIR, 'refract-tauri.exe');
    if (!existsSync(src)) throw new Error(`no built exe at ${src}; run pnpm exec tauri build --debug --no-bundle first`);
    const dest = path.join(dirs.exe, 'refract-tauri.exe');
    copyFileSync(src, dest);
    const exeHash = sha256OfFile(dest);
    const exeMtime = statSync(dest).mtime.toISOString();
    // Docs-only or script-only commits do not rebuild the exe, so staleness is judged against the last commit that touched the product.
    const headTime = spawnSync('git', ['-C', REPO_ROOT, 'log', '-1', '--format=%cI', '--', 'src', 'src-tauri', 'package.json'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
    check('exe was built after the last product commit', Date.parse(exeMtime) >= Date.parse(headTime), `exe mtime ${exeMtime}, last product commit ${headTime}`);

    const photos = { [PROFILE_ACCOUNT]: solidPngDataUrl([230, 90, 20]), [OTHER_ACCOUNT]: solidPngDataUrl([30, 160, 80]) };
    const fetchedAt = new Date().toISOString();
    writeFileSync(
      path.join(dirs.data, 'profileCache.json'),
      JSON.stringify({
        version: 1,
        accounts: {
          [`github.com/${PROFILE_ACCOUNT}`]: { displayName: 'Octo Cat', avatarDataUrl: photos[PROFILE_ACCOUNT], fetchedAt },
          [`github.com/${OTHER_ACCOUNT}`]: { displayName: 'Mona Lisa', avatarDataUrl: photos[OTHER_ACCOUNT], fetchedAt }
        }
      })
    );
    Object.assign(inputs, { profileAccount: PROFILE_ACCOUNT, otherAccount: OTHER_ACCOUNT, seededProfilePhoto: photos[PROFILE_ACCOUNT], seededOtherPhoto: photos[OTHER_ACCOUNT], sentText: SENT_TEXT, fakeOmpScenario: 'personal-agent-2510', exe: { path: dest, sha256: exeHash, mtime: exeMtime } });

    const invocationLog = path.join(dirs.exe, 'fake-omp-invocations.log');
    const port = await getFreePort();
    buildOmpShim(dirs.shim);
    const ghLog = buildFakeGh(dirs.shim);
    const launcherExe = buildLauncher(dirs.launcher);
    const launched = await launchBuiltExeWithEnv(launcherExe, dest, {
      port,
      dataDir: dirs.data,
      importSourceDir: dirs.import,
      pathPrepend: dirs.shim,
      logFile: path.join(dirs.exe, 'app.log'),
      extraEnv: {
        REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
        REFRACT_FAKE_OMP_NODE: process.execPath,
        REFRACT_FAKE_OMP_SCENARIO: 'personal-agent-2510',
        REFRACT_FAKE_OMP_DEBUG_LOG: invocationLog
      }
    });
    child = launched.child;
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, launched.targetPid)) throw new Error('CDP target is not owned by the launched process');
    assertExeMatchesProcess(launched.targetPid, dest, exeHash);
    findings.push(`exe: ${dest} sha256 ${exeHash} pid ${launched.targetPid}`);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 90_000, label: 'Readiness green' });

    const shot = async (name) => {
      await cdp.screenshot(path.join(SHOTS_DIR, name));
      shotNames.push(name);
    };

    // The accounts the renderer sees come from the fake gh plus the seeded cache.
    const accounts = await cdp.evaluate(`window.refract.accounts.github.list().then((r) => (r.ok ? r.value.map((a) => ({ login: a.login, active: a.active, hasPhoto: !!a.avatarDataUrl, photo: a.avatarDataUrl })) : r))`);
    outputs.accounts = accounts;
    check('the app lists the seeded accounts with their photos', Array.isArray(accounts) && accounts.find((a) => a.login === PROFILE_ACCOUNT)?.photo === photos[PROFILE_ACCOUNT] && accounts.find((a) => a.login === OTHER_ACCOUNT)?.photo === photos[OTHER_ACCOUNT], JSON.stringify(Array.isArray(accounts) ? accounts.map(({ login, active, hasPhoto }) => ({ login, active, hasPhoto })) : accounts));

    // The readiness screen has no session list until a Project exists; a no-remote scratch Project is added but never opened, so the
    // Personal Agent is the only open Session and no repository account can match it.
    await addRepository(cdp, dirs.repo);
    await cdp.click(`Array.from(document.querySelectorAll('ul[aria-label="Personal Agent"] button')).find((el) => el.textContent.trim() === ${JSON.stringify(DEFAULT_NAME)})`);
    const PERSONAL_ROW = `document.querySelector('ul[aria-label="Personal Agent"] [data-session-open]')`;
    await cdp.waitFor(`!!${PERSONAL_ROW}`, { timeoutMs: 30_000, label: 'Personal Agent row' });
    await cdp.click(PERSONAL_ROW);
    await cdp.waitFor(`(() => { const msg = document.querySelector('[aria-label="Message"]'); return !!msg && !msg.disabled; })()`, { timeoutMs: 60_000, label: 'Personal Agent composer enabled' });
    const projectSessions = await cdp.evaluate(`document.querySelectorAll('[data-repository-id] li').length`);
    check('the open Session is the Personal Agent, not a Project Session (no repository account can match)', projectSessions === 0, `${projectSessions} Project session rows`);

    await cdp.click(`document.querySelector('[aria-label="Message"]')`);
    await cdp.send('Input.insertText', { text: SENT_TEXT });
    await cdp.pressEnter();
    const rowAvatar = `(() => {
      const row = Array.from(document.querySelectorAll('[data-slot="message"]')).find((el) => el.textContent.includes(${JSON.stringify(SENT_TEXT)}));
      if (!row) return null;
      const img = row.querySelector('[data-slot="message-avatar"] img[data-slot="avatar-image"]');
      return { src: img ? img.getAttribute('src') : null, naturalWidth: img ? img.naturalWidth : 0, initialsShown: !!row.querySelector('[data-slot="message-avatar"] [data-slot="avatar-fallback"]') };
    })()`;
    await cdp.waitFor(`!!(${rowAvatar})`, { timeoutMs: 30_000, label: 'sent message row rendered' });
    await cdp.waitFor(`document.body.textContent.includes('Turn one done.')`, { timeoutMs: 30_000, label: 'fake omp reply rendered' });
    await sleep(500);
    const avatar = await cdp.evaluate(rowAvatar);
    outputs.messageRowAvatar = { ...avatar, srcMatchesProfilePhoto: avatar?.src === photos[PROFILE_ACCOUNT] };
    check('the user message avatar <img> src is the profile account photo', avatar?.src === photos[PROFILE_ACCOUNT], `src ${avatar?.src ? `${avatar.src.slice(0, 40)}... (${avatar.src.length} chars)` : String(avatar?.src)}`);
    check('it is not the other (inactive) account photo', avatar?.src !== photos[OTHER_ACCOUNT], 'src differs from the monalisa photo');
    check('the photo decoded as an image', avatar?.naturalWidth === 32, `naturalWidth ${avatar?.naturalWidth}`);
    await shot('01-personal-agent-message-avatar.png');

    // A zoomed capture of the row so the colour is visible next to the sent text.
    const rect = await cdp.evaluate(`(() => { const row = Array.from(document.querySelectorAll('[data-slot="message"]')).find((el) => el.textContent.includes(${JSON.stringify(SENT_TEXT)})); const r = row.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...rect, scale: 2 } });
    writeFileSync(path.join(SHOTS_DIR, '02-message-row-zoom.png'), Buffer.from(data, 'base64'));
    shotNames.push('02-message-row-zoom.png');

    check('the real Refract registry was not touched', registryStamp() === registryBefore, `${registryBefore} -> ${registryStamp()}`);
    outputs.ghCalls = readFileSync(ghLog, 'utf8').split('\n').filter(Boolean);
    process.exitCode = failures.length ? 1 : 0;
  } catch (err) {
    findings.push(`ERROR: ${String(err?.stack ?? err)}`);
    failures.push(String(err?.message ?? err));
    process.exitCode = 1;
    try {
      if (cdp) await cdp.screenshot(path.join(SHOTS_DIR, '2683-error.png'));
    } catch {}
  } finally {
    try {
      writeFileSync(path.join(SHOTS_DIR, 'report.json'), JSON.stringify({ gitHead: gitHeadSha, dirty, inputs, outputs, findings, failures, exitCode: process.exitCode ?? 0 }, null, 2));
      const hashes = {};
      for (const name of [...shotNames, 'report.json']) hashes[name] = createHash('sha256').update(readFileSync(path.join(SHOTS_DIR, name))).digest('hex');
      writeFileSync(path.join(SHOTS_DIR, 'sha256.json'), JSON.stringify(hashes, null, 2));
    } catch (err) {
      console.error('verify-2683: could not write evidence:', err);
    }
    console.log(JSON.stringify({ findings, failures, shotsDir: SHOTS_DIR }, null, 2));
    if (cdp) cdp.close();
    if (child) await stopLauncher(child).catch(() => {});
    await sleep(1500);
    for (const f of ['app.log', 'fake-omp-invocations.log']) {
      try {
        if (dirs.exe && existsSync(path.join(dirs.exe, f))) copyFileSync(path.join(dirs.exe, f), path.join(SHOTS_DIR, f));
      } catch {}
    }
    for (const f of ['usage.db', 'usage.db-wal', 'usage.db-shm']) {
      try {
        if (dirs.data) rmSync(path.join(dirs.data, f), { force: true });
      } catch {}
    }
    for (const n of ['shim', 'data', 'import', 'launcher']) await safeRmSync(dirs[n]);
  }
}

main();

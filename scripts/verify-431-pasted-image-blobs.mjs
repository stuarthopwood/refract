// Live CDP check (#431, spec 009 T112): a pasted image is saved to the blob store at send and its path reaches the agent.
// Proves, on a fresh debug build with REFRACT_OMP_BLOBS_DIR in scratch (nothing lands in the real home):
//   1. the prompt the fake omp receives carries an `Attached image` line whose path is the blob file;
//   2. that file exists under its content-hash name and holds the pasted bytes;
//   3. the sent bubble shows the text and the thumbnail but no path line;
//   4. a Session delete keeps the blob (FR-045, amended by T113).
// Tape: scripts/fixtures/omp-frames/pasted-image-431.jsonl. Scratch root: $env:LIVE431_DIR.
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, stopLauncher, launchViaJobObject } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, buildAndCopyExeFresh, safeRmSync, requireSharedCargoTarget, switchTheme } from './verify-tauri-scratch-helpers.mjs';
import { makePng } from './verify-513-png.mjs';
import { openDeleteDialogFor, clickDeleteButton, waitForDeleteOutcome, isSessionListed } from './verify-891-delete-leftovers-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const BUILD_OUTPUT_DIR = requireSharedCargoTarget(REPO_ROOT);
const ROOT = process.env.LIVE431_DIR || 'C:/Users/shopwood/AppData/Local/Temp/scratch/Live431';
const EVIDENCE = path.join(ROOT, 'evidence');
const BLOBS_DIR = path.join(ROOT, 'blobs');
const NODE_EXE = process.env.REFRACT_FAKE_OMP_NODE || 'C:\\Program Files\\nodejs\\node.exe';
const PROMPT_TEXT = 'Look at this pasted image.';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (p) => path.resolve(p).toLowerCase();

function launch(launcherExe, exePath, { port, dataDir, importSourceDir, pathPrepend, extraEnv, logFile }) {
  const webview2DataDir = path.join(path.dirname(exePath), 'webview2-data');
  mkdirSync(webview2DataDir, { recursive: true });
  const pidFile = path.join(path.dirname(exePath), `target-${port}.pid`);
  const env = {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    WEBVIEW2_USER_DATA_FOLDER: webview2DataDir,
    REFRACT_DATA_DIR: dataDir,
    REFRACT_IMPORT_SOURCE_DIR: importSourceDir,
    ...extraEnv,
    PATH: `${pathPrepend};${process.env.PATH}`,
  };
  return launchViaJobObject(launcherExe, pidFile, exePath, [], { cwd: path.dirname(exePath), env }).then(({ child, targetPid }) => {
    const stream = createWriteStream(logFile);
    child.stdout.pipe(stream, { end: false });
    child.stderr.pipe(stream, { end: false });
    return { child, targetPid };
  });
}

async function main() {
  mkdirSync(EVIDENCE, { recursive: true });
  mkdirSync(BLOBS_DIR, { recursive: true });
  const steps = [];
  const failures = [];
  const check = (ok, label, detail) => {
    steps.push({ step: label, ok: !!ok, detail });
    console.log(`verify-431: ${ok ? 'PASS' : 'FAIL'} ${label}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
    if (!ok) failures.push(label);
  };

  const dirs = ['shim', 'data', 'import', 'repo', 'exe', 'conv'].map((d) => path.join(ROOT, d));
  const [shimDir, dataDir, importSourceDir, repoParent, exeDir, convDir] = dirs;
  for (const d of dirs) mkdirSync(d, { recursive: true });
  const homeBlobs = path.join(os.homedir(), '.omp', 'agent', 'blobs');
  const homeBlobsBefore = existsSync(homeBlobs) ? readdirSync(homeBlobs).length : null;

  let child, cdp, exeHash = null;
  const head = gitHead(REPO_ROOT);
  const debugLog = path.join(EVIDENCE, 'fake-omp-invocations.log');
  try {
    const repoDir = makeScratchRepo(path.join(repoParent, 'verify-431'), 'verify-431');
    const conversationFile = path.join(convDir, 'conversation.json');
    writeFileSync(conversationFile, '{}');
    // Distinct, valid PNG; the expected blob name is the sha256 of exactly these bytes.
    const png = makePng(320, 200, [20, 90, 200], [240, 120, 30]);
    const pngHash = createHash('sha256').update(png).digest('hex');
    const b64 = png.toString('base64');

    const shimOut = path.join(shimDir, 'omp.exe');
    const shim = spawnSync('rustc', ['--edition', '2021', '-O', path.join(__dirname, 'verify-tauri-omp-shim.rs'), '-o', shimOut], { encoding: 'utf8', windowsHide: true });
    if (shim.status !== 0) throw new Error(`rustc shim failed:\n${shim.stderr}`);
    const launcherExe = buildLauncher(shimDir);
    const built = buildAndCopyExeFresh(exeDir, BUILD_OUTPUT_DIR, REPO_ROOT, { label: 'verify-431' });
    exeHash = built.hash;

    const port = await getFreePort();
    const launched = await launch(launcherExe, built.dest, {
      port, dataDir, importSourceDir, pathPrepend: shimDir, logFile: path.join(EVIDENCE, 'app-launch.log'),
      extraEnv: {
        REFRACT_OMP_BLOBS_DIR: BLOBS_DIR,
        REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
        REFRACT_FAKE_OMP_NODE: NODE_EXE,
        REFRACT_FAKE_OMP_CONVERSATION_FILE: conversationFile,
        REFRACT_FAKE_OMP_SCENARIO: 'pasted-image-431',
        REFRACT_FAKE_OMP_DEBUG_LOG: debugLog,
        REFRACT_FAKE_OMP_IMG_1: b64,
      },
    });
    child = launched.child;
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, launched.targetPid)) throw new Error('CDP target is not owned by the process this run launched');
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    await cdp.openLocalFolderDialog();
    await cdp.click(`document.querySelector('[role="dialog"] input')`);
    await cdp.send('Input.insertText', { text: repoDir });
    await cdp.clickByText('Add project', { inDialog: true });
    await cdp.waitFor(`!!Array.from(document.querySelectorAll('[aria-label]')).find((el) => el.getAttribute('aria-label').startsWith('New session from a branch in '))`, { timeoutMs: 30_000, label: 'Repository added' });
    await cdp.clickByLabel('New session from a branch in ', { prefix: true });
    await cdp.waitFor(`(() => { const b = Array.from(document.querySelectorAll('[role="dialog"] button')).find((el) => el.textContent.trim() === 'Create session'); return !!b && !b.disabled; })()`, { label: 'New session dialog' });
    await cdp.clickByText('Create session', { inDialog: true });
    await cdp.waitFor(`!document.querySelector('[role="dialog"]')`, { label: 'Dialog closed' });
    await cdp.waitFor(`(() => { const el = document.querySelector('[aria-label="Message"]'); return !!el && !el.disabled; })()`, { timeoutMs: 60_000, label: 'Composer enabled' });

    // Paste the image the way the browser delivers a clipboard image.
    await cdp.evaluate(`(() => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
      document.querySelector('[aria-label="Message"]').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    })()`);
    await cdp.waitFor(`!!document.querySelector('[role="group"][aria-label="Pending attachments"] img')`, { timeoutMs: 15_000, label: 'Pending image chip' });
    const blobsAfterPaste = readdirSync(BLOBS_DIR).length;
    check(blobsAfterPaste === 0, 'paste alone writes no blob (FR-043: written at send)', { files: blobsAfterPaste });
    await cdp.typeIntoByLabel('Message', PROMPT_TEXT);
    await cdp.screenshot(path.join(EVIDENCE, '01-pasted-chip.png'));
    await cdp.clickByLabel('Send message');
    await cdp.waitFor(`document.querySelector('[aria-label="Transcript"]')?.textContent.includes('Saw the image.')`, { timeoutMs: 60_000, label: 'Turn settled' });

    // 1. What the fake omp received.
    const log = readFileSync(debugLog, 'utf8').split('\n');
    const recv = log.map((l) => l.match(/RECV (\{.*\})/)?.[1]).filter(Boolean).map((j) => JSON.parse(j)).find((c) => c.type === 'prompt');
    check(!!recv, 'fake omp received a prompt command');
    const message = recv?.message ?? '';
    const lineMatch = message.match(/^Attached image "([^"]+)" \(saved copy, read with your own tools\): (.+)$/m);
    check(message.startsWith(PROMPT_TEXT) && message.includes('[[refract-attachments]]\nAttached image'), 'prompt text keeps the user text, then the attachments section with the Attached image line', message);
    check(!!lineMatch, 'the Attached image path line reaches the agent', lineMatch?.[0]);
    const imageEntries = recv?.images ?? [];
    check(imageEntries.length === 1 && imageEntries[0].data === b64 && !JSON.stringify(imageEntries).includes(BLOBS_DIR.replace(/\\/g, '/')), 'images entry is base64 only (FR-006), no path', { count: imageEntries.length, keys: Object.keys(imageEntries[0] ?? {}) });

    // 2. The blob file.
    const blobPath = lineMatch?.[2]?.trim() ?? '';
    const expectedName = `${pngHash}.png`;
    check(lineMatch?.[1] === expectedName, 'the line names the sha256 file name', { name: lineMatch?.[1], expectedName });
    check(blobPath && norm(path.dirname(blobPath)) === norm(BLOBS_DIR) && path.basename(blobPath) === expectedName, 'the path is the scratch blob dir + hash name', blobPath);
    check(blobPath && existsSync(blobPath) && createHash('sha256').update(readFileSync(blobPath)).digest('hex') === pngHash, 'the blob file exists and holds the pasted bytes');
    check(readdirSync(BLOBS_DIR).filter((f) => !f.startsWith('.')).length === 1, 'exactly one blob, no temp file left behind', readdirSync(BLOBS_DIR));
    const homeBlobsAfter = existsSync(homeBlobs) ? readdirSync(homeBlobs) : [];
    // The real blob dir is shared with other running omp processes, so a count delta proves nothing; the pasted image's own hash name must be absent.
    check(!homeBlobsAfter.some((f) => f.startsWith(pngHash)), 'the pasted image did not land in the real ~/.omp/agent/blobs', { before: homeBlobsBefore, after: homeBlobsAfter.length });

    // 3. The sent bubble.
    await cdp.waitFor(`document.querySelectorAll('[aria-label="Transcript"] [role="group"][aria-label="Attached images"] img').length === 1`, { timeoutMs: 15_000, label: 'Bubble thumbnail' });
    const bubbleText = await cdp.evaluate(`document.querySelector('[aria-label="Transcript"]').innerText`);
    check(bubbleText.includes(PROMPT_TEXT), 'the sent bubble shows the user text');
    check(!/Attached image|refract-attachments|saved copy|read with your own tools/.test(bubbleText) && !bubbleText.includes(pngHash) && !bubbleText.includes('Live431'), 'the sent bubble shows no path line', bubbleText);
    // Light and dark: the bubble must hide the path line in both, and the thumbnail must still render.
    for (const theme of [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }]) {
      await switchTheme(cdp, theme.id, theme.name);
      const themed = await cdp.evaluate(`document.querySelector('[aria-label="Transcript"]').innerText`);
      check(themed.includes(PROMPT_TEXT) && !/Attached image|refract-attachments|saved copy|read with your own tools/.test(themed) && !themed.includes(pngHash), `the sent bubble shows no path line (${theme.id} theme)`, themed);
      check(await cdp.evaluate(`document.querySelectorAll('[aria-label="Transcript"] [role="group"][aria-label="Attached images"] img').length === 1`), `the thumbnail still renders (${theme.id} theme)`);
      await cdp.screenshot(path.join(EVIDENCE, `02-sent-bubble-${theme.id}.png`));
    }

    // 4. Session delete keeps the blob.
    const sessions = await cdp.evaluate(`window.refract.sessions.list().then((r) => r.ok ? r.value.map((s) => ({ id: s.id, name: s.name })) : r)`);
    const name = sessions?.[0]?.name;
    check(Array.isArray(sessions) && sessions.length === 1 && !!name, 'exactly one Session exists to delete', sessions);
    await openDeleteDialogFor(cdp, name, EVIDENCE);
    await cdp.screenshot(path.join(EVIDENCE, '03-delete-dialog.png'));
    await clickDeleteButton(cdp);
    const outcome = await waitForDeleteOutcome(cdp, { timeoutMs: 120_000 });
    check(outcome.closed, 'the Delete dialog closed without an error', outcome);
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline && (await isSessionListed(cdp, name))) await sleep(500);
    check(!(await isSessionListed(cdp, name)), 'the Session row is gone', name);
    await cdp.screenshot(path.join(EVIDENCE, '04-after-delete.png'));
    check(blobPath && existsSync(blobPath) && createHash('sha256').update(readFileSync(blobPath)).digest('hex') === pngHash, 'the blob file is still there, unchanged, after the Session delete');
  } catch (err) {
    console.error('verify-431: FAIL', err);
    failures.push(`exception: ${err?.message ?? err}`);
    try { await cdp?.screenshot(path.join(EVIDENCE, 'failure.png')); } catch { /* best effort */ }
  } finally {
    cdp?.close();
    if (child) await stopLauncher(child);
    const report = { issue: 431, task: 'T112', gitHead: head, exeSha256: exeHash, blobsDir: BLOBS_DIR, steps, failures, exitCode: failures.length ? 1 : 0 };
    writeFileSync(path.join(EVIDENCE, 'Live431-report.json'), JSON.stringify(report, null, 2));
    console.log(`verify-431: ${failures.length ? 'FAILED' : 'DONE'} (${steps.filter((s) => s.ok).length}/${steps.length} steps passed)`);
    process.exitCode = failures.length ? 1 : 0;
    // Keep evidence/ only.
    for (const d of [...dirs, BLOBS_DIR]) await safeRmSync(d, 'verify-431');
  }
}

main();

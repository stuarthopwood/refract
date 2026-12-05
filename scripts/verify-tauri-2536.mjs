#!/usr/bin/env node
// Live CDP check for #2536 (FR-577..FR-589, SC-126..SC-129, tasks T1540 live part and T1556): Rewind to here, Fork from here,
// Copy and Edit and resend on chat log messages. The scratch debug exe runs against the fake `omp` in serve mode with a seeded
// tree of three user turns and two agent replies (the Session then adds one live turn), so get_tree / navigate_tree / fork
// answer like OMP 18.22.2. All data is scratch (REFRACT_DATA_DIR, REFRACT_OMP_SESSIONS_DIR = the fake's serve root), never
// the real %APPDATA%\refract-tauri or ~/.omp.
// Usage: CARGO_TARGET_DIR=<shared target> node scripts/verify-tauri-2536.mjs
// REFRACT_2536_REUSE_EXE=<path to an exe built from this checkout> skips the rebuild while iterating on the script.

import { mkdirSync, mkdtempSync, writeFileSync, appendFileSync, existsSync, readFileSync, statSync, copyFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, buildAndCopyExeFresh, safeRmSync, requireSharedCargoTarget, assertExeUnchanged, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate, hoverRow, pressTab, getActiveElementAccessibleName } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TASK_DIR = process.env.REFRACT_2536_DIR || path.join(tmpdir(), 'scratch', 'live2536');
const EVIDENCE_DIR = path.join(TASK_DIR, 'evidence');
const LOG = 'verify-2536';

const NOT_IDLE_REASON = 'Rewind and Fork are available only while the agent is idle.';
const FILES_NOT_CHANGED = 'Files in the worktree are not changed.';
const REFUSAL_TEXT = 'fixture refused the tree action';
const ts = (minute) => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString();
const msg = (role, text) => ({ role, content: [{ type: 'text', text }], timestamp: 0 });
const T = { u1: 'Alpha question one', a1: 'Alpha answer one', u2: 'Bravo question two', a2: 'Bravo answer two', u3: 'Charlie question three' };
const ID = { root: 'e0000001', u1: 'e0000002', a1: 'e0000003', u2: 'e0000004', a2: 'e0000005', u3: 'e0000006' };
const SEED_ENTRIES = [
  { type: 'model_change', id: ID.root, parentId: null, timestamp: ts(0), model: 'example-provider/example-model-1' },
  { type: 'message', id: ID.u1, parentId: ID.root, timestamp: ts(1), message: msg('user', T.u1) },
  { type: 'message', id: ID.a1, parentId: ID.u1, timestamp: ts(2), message: msg('assistant', T.a1) },
  { type: 'message', id: ID.u2, parentId: ID.a1, timestamp: ts(3), message: msg('user', T.u2) },
  { type: 'message', id: ID.a2, parentId: ID.u2, timestamp: ts(4), message: msg('assistant', T.a2) },
  { type: 'message', id: ID.u3, parentId: ID.a2, timestamp: ts(5), message: msg('user', T.u3) }
];

const DIALOG = `document.querySelector('[role="dialog"]')`;
const ALERT = `document.querySelector('[data-slot="alert-dialog-content"]')`;
const paneOf = (id) => `(document.querySelector('[data-session-pane="${id}"]') ?? document)`;
const rowOf = (id, text) => `Array.from(${paneOf(id)}.querySelectorAll('[class~="group/transcript-menu"]')).find((r) => r.textContent.includes(${JSON.stringify(text)}))`;
const actionOf = (id, text, action) => `(${rowOf(id, text)})?.querySelector('[data-action="${action}"]')`;
const composer = (id) => `document.querySelector('[data-session-pane="${id}"] [aria-label="Message"]')`;

async function axNode(cdp, finderExpr) {
  await cdp.send('Accessibility.enable');
  const evalResult = await cdp.send('Runtime.evaluate', { expression: finderExpr, returnByValue: false });
  const objectId = evalResult.result?.objectId;
  if (!objectId) return null;
  const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { objectId });
  const node = nodes?.[0];
  return node ? { name: node.name?.value ?? null, description: node.description?.value ?? null, role: node.role?.value ?? null } : null;
}

async function main() {
  const failures = [];
  const observations = [];
  let passed = 0;
  const results = [];
  let current = null;
  const check = (condition, message) => {
    if (condition) passed += 1;
    else failures.push(`${current?.name ?? '-'}: ${message}`);
    current?.[condition ? 'pass' : 'fail'].push(message);
    if (!condition) console.error(`${LOG}: FAIL: ${message}`);
  };
  const realRegistry = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
  const realRegistryMtimeBefore = existsSync(realRegistry) ? statSync(realRegistry).mtimeMs : null;
  let child, cdp, exeHash, runDir;
  const shots = [];
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const buildOutputDir = requireSharedCargoTarget(REPO_ROOT);
    runDir = mkdtempSync(path.join(TASK_DIR, 'run-'));
    const dirs = Object.fromEntries(['shim', 'data', 'import', 'repo', 'exe', 'launcher', 'serve'].map((n) => [n, path.join(runDir, n)]));
    for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
    const repoDir = makeScratchRepo(path.join(dirs.repo, 'proj2536'), LOG);
    const repoName = path.basename(repoDir);
    const seedPath = path.join(dirs.exe, 'tree-seed.json');
    const recordFile = path.join(dirs.exe, 'host-tools.jsonl');
    const callsFile = path.join(dirs.exe, 'host-calls.jsonl');
    const refusalsFile = path.join(dirs.exe, 'tree-refusals.txt');
    writeFileSync(seedPath, JSON.stringify({ entries: SEED_ENTRIES }));
    writeFileSync(recordFile, '');
    writeFileSync(callsFile, '');
    writeFileSync(refusalsFile, '0');

    buildOmpShim(dirs.shim);
    const launcherExe = buildLauncher(dirs.launcher);
    let built;
    if (process.env.REFRACT_2536_REUSE_EXE) {
      const dest = path.join(dirs.exe, 'refract-tauri.exe');
      copyFileSync(process.env.REFRACT_2536_REUSE_EXE, dest);
      built = { dest, hash: sha256OfFile(dest), mtime: statSync(dest).mtime.toISOString(), builtDuringThisRun: false };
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
        REFRACT_FAKE_OMP_TREE_REFUSALS: refusalsFile,
        REFRACT_FAKE_OMP_DEBUG_LOG: path.join(dirs.exe, 'fake-omp-invocations.log'),
        REFRACT_FAKE_OMP_HOST_TOOL_RECORD: recordFile,
        REFRACT_FAKE_OMP_HOST_TOOL_CALLS: callsFile
      }
    });
    child = launched.child;
    cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, launched.targetPid)) throw new Error(`${LOG}: CDP target on port ${port} is not owned by pid ${launched.targetPid}`);
    assertExeUnchanged(built.dest, exeHash, 'after launch', LOG);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });

    const shot = async (name) => {
      await cdp.screenshot(path.join(EVIDENCE_DIR, name));
      shots.push(name);
    };
    const scenario = async (name, title, fn) => {
      current = { name, title, pass: [], fail: [] };
      try {
        await fn();
      } catch (err) {
        current.fail.push(`threw: ${err?.message ?? err}`);
        failures.push(`${name}: threw: ${err?.stack ?? err}`);
        console.error(`${LOG}: ${name} threw:`, err?.stack ?? err);
        await shot(`zz-${name}-error.png`).catch(() => {});
      }
      results.push({ name, title, verdict: current.fail.length === 0 && current.pass.length > 0 ? 'PASS' : 'FAIL', pass: current.pass, fail: current.fail });
      console.log(`${LOG}: [${results.at(-1).verdict}] ${name}: ${title}`);
      current = null;
    };

    const records = () => readFileSync(recordFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const knownPids = [];
    const newPid = async () => {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const hit = records().find((r) => r.frame.type === 'set_host_tools' && !knownPids.includes(r.pid));
        if (hit) return (knownPids.push(hit.pid), hit.pid);
        await sleep(200);
      }
      throw new Error('no new omp process registered its host tools within 30s');
    };
    const sessionRow = (id) => cdp.evaluate(`window.refract.sessions.list().then((r) => r.value.find((s) => s.id === ${JSON.stringify(id)}))`);
    const ipcConversations = async (id) => {
      const r = await cdp.evaluate(`window.refract.conversations.list(${JSON.stringify(id)})`);
      if (!r.ok) throw new Error(`conversations.list failed: ${JSON.stringify(r)}`);
      return r.value;
    };
    const ipcTree = async (id) => {
      const r = await cdp.evaluate(`window.refract.conversations.tree(${JSON.stringify(id)})`);
      if (!r.ok) throw new Error(`conversations.tree failed: ${JSON.stringify(r)}`);
      return r.value;
    };
    /** The user entries from the root to the leaf: the Nth transcript user row must be the Nth of these. */
    const branchUsers = (tree) => {
      const byId = new Map(tree.entries.map((e) => [e.id, e]));
      const out = [];
      for (let e = byId.get(tree.leafId); e; e = e.parentId === null ? undefined : byId.get(e.parentId)) out.unshift(e);
      return out.filter((e) => e.role === 'user');
    };
    const newSession = async (label) => {
      const before = (await cdp.evaluate(`window.refract.sessions.list().then((r) => r.value.map((s) => s.id))`)) ?? [];
      await createSessionViaQuickCreate(cdp, repoName);
      const found = await latestSessionIdAndName(cdp, repoName, before);
      const pid = await newPid();
      await waitForSessionStatus(cdp, found.id, 'idle');
      const turn = `First message of ${label}`;
      const sent = await cdp.evaluate(`window.refract.chat.send(${JSON.stringify(found.id)}, ${JSON.stringify(turn)})`);
      if (!sent.ok) throw new Error(`chat.send failed: ${JSON.stringify(sent)}`);
      await cdp.waitFor(`window.refract.sessions.list().then((r) => r.ok && r.value.some((s) => s.id === ${JSON.stringify(found.id)} && s.sessionDir && s.currentConversation))`, { timeoutMs: 30_000, label: `${label} has a Conversation` });
      await waitForSessionStatus(cdp, found.id, 'idle');
      return { id: found.id, pid, turn };
    };
    const openSession = async (id) => {
      await cdp.click(`document.querySelector('[data-session-open="${id}"]')`);
      await cdp.waitFor(`document.querySelector('[data-session-open="${id}"]')?.getAttribute('aria-current') === 'true'`, { timeoutMs: 10_000, label: `Session ${id} open` });
      await sleep(300);
    };
    const key = async (name, code) => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
    };
    const awayMouse = () => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
    /** Hovers the row and waits for its action buttons to mount (they mount on first pointer or focus). */
    const hoverMessage = async (id, text, want) => {
      await cdp.waitFor(`!!(${rowOf(id, text)})`, { timeoutMs: 20_000, label: `transcript row "${text}"` });
      await cdp.evaluate(`(${rowOf(id, text)}).scrollIntoView({ block: 'center' })`);
      // The list shifts as buttons mount and the scroll settles, so re-aim until the pointer really is over the row.
      for (let attempt = 0; attempt < 6; attempt++) {
        await sleep(350);
        await hoverRow(cdp, rowOf(id, text));
        await sleep(250);
        if (await cdp.evaluate(`(${rowOf(id, text)}).matches(':hover')`)) break;
      }
      await cdp.waitFor(`!!(${actionOf(id, text, want)}) || !!(${rowOf(id, text)})?.querySelector('[aria-label^="More actions"]')`, { timeoutMs: 15_000, label: `actions mounted on "${text}"` });
      await sleep(450);
      if (!(await cdp.evaluate(`(${rowOf(id, text)}).matches(':hover')`))) await hoverRow(cdp, rowOf(id, text)), await sleep(450);
    };
    const readBar = (id, text) =>
      cdp.evaluate(`(() => {
        const row = ${rowOf(id, text)};
        if (!row) return null;
        return Array.from(row.querySelectorAll('button')).map((b) => {
          const label = b.getAttribute('aria-label') ?? '';
          const describedBy = b.getAttribute('aria-describedby');
          return {
            id: b.dataset.action ?? (/^Cop(y|ied)/.test(label) ? 'copy' : label.startsWith('More actions') ? 'more' : label),
            label,
            disabled: b.getAttribute('aria-disabled'),
            described: describedBy ? document.getElementById(describedBy)?.textContent ?? null : null,
            opacity: getComputedStyle(b).opacity
          };
        });
      })()`);
    /** True when no action button's box overlaps the box of the element holding the message text. */
    const barClearOfText = (id, text) =>
      cdp.evaluate(`(() => {
        const row = ${rowOf(id, text)};
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) if (node.nodeValue.includes(${JSON.stringify(text)})) break;
        if (!node) return { error: 'message text node not found' };
        const range = document.createRange();
        range.selectNodeContents(node);
        const t = range.getBoundingClientRect();
        const overlaps = Array.from(row.querySelectorAll('button')).filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
        }).map((b) => b.getAttribute('aria-label'));
        return { overlaps, textHeight: t.height };
      })()`);
    const ids = (bar) => (bar ?? []).map((b) => b.id);
    const confirmRewind = async () => {
      await cdp.click(`Array.from((${ALERT}).querySelectorAll('button')).find((el) => el.textContent.trim() === 'Rewind')`);
    };
    const gitDirty = () => spawnSync('git', ['-C', repoDir, 'status', '--porcelain'], { encoding: 'utf8', windowsHide: true }).stdout;
    const transcriptText = (id) => cdp.evaluate(`Array.from(${paneOf(id)}.querySelectorAll('[class~="group/transcript-menu"]')).map((r) => r.textContent).join('\\n')`);
    const userRowCount = (id) => cdp.evaluate(`Array.from(${paneOf(id)}.querySelectorAll('[class~="group/transcript-menu"]')).filter((r) => r.className.includes('') && r.querySelector('[class*="chat-user-bubble"]')).length`);

    await addRepository(cdp, repoDir);
    // Untrusted Projects raise a "Trust this Project?" dialog on first Session start, which would block the create.
    const repoId = await cdp.evaluate(`window.refract.repositories.list().then((r) => r.value.find((x) => x.path === ${JSON.stringify(repoDir)} || x.name === ${JSON.stringify(repoName)})?.id)`);
    if (!repoId) throw new Error(`${LOG}: added repository ${repoName} not found in repositories.list`);
    const trusted = await cdp.evaluate(`window.refract.repositories.setTrusted(${JSON.stringify(repoId)}, true)`);
    if (!trusted?.ok) throw new Error(`${LOG}: setTrusted failed: ${JSON.stringify(trusted)}`);
    // The IPC call bypasses the renderer's repositories store, so reload to make the "Not trusted" badge and the dialog gate re-read it.
    await cdp.send('Page.reload', {});
    await sleep(1500);
    await cdp.waitFor(`document.body.innerText.includes('proj2536') && !document.body.innerText.includes('Not trusted')`, { timeoutMs: 30_000, label: 'Project shows as trusted after reload' });

    // --- A: the bar, its names, reveal, placement, Copy. ---
    const a = await newSession('A');
    await openSession(a.id);
    await scenario('s1-bar', 'hover and Tab show Rewind, Fork, Copy and Edit and resend on a user message, Copy and Fork on a reply, never over the text', async () => {
      await cdp.waitFor(`!!(${rowOf(a.id, T.u2)}) && !!(${rowOf(a.id, a.turn)})`, { timeoutMs: 20_000, label: 'seed and live turns in the transcript' });
      await shot('00-transcript-before-hover.png');
      const tree = await ipcTree(a.id);
      const users = branchUsers(tree);
      const rows = await userRowCount(a.id);
      check(users.length === 4 && rows === 4, `the transcript and the branch both hold four user turns (rows ${rows}, entries ${users.length}) -- the precondition of the ordinal match`);
      check(JSON.stringify(users.map((u) => u.text)) === JSON.stringify([T.u1, T.u2, T.u3, a.turn]), `the Nth transcript user turn is the Nth user entry on the leaf's path (${JSON.stringify(users.map((u) => u.text))})`);

      await awayMouse();
      await hoverMessage(a.id, T.u2, 'rewind');
      const bar = await readBar(a.id, T.u2);
      check(['copy', 'edit', 'rewind', 'fork', 'more'].every((x) => ids(bar).includes(x)) && !ids(bar).some((x) => !['copy', 'edit', 'rewind', 'fork', 'more'].includes(x)), `a user message shows Copy, Edit and resend, Rewind, Fork and More (${JSON.stringify(ids(bar))})`);
      check(bar.every((b) => ['edit', 'rewind', 'fork'].includes(b.id) ? b.label.endsWith(`: ${T.u2}`) : true), `each entry action's name carries the message snippet (${JSON.stringify(bar.map((b) => b.label))})`);
      observations.push(`Copy's accessible name is "${bar.find((b) => b.id === 'copy')?.label}" (FR-588 asks every action's name to include a snippet; only the three entry-based actions and the More button carry one).`);
      check(bar.find((b) => b.id === 'more')?.label === `More actions for ${T.u2}`, 'the More actions button names the message too');
      check(bar.every((b) => b.opacity === '1'), `the buttons are fully visible under the pointer (${JSON.stringify(bar.map((b) => b.opacity))})`);
      check(bar.every((b) => b.disabled !== 'true'), 'every button is enabled while the Session is idle');
      for (const [action, expected] of [['rewind', `Rewind to here: ${T.u2}`], ['fork', `Fork from here: ${T.u2}`], ['edit', `Edit and resend: ${T.u2}`]]) {
        const node = await axNode(cdp, actionOf(a.id, T.u2, action));
        check(node?.role === 'button' && node.name === expected, `${action}: the AX tree reads a button named "${expected}" (${JSON.stringify(node)})`);
      }
      const clear = await barClearOfText(a.id, T.u2);
      check(Array.isArray(clear.overlaps) && clear.overlaps.length === 0, `no action button covers the message text (${JSON.stringify(clear)})`);
      await shot('01-hover-user-bar.png');
      await awayMouse();
      await sleep(450);
      check((await readBar(a.id, T.u2)).every((b) => b.opacity === '0'), 'the buttons hide again once the pointer leaves');

      await hoverMessage(a.id, T.a2, 'fork');
      const replyBar = await readBar(a.id, T.a2);
      check(JSON.stringify(ids(replyBar)) === JSON.stringify(['copy', 'fork', 'more']), `an agent reply shows only Copy and Fork (${JSON.stringify(ids(replyBar))})`);
      check(replyBar.find((b) => b.id === 'fork')?.label === `Fork from here: ${T.a2}`, 'the reply Fork name carries its snippet');
      check((await barClearOfText(a.id, T.a2)).overlaps?.length === 0, 'the reply bar does not cover the reply text');
      await shot('02-hover-agent-bar.png');
      await awayMouse();

      // Keyboard: focus the row's only Tab stop (the Copy button), then Tab through the rest.
      await cdp.evaluate(`(${rowOf(a.id, T.u3)}).scrollIntoView({ block: 'center' })`);
      await cdp.evaluate(`(${rowOf(a.id, T.u3)}).querySelector('button').focus()`);
      await cdp.waitFor(`!!(${actionOf(a.id, T.u3, 'rewind')})`, { timeoutMs: 15_000, label: 'focus mounted the actions' });
      const order = [];
      for (let i = 0; i < 4; i += 1) {
        const focused = await getActiveElementAccessibleName(cdp);
        order.push(focused.name);
        if (i === 1) await shot('03-tab-focus-bar.png');
        await sleep(350);
        const opacity = await cdp.evaluate(`getComputedStyle(document.activeElement).opacity`);
        check(opacity === '1', `the Tab-focused button "${focused.name}" is visible`);
        await pressTab(cdp);
        await sleep(120);
      }
      check(JSON.stringify(order) === JSON.stringify([`Copy message: ${T.u3}`, `Edit and resend: ${T.u3}`, `Rewind to here: ${T.u3}`, `Fork from here: ${T.u3}`]), `Tab reaches Copy, Edit and resend, Rewind and Fork in order (${JSON.stringify(order)})`);
      await cdp.evaluate(`document.activeElement.blur()`);

      // Narrow width.
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 560, height: 800, deviceScaleFactor: 1, mobile: false });
      await sleep(600);
      await hoverMessage(a.id, T.u2, 'rewind');
      const narrow = await barClearOfText(a.id, T.u2);
      check(Array.isArray(narrow.overlaps) && narrow.overlaps.length === 0, `at 560px wide no action button covers the message text (${JSON.stringify(narrow)})`);
      check((await readBar(a.id, T.u2)).every((b) => b.opacity === '1'), 'at 560px the buttons are still all visible on hover');
      await shot('04-hover-narrow.png');
      await cdp.send('Emulation.clearDeviceMetricsOverride');
      await sleep(400);

      // Copy.
      await cdp.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }).catch(() => {});
      await hoverMessage(a.id, T.u2, 'rewind');
      await cdp.click(`(${rowOf(a.id, T.u2)}).querySelector('button[aria-label^="Cop"]')`);
      await cdp.waitFor(`document.body.innerText.includes('Message copied') || document.body.textContent.includes('Message copied')`, { timeoutMs: 10_000, label: 'Message copied announced' });
      check(true, 'Copy announces "Message copied"');
      const clip = await cdp.evaluate(`navigator.clipboard.readText().catch((e) => 'ERR:' + e.message)`);
      if (typeof clip === 'string' && clip.startsWith('ERR:')) observations.push(`clipboard read-back unavailable over CDP (${clip}); Copy verified by its announcement only`);
      else check(clip === T.u2, `the clipboard holds the message text (${JSON.stringify(clip)})`);
    });

    // --- B: Rewind keeps the draft; cancel; the match after a Rewind and after a live turn. ---
    const b = await newSession('B');
    await openSession(b.id);
    await scenario('s2-rewind', 'Rewind to here asks the confirmation, ends the transcript before the message and leaves the composer draft alone', async () => {
      await cdp.waitFor(`!!(${rowOf(b.id, T.u3)}) && !!(${rowOf(b.id, b.turn)})`, { timeoutMs: 20_000, label: 'turns in the transcript' });
      await cdp.click(composer(b.id));
      await cdp.send('Input.insertText', { text: 'draft before' });
      await cdp.waitFor(`${composer(b.id)}?.value === 'draft before'`, { timeoutMs: 10_000, label: 'draft typed' });
      const treeBefore = await ipcTree(b.id);
      await hoverMessage(b.id, T.u3, 'rewind');
      await cdp.click(actionOf(b.id, T.u3, 'rewind'));
      await cdp.waitFor(`!!(${ALERT})`, { timeoutMs: 10_000, label: 'Rewind confirmation' });
      const dialogText = await cdp.evaluate(`${ALERT}.innerText`);
      check(dialogText.includes('Rewind to here?') && dialogText.includes(FILES_NOT_CHANGED) && dialogText.includes('Summarise the abandoned branch'), `the shared confirmation shows its title, the files-not-changed line and the Summarise choice (${JSON.stringify(dialogText)})`);
      await shot('05-rewind-confirm.png');
      await cdp.click(`Array.from((${ALERT}).querySelectorAll('button')).find((el) => el.textContent.trim() === 'Cancel')`);
      await cdp.waitFor(`!(${ALERT})`, { timeoutMs: 10_000, label: 'confirmation cancelled' });
      await sleep(400);
      check((await ipcTree(b.id)).leafId === treeBefore.leafId, 'Cancel leaves the Conversation where it was');
      check(await cdp.evaluate(`!!document.activeElement?.closest('[class~="group/transcript-menu"]')`), 'Cancel returns focus into the message that opened it');

      await hoverMessage(b.id, T.u3, 'rewind');
      await cdp.click(actionOf(b.id, T.u3, 'rewind'));
      await cdp.waitFor(`!!(${ALERT})`, { timeoutMs: 10_000, label: 'Rewind confirmation again' });
      await confirmRewind();
      await cdp.waitFor(`!(${ALERT}) && !(${rowOf(b.id, T.u3)})`, { timeoutMs: 20_000, label: 'transcript ended before the message' });
      await sleep(500);
      check((await cdp.evaluate(`${composer(b.id)}?.value ?? null`)) === 'draft before', `Rewind to here leaves the composer draft alone (${JSON.stringify(await cdp.evaluate(`${composer(b.id)}?.value ?? null`))})`);
      const tree = await ipcTree(b.id);
      check(tree.leafId === ID.a2, `OMP's leaf moved to the message before the target (leaf ${tree.leafId}, wanted ${ID.a2})`);
      const text = await transcriptText(b.id);
      check(text.includes(T.a2) && !text.includes(T.u3) && !text.includes(b.turn), 'the transcript ends before the rewound message');
      await shot('06-rewound.png');

      // The match after a Rewind (history rows) and after a live turn (live rows).
      await hoverMessage(b.id, T.u2, 'rewind');
      check(ids(await readBar(b.id, T.u2)).includes('rewind'), 'after a Rewind the earlier user message still offers the entry actions');
      const delta = 'Delta after rewind';
      const sent = await cdp.evaluate(`window.refract.chat.send(${JSON.stringify(b.id)}, ${JSON.stringify(delta)})`);
      if (!sent.ok) throw new Error(`chat.send failed: ${JSON.stringify(sent)}`);
      await waitForSessionStatus(cdp, b.id, 'idle', { timeoutMs: 30_000 });
      await cdp.waitFor(`!!(${rowOf(b.id, delta)})`, { timeoutMs: 15_000, label: 'live turn shown' });
      const treeLive = await ipcTree(b.id);
      const users = branchUsers(treeLive);
      check(users.length === 3 && (await userRowCount(b.id)) === 3, `after a live turn the transcript and the branch both hold three user turns (entries ${users.length})`);
      await hoverMessage(b.id, delta, 'fork');
      check(ids(await readBar(b.id, delta)).includes('fork'), 'after a live turn the new user message offers the entry actions');
      await cdp.evaluate(`${actionOf(b.id, delta, 'fork')}.focus()`);
      await cdp.pressEnter();
      await cdp.waitFor(`window.refract.conversations.list(${JSON.stringify(b.id)}).then((r) => r.ok && r.value.length === 2)`, { timeoutMs: 20_000, label: 'fork from the live turn created a Conversation' });
      const forked = await ipcTree(b.id);
      check(forked.leafId === users.at(-1).id && users.at(-1).text === delta, `Fork on the live user row acted on the 3rd user entry (new leaf ${forked.leafId}, wanted ${users.at(-1).id})`);
    });

    // --- C: Edit and resend. ---
    const c = await newSession('C');
    await openSession(c.id);
    await scenario('s3-edit-resend', 'Edit and resend asks the confirmation, rewinds, puts the text in the focused composer and sends nothing', async () => {
      await cdp.waitFor(`!!(${rowOf(c.id, T.u2)}) && !!(${rowOf(c.id, c.turn)})`, { timeoutMs: 20_000, label: 'turns in the transcript' });
      const treeBefore = await ipcTree(c.id);
      const dirtyBefore = gitDirty();
      await hoverMessage(c.id, T.u2, 'edit');
      await cdp.click(actionOf(c.id, T.u2, 'edit'));
      await cdp.waitFor(`!!(${ALERT})`, { timeoutMs: 10_000, label: 'confirmation for Edit and resend' });
      check((await cdp.evaluate(`${ALERT}.innerText`)).includes('Rewind to here?'), 'Edit and resend asks the same confirmation as Rewind');
      await shot('07-edit-confirm.png');
      await confirmRewind();
      await cdp.waitFor(`!(${ALERT}) && !(${rowOf(c.id, T.u2)})`, { timeoutMs: 20_000, label: 'transcript ended before the message' });
      await sleep(500);
      const composerText = await cdp.evaluate(`${composer(c.id)}?.value ?? null`);
      check(composerText === T.u2, `the message text is in the composer (${JSON.stringify(composerText)})`);
      check(await cdp.evaluate(`document.activeElement === ${composer(c.id)}`), 'the composer has focus');
      const text = await transcriptText(c.id);
      check(text.includes(T.a1) && !text.includes(T.u2) && !text.includes(T.a2), 'the transcript ends before the edited message');
      const tree = await ipcTree(c.id);
      check(tree.leafId === ID.a1, `OMP's leaf is the message before the edited one (leaf ${tree.leafId}, wanted ${ID.a1})`);
      check(tree.entries.length === treeBefore.entries.length, `nothing was sent: the tree gained no entry (${treeBefore.entries.length} -> ${tree.entries.length})`);
      check((await sessionRow(c.id)).status === 'idle', 'the Session is still idle, not working');
      check(gitDirty() === dirtyBefore, 'the worktree files are unchanged');
      await shot('08-edit-composer.png');
    });

    // --- D: Fork from the keyboard. ---
    const d = await newSession('D');
    await openSession(d.id);
    await scenario('s4-fork', 'Fork from here opens a new current Conversation up to that message and keeps the original listed', async () => {
      await cdp.waitFor(`!!(${rowOf(d.id, T.u2)}) && !!(${rowOf(d.id, d.turn)})`, { timeoutMs: 20_000, label: 'turns in the transcript' });
      const before = await ipcConversations(d.id);
      const oldFile = before.find((x) => x.isCurrent)?.file;
      const wantedLeaf = branchUsers(await ipcTree(d.id))[1].id;
      await hoverMessage(d.id, T.u2, 'fork');
      await cdp.evaluate(`${actionOf(d.id, T.u2, 'fork')}.focus()`);
      await cdp.pressEnter();
      await cdp.waitFor(`window.refract.conversations.list(${JSON.stringify(d.id)}).then((r) => r.ok && r.value.length === 2)`, { timeoutMs: 20_000, label: 'two Conversations listed' });
      await sleep(600);
      const after = await ipcConversations(d.id);
      const currents = after.filter((x) => x.isCurrent);
      check(!(await cdp.evaluate(`!!(${ALERT})`)), 'Fork asked no confirmation');
      check(currents.length === 1 && currents[0].file !== oldFile, `exactly one Conversation is current and it is the new file (old ${oldFile}, current ${currents[0]?.file})`);
      check(after.some((x) => x.file === oldFile), 'the original Conversation is still listed');
      const tree = await ipcTree(d.id);
      check(tree.leafId === wantedLeaf, `the new Conversation ends at the 2nd user entry (leaf ${tree.leafId}, wanted ${wantedLeaf})`);
      const text = await transcriptText(d.id);
      check(text.includes(T.u2) && !text.includes(T.a2) && !text.includes(T.u3) && !text.includes(d.turn), 'the transcript holds the messages up to the forked one');
      check((await cdp.evaluate(`document.body.innerText`)).includes('Forked into a new Conversation'), 'the Fork notice is shown');
      check(await cdp.evaluate(`document.activeElement === ${composer(d.id)}`), 'the composer takes focus after a Fork');
      await waitForSessionStatus(cdp, d.id, 'idle');
      await cdp.click(`document.querySelector('[data-session-pane="${d.id}"] [aria-label="Conversation history"]') ?? document.querySelector('[aria-label="Conversation history"]')`);
      await cdp.waitFor(`document.querySelectorAll('[role="dialog"] [data-conversation-file]').length === 2`, { timeoutMs: 15_000, label: 'history lists 2 Conversations' });
      const headerCurrent = await cdp.evaluate(`${DIALOG}.querySelector('[data-conversation-file] [aria-current="true"]')?.closest('li')?.dataset.conversationFile ?? null`);
      check(headerCurrent === currents[0]?.file, `the switcher marks the forked Conversation current (${headerCurrent})`);
      await shot('09-fork-switcher.png');
      await key('Escape', 27);
      const closed = await cdp.waitFor(`!${DIALOG}`, { timeoutMs: 3_000, label: 'switcher closed by Escape' }).then(() => true, () => false);
      if (!closed) {
        observations.push('Escape did not close the Conversation history dialog over CDP; the Close button did.');
        await cdp.click(`Array.from((${DIALOG}).querySelectorAll('button')).find((b) => /close/i.test(b.getAttribute('aria-label') ?? b.textContent))`);
        await cdp.waitFor(`!${DIALOG}`, { timeoutMs: 10_000, label: 'switcher closed by its Close button' });
      }
    });

    // --- E: busy state, then refusals. ---
    const e = await newSession('E');
    await openSession(e.id);
    await scenario('s5-busy', 'while the agent works Rewind, Fork and Edit are disabled with the reason, and Copy still works', async () => {
      await cdp.waitFor(`!!(${rowOf(e.id, T.u2)}) && !!(${rowOf(e.id, e.turn)})`, { timeoutMs: 20_000, label: 'turns in the transcript' });
      await hoverMessage(e.id, T.u2, 'rewind');
      await hoverMessage(e.id, T.a2, 'fork');
      const treeBefore = await ipcTree(e.id);
      const sent = await cdp.evaluate(`window.refract.chat.send(${JSON.stringify(e.id)}, 'HOLD while I work')`);
      if (!sent.ok) throw new Error(`chat.send failed: ${JSON.stringify(sent)}`);
      await waitForSessionStatus(cdp, e.id, 'working', { timeoutMs: 30_000 });
      await sleep(600);
      const conversationsBefore = (await ipcConversations(e.id)).length;
      await hoverMessage(e.id, T.u2, 'rewind');
      const bar = await readBar(e.id, T.u2);
      const entryBar = bar.filter((x) => ['edit', 'rewind', 'fork'].includes(x.id));
      check(entryBar.length === 3 && entryBar.every((x) => x.disabled === 'true'), `Edit, Rewind and Fork are aria-disabled while working (${JSON.stringify(entryBar.map((x) => [x.id, x.disabled]))})`);
      check(entryBar.every((x) => x.described === NOT_IDLE_REASON), `each disabled action's description is the not-idle reason (${JSON.stringify(entryBar.map((x) => x.described))})`);
      for (const action of ['edit', 'rewind', 'fork']) {
        const node = await axNode(cdp, actionOf(e.id, T.u2, action));
        check(node?.description === NOT_IDLE_REASON, `${action}: assistive technology reads the reason as the description (${JSON.stringify(node)})`);
      }
      check(bar.find((x) => x.id === 'copy')?.disabled !== 'true', 'Copy stays enabled while the agent works');
      await hoverRow(cdp, actionOf(e.id, T.u2, 'rewind'));
      await cdp.waitFor(`Array.from(document.querySelectorAll('[role="tooltip"], [data-slot="tooltip-content"]')).some((t) => t.textContent.includes(${JSON.stringify(NOT_IDLE_REASON)}))`, { timeoutMs: 10_000, label: 'tooltip shows the reason' });
      check(true, 'the tooltip of a disabled action shows the not-idle reason');
      await shot('10-busy-disabled-tooltip.png');
      await cdp.click(actionOf(e.id, T.u2, 'rewind'));
      await cdp.click(actionOf(e.id, T.u2, 'fork'));
      await cdp.click(actionOf(e.id, T.u2, 'edit'));
      await sleep(500);
      check(!(await cdp.evaluate(`!!(${ALERT})`)), 'clicking disabled Rewind or Edit opens no confirmation');
      check((await ipcConversations(e.id)).length === conversationsBefore, 'clicking disabled Fork created no Conversation');
      await hoverMessage(e.id, T.a2, 'fork');
      check((await readBar(e.id, T.a2)).find((x) => x.id === 'fork')?.disabled === 'true', 'the reply Fork is disabled too');
      await cdp.click(`(${rowOf(e.id, T.u2)}).querySelector('button[aria-label^="Cop"]')`);
      await cdp.waitFor(`document.body.textContent.includes('Message copied')`, { timeoutMs: 10_000, label: 'Message copied while working' });
      check(true, 'Copy still announces "Message copied" while the agent works');
      appendFileSync(callsFile, `${JSON.stringify({ __serve_settle__: true, __pid: e.pid })}\n`);
      await waitForSessionStatus(cdp, e.id, 'idle', { timeoutMs: 30_000 });
      await cdp.waitFor(`${actionOf(e.id, T.u2, 'rewind')}?.getAttribute('aria-disabled') !== 'true'`, { timeoutMs: 15_000, label: 'actions live again once idle' });
      check(treeBefore.entries.length > 0, 'the actions are live again once the Session is idle');
    });

    await scenario('s6-refusal', 'a Fork or Rewind the backend refuses shows its message next to the message and changes nothing', async () => {
      const conversations = await ipcConversations(e.id);
      const leafBefore = (await ipcTree(e.id)).leafId;
      writeFileSync(refusalsFile, '1');
      await hoverMessage(e.id, T.u2, 'fork');
      await cdp.click(actionOf(e.id, T.u2, 'fork'));
      await cdp.waitFor(`(${rowOf(e.id, T.u2)}).textContent.includes(${JSON.stringify(REFUSAL_TEXT)})`, { timeoutMs: 15_000, label: 'refusal message next to the message' });
      check(true, `a refused Fork shows "${REFUSAL_TEXT}" next to the message`);
      check((await ipcConversations(e.id)).length === conversations.length && (await ipcTree(e.id)).leafId === leafBefore, 'a refused Fork changed nothing');
      check(await cdp.evaluate(`!!(${rowOf(e.id, T.u2)}).querySelector('[role="alert"], [role="status"], [aria-live]')`), 'the failure sits in a live region so it is announced');
      await shot('11-refusal-fork.png');

      writeFileSync(refusalsFile, '1');
      await hoverMessage(e.id, T.u2, 'rewind');
      await cdp.click(actionOf(e.id, T.u2, 'rewind'));
      await cdp.waitFor(`!!(${ALERT})`, { timeoutMs: 10_000, label: 'Rewind confirmation' });
      await confirmRewind();
      await cdp.waitFor(`(${ALERT})?.innerText.includes(${JSON.stringify(REFUSAL_TEXT)})`, { timeoutMs: 15_000, label: 'refusal inside the confirmation' });
      check(true, 'a refused Rewind keeps the confirmation open and shows the message in it');
      check((await ipcTree(e.id)).leafId === leafBefore && (await cdp.evaluate(`!!(${rowOf(e.id, T.u2)})`)), 'a refused Rewind left the transcript and leaf alone');
      await shot('12-refusal-rewind.png');
      await cdp.click(`Array.from((${ALERT}).querySelectorAll('button')).find((el) => el.textContent.trim() === 'Cancel')`);
      await cdp.waitFor(`!(${ALERT})`, { timeoutMs: 10_000, label: 'confirmation cancelled' });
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
      for (const name of ['app.log', 'fake-omp-invocations.log']) {
        const from = path.join(runDir ?? '', 'exe', name);
        if (runDir && existsSync(from)) copyFileSync(from, path.join(EVIDENCE_DIR, name));
      }
      const dirty = spawnSync('git', ['-C', REPO_ROOT, 'status', '--porcelain'], { encoding: 'utf8', windowsHide: true }).stdout.split('\n').filter(Boolean);
      writeFileSync(path.join(EVIDENCE_DIR, 'report.json'), JSON.stringify({ gitHead: gitHead(REPO_ROOT), dirty, exeSha256: exeHash ?? null, realRegistryMtimeBefore, realRegistryMtimeAfter, results, observations, failures, screenshots: shots, passed }, null, 2));
    } catch (err) {
      console.warn(`${LOG}: could not write report.json: ${err.message}`);
    }
    if (runDir) await safeRmSync(runDir, LOG);
    for (const r of results) console.log(`${LOG}: ${r.verdict} ${r.name}${r.fail.length ? ` -- ${r.fail.join(' | ')}` : ''}`);
    console.log(`${LOG}: ${failures.length === 0 ? 'ALL PASS' : `${failures.length} FAILURE(S)`} (${passed} checks passed); evidence in ${EVIDENCE_DIR}`);
    if (failures.length > 0) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`${LOG}: unhandled error:`, err?.stack ?? err);
  process.exitCode = 1;
});

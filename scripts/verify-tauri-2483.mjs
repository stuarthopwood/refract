#!/usr/bin/env node
// Live CDP check for #2483 (FR-911..FR-917): a Session row's History popover and its muted Conversation delete icon. A fake omp plays the agent.
// Usage: REFRACT_2483_ROOT=<%TEMP%\scratch\2483-live> REFRACT_2483_EXE=<private exe copy> node scripts/verify-tauri-2483.mjs
// Writes shots to <ROOT>\shots and <ROOT>\report.json; the scratch usage.db files are deleted by literal path at the end.
import { mkdirSync, writeFileSync, writeFileSync as put, readdirSync, existsSync, unlinkSync, realpathSync } from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep, resolveCssVarColor } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate, pressKey } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2483_ROOT;
const EXE = process.env.REFRACT_2483_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2483_ROOT and REFRACT_2483_EXE');
// Scratch only: the run deletes files under ROOT, so it must sit strictly inside %TEMP%\scratch (lexical check, then realpath for junctions).
const sameCase = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const strictlyUnder = (child, base) => child.startsWith(base) && child !== base;
const scratchDir = path.resolve(os.tmpdir(), 'scratch');
const refuse = () => new Error(`REFRACT_2483_ROOT must be a folder under ${scratchDir}`);
if (!strictlyUnder(sameCase(path.resolve(ROOT) + path.sep), sameCase(scratchDir + path.sep))) throw refuse();
mkdirSync(ROOT, { recursive: true });
if (!strictlyUnder(sameCase(realpathSync(ROOT) + path.sep), sameCase(realpathSync(scratchDir) + path.sep))) throw refuse();
const SHOTS = path.join(ROOT, 'shots');
const DATA_DIR = path.join(ROOT, 'data');
const SERVE_DIR = path.join(ROOT, 'serve');
const USAGE_FILES = [path.join(DATA_DIR, 'usage.db'), path.join(DATA_DIR, 'usage.db-wal'), path.join(DATA_DIR, 'usage.db-shm')];
for (const d of ['data', 'import', 'shim', 'launcher', 'repo', 'shots', 'serve']) mkdirSync(path.join(ROOT, d), { recursive: true });

async function removeWhenReleased(file) {
  for (let attempt = 0; attempt < 40 && existsSync(file); attempt++) {
    try {
      unlinkSync(file);
    } catch (err) {
      if (err.code !== 'EBUSY') throw err;
      await sleep(500);
    }
  }
}

const results = [];
const failures = [];
const check = (ok, what, detail, width = null) => {
  results.push({ ok, what, width, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}${width ? ` @${width}` : ''}: ${what}${ok ? '' : ` ${JSON.stringify(detail)}`}`);
  if (!ok) failures.push(`${what}${width ? ` @${width}` : ''}: ${JSON.stringify(detail)}`);
};

const WIDTHS = [240, 320, 390];
const KEY = { tab: [9, 'Tab', 'Tab'], enter: [13, 'Enter', 'Enter'], escape: [27, 'Escape', 'Escape'] };
const press = (cdp, k) => pressKey(cdp, ...k);
const POPOVER = `document.querySelector('[data-slot="popover-content"]')`;
const sessionLi = (id) => `document.querySelector('[data-session-open="${id}"]')?.closest('li')`;
const historyButton = (id) => `Array.from((${sessionLi(id)})?.querySelectorAll('button') ?? []).find((b) => (b.getAttribute('aria-label') ?? '').startsWith('Conversations ('))`;
const ellipsisButton = (id) => `Array.from((${sessionLi(id)})?.querySelectorAll('button') ?? []).find((b) => (b.getAttribute('aria-label') ?? '').startsWith('More actions for'))`;
const entry = (n) => `(${POPOVER})?.querySelector('[data-conversation-file*="_seed-0${n}.jsonl"]')`;
const SEED_MS = Date.UTC(2026, 0, 1);
const stamp = (ms) => new Date(ms).toISOString().replace(/[:.]/g, '-');

/** Writes an older Conversation file with a user message so Refract lists it. */
function seedConversation(dir, ordinal) {
  const id = `seed-0${ordinal}`;
  const file = path.join(dir, `${stamp(SEED_MS + ordinal * 60_000)}_${id}.jsonl`);
  const message = { role: 'user', content: [{ type: 'text', text: `Seeded Conversation ${ordinal}` }], timestamp: 0 };
  put(file, `${JSON.stringify({ type: 'title', title: `Seed ${ordinal}` })}\n${JSON.stringify({ type: 'message', message })}\n`);
  return file;
}

async function main() {
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2483');
  const repoName = path.basename(repoDir);
  const shimDir = path.join(ROOT, 'shim');
  buildOmpShim(shimDir);
  const launcherExe = buildLauncher(path.join(ROOT, 'launcher'));
  const head = gitHead(REPO_ROOT);
  const realHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  check(head === realHead, 'recorded gitHead equals git rev-parse HEAD', { head, realHead });
  const exeSha = sha256OfFile(EXE);
  let app;
  const layout = {};
  try {
    const port = await getFreePort();
    app = await launchBuiltExeWithEnv(launcherExe, EXE, {
      port,
      dataDir: DATA_DIR,
      importSourceDir: path.join(ROOT, 'import'),
      pathPrepend: shimDir,
      logFile: path.join(ROOT, 'app.log'),
      extraEnv: {
        REFRACT_OMP_SESSIONS_DIR: SERVE_DIR,
        REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
        REFRACT_FAKE_OMP_NODE: process.execPath,
        REFRACT_FAKE_OMP_SCENARIO: 'conversations-1861',
        REFRACT_FAKE_OMP_SERVE_ROOT: SERVE_DIR,
        REFRACT_FAKE_OMP_DEBUG_LOG: path.join(ROOT, 'fake-omp-invocations.log')
      }
    });
    const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
    assertExeMatchesProcess(app.targetPid, EXE, exeSha);
    check(true, `launched exe ${EXE} sha256 ${exeSha}`, null);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    const shot = (name) => cdp.screenshot(path.join(SHOTS, name));
    const ipc = async (id) => {
      const r = await cdp.evaluate(`window.refract.conversations.list(${JSON.stringify(id)})`);
      if (!r.ok) throw new Error(`conversations.list failed: ${JSON.stringify(r)}`);
      return r.value;
    };
    const expanded = (id) => cdp.evaluate(`(${historyButton(id)})?.getAttribute('aria-expanded') ?? null`);
    const focusInPopover = () => cdp.evaluate(`(${POPOVER})?.contains(document.activeElement) === true`);
    const focusOnHistory = (id) => cdp.evaluate(`document.activeElement === (${historyButton(id)})`);
    const newSession = async (message) => {
      const before = (await cdp.evaluate(`window.refract.sessions.list().then((r) => r.value.map((s) => s.id))`)) ?? [];
      await createSessionViaQuickCreate(cdp, repoName);
      const found = await latestSessionIdAndName(cdp, repoName, before);
      await waitForSessionStatus(cdp, found.id, 'idle');
      if (message) {
        const sent = await cdp.evaluate(`window.refract.chat.send(${JSON.stringify(found.id)}, ${JSON.stringify(message)})`);
        if (!sent.ok) throw new Error(`chat.send failed: ${JSON.stringify(sent)}`);
        await cdp.waitFor(`window.refract.sessions.list().then((r) => r.ok && r.value.some((s) => s.id === ${JSON.stringify(found.id)} && s.sessionDir && s.currentConversation))`, { timeoutMs: 30_000, label: 'Session has a Conversation' });
        await waitForSessionStatus(cdp, found.id, 'idle');
      }
      const row = await cdp.evaluate(`window.refract.sessions.list().then((r) => r.value.find((s) => s.id === ${JSON.stringify(found.id)}))`);
      return { id: found.id, sessionDir: row.sessionDir };
    };

    await addRepository(cdp, repoDir);
    const empty = await newSession(null);
    const a = await newSession('First message of A');
    for (let i = 1; i <= 6; i++) seedConversation(a.sessionDir, i);
    await cdp.waitFor(`window.refract.conversations.list(${JSON.stringify(a.id)}).then((r) => r.ok && r.value.length === 7)`, { timeoutMs: 20_000, label: '7 Conversations listed' });

    // Story-only marker: the History button, by accessible name, must exist before anything else is judged.
    const marker = await cdp.waitFor(`(${historyButton(a.id)})?.getAttribute('aria-label') ?? false`, { timeoutMs: 30_000, label: 'History button "Conversations (7)"' }).catch(() => null);
    check(marker === 'Conversations (7)', 'story marker: the History button is named "Conversations (7)"', marker);
    if (marker !== 'Conversations (7)') throw new Error('History button missing: this build does not carry #2483');
    check((await cdp.evaluate(`!(${sessionLi(a.id)})?.querySelector('[aria-label^="Show conversations for"], [role="group"]')`)) === true, 'the row renders no inline Conversations line, chevron or group');

    // The accessible name as the browser computes it (not textContent).
    const axName = async (finder) => {
      const evald = await cdp.send('Runtime.evaluate', { expression: finder, returnByValue: false });
      const objectId = evald?.result?.objectId;
      if (!objectId) return null;
      const tree = await cdp.send('Accessibility.getPartialAXTree', { objectId, fetchRelatives: false });
      return tree?.nodes?.[0]?.name?.value ?? null;
    };
    check((await axName(historyButton(a.id))) === 'Conversations (7)', 'AX tree name of the History button is "Conversations (7)"', await axName(historyButton(a.id)));
    check((await cdp.evaluate(`(${historyButton(a.id)}).getAttribute('aria-haspopup')`)) === 'dialog', 'the History button has aria-haspopup="dialog"');

    // 1. Mouse open: aria-expanded, focus inside, Escape returns focus.
    await cdp.click(historyButton(a.id));
    await cdp.waitFor(`(${POPOVER})?.querySelectorAll('[data-conversation-file]').length > 0`, { timeoutMs: 20_000, label: 'popover by mouse' });
    check((await expanded(a.id)) === 'true', 'mouse: aria-expanded is true once opened');
    await cdp.waitFor(`(${POPOVER})?.contains(document.activeElement) === true`, { timeoutMs: 5000, label: 'focus in popover' }).catch(() => {});
    check(await focusInPopover(), 'mouse: focus is inside the popover');
    await shot('01-open-mouse.png');
    await press(cdp, KEY.escape);
    await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 10_000, label: 'popover closed by Escape' }).catch(() => {});
    check((await cdp.evaluate(`!(${POPOVER})`)) && (await expanded(a.id)) === 'false', 'mouse: Escape closes the popover (aria-expanded false)');
    check(await focusOnHistory(a.id), 'mouse: Escape returns focus to the History button');

    // 2. Keyboard open: Tab from the row's open button to the History button, then Enter.
    await cdp.evaluate(`document.querySelector('[data-session-open="${a.id}"]').focus()`);
    let reached = false;
    for (let i = 0; i < 8 && !reached; i++) {
      await press(cdp, KEY.tab);
      reached = await focusOnHistory(a.id);
    }
    check(reached, 'keyboard: Tab from the Session open button reaches the History button');
    await press(cdp, KEY.enter);
    await cdp.waitFor(`(${POPOVER})?.querySelectorAll('[data-conversation-file]').length > 0`, { timeoutMs: 20_000, label: 'popover by Enter' }).catch(() => {});
    check((await expanded(a.id)) === 'true', 'keyboard: Enter opens the popover (aria-expanded true)');
    await cdp.waitFor(`(${POPOVER})?.contains(document.activeElement) === true`, { timeoutMs: 5000, label: 'focus in popover' }).catch(() => {});
    check(await focusInPopover(), 'keyboard: focus is inside the popover');
    await press(cdp, KEY.escape);
    await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 10_000, label: 'closed' }).catch(() => {});
    check(await focusOnHistory(a.id), 'keyboard: Escape returns focus to the History button');

    // 3. Delete icon colour: muted at rest, destructive on focus-visible (reached by Tab).
    await cdp.click(historyButton(a.id));
    await cdp.waitFor(`!!(${entry(3)})`, { timeoutMs: 20_000, label: 'seed-03 entry' }).catch(() => {});
    const del = `(${entry(3)})?.querySelector('button[aria-label^="Delete "]')`;
    const colour = (finder) => cdp.evaluate(`getComputedStyle(${finder}).color`);
    const muted = await resolveCssVarColor(cdp, '--muted-foreground', 'color');
    const destructive = await resolveCssVarColor(cdp, '--destructive', 'color');
    check(!!muted && !!destructive && muted !== destructive, 'muted and destructive tokens resolve to different colours', { muted, destructive });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
    const rest = await colour(del);
    check(rest === muted, 'delete icon colour at rest is --muted-foreground', { rest, muted });
    await cdp.evaluate(`(${entry(3)})?.querySelector('button').focus()`);
    await press(cdp, KEY.tab);
    check((await cdp.evaluate(`document.activeElement === (${del})`)) === true, 'Tab from the entry reaches its delete button');
    const focused = await colour(del);
    check(focused === destructive, 'delete icon colour on focus-visible is --destructive', { focused, destructive });
    await shot('02-delete-focus-visible.png');

    // 4. Delete a non-current entry: the popover stays open and focus lands on a surviving row or the History button.
    await cdp.click(del);
    const alert = `document.querySelector('[data-slot="alert-dialog-content"]')`;
    await cdp.waitFor(`!!(${alert})`, { timeoutMs: 20_000, label: 'delete confirmation' });
    await cdp.click(`Array.from(document.querySelectorAll('[data-slot="alert-dialog-action"]')).find((el) => el.textContent.trim() === 'Delete')`);
    await cdp.waitFor(`!(${entry(3)}) && !(${alert})`, { timeoutMs: 30_000, label: 'entry deleted' }).catch(() => {});
    check((await cdp.evaluate(`!(${entry(3)})`)) === true, 'the deleted entry left the popover');
    check((await expanded(a.id)) === 'true', 'the popover stays open after the delete');
    check((await cdp.evaluate(`(() => { const p = ${POPOVER}; const el = document.activeElement; return !!p && p.contains(el) && el !== p; })()`)) === true, 'focus moved to another control inside the popover after the delete');
    await shot('03-after-delete.png');

    // 5. Select a non-current Conversation: it becomes current and the popover closes.
    const target = (await ipc(a.id)).find((c) => !c.isCurrent && c.file.includes('_seed-06.jsonl'));
    await cdp.click(`(${entry(6)})?.querySelector('button')`);
    await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 30_000, label: 'popover closes after the switch' }).catch(() => {});
    check((await cdp.evaluate(`!(${POPOVER})`)) === true, 'selecting a Conversation closes the popover');
    const switched = await cdp.waitFor(`window.refract.conversations.list(${JSON.stringify(a.id)}).then((r) => r.ok && r.value.some((c) => c.isCurrent && c.file === ${JSON.stringify(target?.file ?? '')}))`, { timeoutMs: 30_000, label: 'seed-06 current' }).catch(() => false);
    check(!!target && !!switched, 'selecting seed-06 makes it the current Conversation (IPC)', target);

    // 6. A Session with no Conversation: "Conversations (0)" and only New conversation.
    check((await ipc(empty.id)).length === 0, 'the empty Session really has no Conversation (IPC)');
    const zero = await cdp.waitFor(`(${historyButton(empty.id)})?.getAttribute('aria-label') ?? false`, { timeoutMs: 20_000, label: 'zero History button' }).catch(() => null);
    check(zero === 'Conversations (0)', 'the empty Session shows the History button "Conversations (0)"', zero);
    check((await axName(historyButton(empty.id))) === 'Conversations (0)', 'AX tree name of the empty Session History button is "Conversations (0)"');
    if (zero) {
      await cdp.click(historyButton(empty.id));
      await cdp.waitFor(`!!(${POPOVER})`, { timeoutMs: 10_000, label: 'zero popover' });
      const body = await cdp.evaluate(`(() => { const p = ${POPOVER}; return { rows: p.querySelectorAll('[data-conversation-file]').length, buttons: Array.from(p.querySelectorAll('button')).map((b) => (b.getAttribute('aria-label') ?? b.textContent).trim()) }; })()`);
      check(body.rows === 0 && body.buttons.length === 1 && body.buttons[0].startsWith('New conversation'), 'the zero popover holds only New conversation', body);
      await shot('04-zero-popover.png');
      await press(cdp, KEY.escape);
      await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 10_000, label: 'zero closed' }).catch(() => {});
    }

    // 7. Layout at 240, 320 and 390 px: History immediately before the ellipsis on one line, only the name truncates.
    const listWidth = () => cdp.evaluate(`Math.round(${sessionLi(a.id)}.getBoundingClientRect().width)`);
    const dragTo = async (target) => {
      for (let attempt = 0; attempt < 4 && Math.abs((await listWidth()) - target) > 3; attempt++) {
        const delta = target - (await listWidth());
        const from = await cdp.waitFor(`(() => { const el = document.querySelector('[aria-label="Resize session list"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`, { timeoutMs: 10_000, label: 'resize handle' });
        const mouse = (type, p, extra = {}) => cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', ...extra });
        await mouse('mouseMoved', from);
        await mouse('mousePressed', from, { buttons: 1, clickCount: 1 });
        for (let i = 1; i <= 10; i++) await mouse('mouseMoved', { x: from.x + (delta * i) / 10, y: from.y }, { buttons: 1 });
        await mouse('mouseReleased', { x: from.x + delta, y: from.y }, { buttons: 0, clickCount: 1 });
        await sleep(500);
      }
    };
    for (const width of WIDTHS) {
      await dragTo(width);
      const actual = await listWidth();
      check(Math.abs(actual - width) <= 6, `the session list is about ${width}px wide`, actual, width);
      const rowCentre = await cdp.evaluate(`(() => { const r = ${sessionLi(a.id)}.getBoundingClientRect(); return { x: r.x + r.width / 3, y: r.y + 16 }; })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rowCentre.x, y: rowCentre.y });
      await sleep(300);
      const m = await cdp.evaluate(`(() => {
        const li = ${sessionLi(a.id)}, h = ${historyButton(a.id)}, e = ${ellipsisButton(a.id)};
        const name = li.querySelector('.session-open-button > span:first-child span.truncate');
        if (!h || !e || !name) return { missing: { history: !h, ellipsis: !e, name: !name } };
        const lr = li.getBoundingClientRect(), hr = h.getBoundingClientRect(), er = e.getBoundingClientRect(), nr = name.getBoundingClientRect();
        return { hr: [hr.left, hr.right, hr.top, hr.bottom], er: [er.left, er.right, er.top, er.bottom], nameRight: nr.right, nameTruncated: name.scrollWidth > name.clientWidth + 1,
          historyVisible: hr.width > 0 && hr.left >= lr.left && hr.right <= lr.right + 1, oneLine: Math.abs((hr.top + hr.bottom) / 2 - (er.top + er.bottom) / 2) <= 2,
          historyBeforeEllipsis: hr.right <= er.left + 1 && er.left - hr.right <= 12, nameClear: nr.right <= hr.left + 1, rowScrollsSideways: li.scrollWidth > li.clientWidth + 1 };
      })()`);
      layout[width] = m;
      check(!m.missing, 'History, ellipsis and the name are all present', m, width);
      if (m.missing) continue;
      check(m.historyVisible, 'the History icon is visible inside the row', m, width);
      check(m.oneLine, 'the History icon and the ellipsis sit on one line', m, width);
      check(m.historyBeforeEllipsis, 'the History icon is immediately before the ellipsis', m, width);
      check(m.nameClear && !m.rowScrollsSideways, 'only the name truncates: it ends before the History icon and the row does not scroll sideways', m, width);
      await shot(`layout-w${width}.png`);
    }
    cdp.close();
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    console.log(`exception: ${err?.stack ?? err}`);
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    for (const file of USAGE_FILES) await removeWhenReleased(file);
    if (results.length < 20) failures.push(`only ${results.length} checks ran`);
    const verdict = failures.length ? 'FAILED' : 'PASSED';
    writeFileSync(path.join(ROOT, 'report.json'), JSON.stringify({ verdict, gitHead: head, exePath: EXE, exeSha256: exeSha, failures, layout, dataFiles: existsSync(DATA_DIR) ? readdirSync(DATA_DIR) : [], results }, null, 2));
    console.log(`\nverify-2483: ${verdict}`);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

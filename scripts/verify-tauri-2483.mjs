#!/usr/bin/env node
// Live CDP check for #2483 (FR-911..FR-917): a Session row's History popover and its muted Conversation delete icon. A fake omp plays the agent.
// Usage: REFRACT_2483_ROOT=<%TEMP%\scratch\2483-live> REFRACT_2483_EXE=<private exe copy> node scripts/verify-tauri-2483.mjs
// Writes shots to <ROOT>\shots and <ROOT>\report.json; the scratch usage.db files are deleted by literal path at the end.
// Optional REFRACT_2483_EVIDENCE=<absolute folder under %TEMP%\scratch>: the shots and report.json are copied there before the run ends, so they outlive <ROOT>.
import { mkdirSync, writeFileSync, writeFileSync as put, readdirSync, existsSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep, resolveCssVarColor } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { observations, notCovered, observe, skipCheck } from './verify-tauri-2483-notes.mjs';
import { runLayoutChecks } from './verify-tauri-2483-layout.mjs';
import { assertUnderScratch, prepareEvidenceDir, copyEvidence, hitProbeExpression, toastHitProbeExpression, diagnoseNewConversation } from './verify-tauri-2483-probes.mjs';
import { addRepository, createSessionDecliningTrustIfAsked, hoverRow, pressKey, rightClick } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2483_ROOT;
const EXE = process.env.REFRACT_2483_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2483_ROOT and REFRACT_2483_EXE');
// Scratch only: the run deletes files under ROOT, so it must sit strictly inside %TEMP%\scratch.
assertUnderScratch(ROOT, 'REFRACT_2483_ROOT');
mkdirSync(ROOT, { recursive: true });
const EVIDENCE = prepareEvidenceDir(process.env.REFRACT_2483_EVIDENCE);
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
const STATUS_SLOT = `Array.from(document.querySelectorAll('[data-slot="popover-content"] [role="status"]')).map((el) => el.textContent.trim()).filter(Boolean).join(' | ')`;
const TOAST_CLOSE = `document.querySelector('[data-sonner-toast] [data-close-button]')`;
const POPOVER = `document.querySelector('[data-slot="popover-content"]')`;
const sessionLi = (id) => `document.querySelector('[data-session-open="${id}"]')?.closest('li')`;
const historyButton = (id) => `Array.from((${sessionLi(id)})?.querySelectorAll('button') ?? []).find((b) => /^Conversations( \\(\\d+\\))?$/.test(b.getAttribute('aria-label') ?? ''))`;
const ellipsisButton = (id) => `Array.from((${sessionLi(id)})?.querySelectorAll('button') ?? []).find((b) => (b.getAttribute('aria-label') ?? '').startsWith('More actions for'))`;
const entry = (n) => `(${POPOVER})?.querySelector('[data-conversation-file*="_seed-0${n}.jsonl"]')`;
const SEED_MS = Date.UTC(2026, 0, 1);
const stamp = (ms) => new Date(ms).toISOString().replace(/[:.]/g, '-');

// Every section must have run to the end; a skipped one fails the verdict instead of passing by omission.
const SECTIONS = ['mouse', 'keyboard', 'show-all', 'row-keys', 'tab-loop', 'context-menu', 'height', 'colour', 'delete-focus', 'select', 'row-menu', 'zero', 'only-deletable', 'working-reason', 'delete-icon-keys', 'fast-delete', 'inflight-delete', 'refusal-focus', 'failure-toast', 'count-label', 'session-removal', 'layout'];
const ran = new Set();
const mark = (name) => ran.add(name);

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
      // The blur closes a tooltip whose exit animation keeps it hit-testable over the "+" for a moment, so the press must wait for it to unmount.
      await cdp.evaluate(`(() => { document.activeElement?.blur?.(); for (const el of document.querySelectorAll('[data-slot="scroll-area-viewport"]')) el.scrollTop = 0; if (!window.__ev) { window.__ev = []; for (const t of ['pointerdown', 'click']) document.addEventListener(t, (e) => window.__ev.push([t, e.target?.tagName, e.target?.getAttribute?.('aria-label')]), true); } window.__ev.length = 0; })()`);
      const quickCreate = `Array.from(document.querySelectorAll('[data-repository-id]')).find((el) => el.textContent.includes(${JSON.stringify(repoName)}))?.querySelector('[data-quick-create-session]')`;
      await cdp.waitFor(`(() => { const q = ${quickCreate}; if (!q) return false; q.scrollIntoView({ block: 'nearest' }); const r = q.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === q; })()`, { timeoutMs: 10_000, label: 'the "+" is the topmost element at its centre' });
      await createSessionDecliningTrustIfAsked(cdp, repoName);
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
    // The count is read lazily on the first hover or focus of the row, so a real pointer arms it before the name is judged.
    await hoverRow(cdp, historyButton(a.id));
    const marker = await cdp.waitFor(`(() => { const l = (${historyButton(a.id)})?.getAttribute('aria-label') ?? ''; return /\\(\\d+\\)$/.test(l) ? l : false; })()`, { timeoutMs: 30_000, label: 'History button "Conversations (7)"' }).catch(() => null);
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
    mark('mouse');

    // 2. Keyboard open: Tab from the row's open button to the History button, then Enter.
    await cdp.evaluate(`document.querySelector('[data-session-open="${a.id}"]').focus()`);
    let reached = false;
    for (let i = 0; i < 8 && !reached; i++) {
      await press(cdp, KEY.tab);
      reached = await focusOnHistory(a.id);
    }
    check(reached, 'keyboard: Tab from the Session open button reaches the History button');
    await pressKey(cdp, 13, 'Enter', 'Enter', 0, '\r');
    await cdp.waitFor(`(${POPOVER})?.querySelectorAll('[data-conversation-file]').length > 0`, { timeoutMs: 20_000, label: 'popover by Enter' }).catch(() => {});
    check((await expanded(a.id)) === 'true', 'keyboard: Enter opens the popover (aria-expanded true)');
    await cdp.waitFor(`(${POPOVER})?.contains(document.activeElement) === true`, { timeoutMs: 5000, label: 'focus in popover' }).catch(() => {});
    check(await focusInPopover(), 'keyboard: focus is inside the popover');
    await press(cdp, KEY.escape);
    await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 10_000, label: 'closed' }).catch(() => {});
    check(await focusOnHistory(a.id), 'keyboard: Escape returns focus to the History button');
    mark('keyboard');

    // 3. Delete icon colour: muted at rest, destructive on focus-visible (reached by Tab).
    await cdp.click(historyButton(a.id));
    await cdp.waitFor(`!!(${entry(3)})`, { timeoutMs: 20_000, label: 'seed-03 entry' }).catch(() => {});

    // 3a. Show all, row keys, the modal's Tab loop, right-click and the height cap, all in the popover opened above.
    const ROW_BUTTONS = `Array.from((${POPOVER})?.querySelectorAll('[data-conversation-file] [data-choice-item]') ?? [])`;
    const ACTIVE_FILE = `(document.activeElement?.closest('[data-conversation-file]')?.getAttribute('data-conversation-file') ?? null)`;
    const DESCRIBE_ACTIVE = `(() => { const a = document.activeElement; return a ? { body: a === document.body, tag: a.tagName, label: a.getAttribute('aria-label'), file: a.closest('[data-conversation-file]')?.getAttribute('data-conversation-file') ?? null, sessionOpen: a.getAttribute('data-session-open') } : null; })()`;
    // Dispatches a real right-click and reports what a capture-phase window listener saw, read after the dispatch finished.
    const rightClickProbed = async (finder, containerFinder) => {
      await cdp.evaluate(`(() => { window.__ctxEvent = null; if (window.__ctxSpy) window.removeEventListener('contextmenu', window.__ctxSpy, true); window.__ctxSpy = (e) => { window.__ctxEvent = e; }; window.addEventListener('contextmenu', window.__ctxSpy, true); })()`);
      await rightClick(cdp, finder);
      await sleep(500);
      return cdp.evaluate(`({ seen: !!window.__ctxEvent, defaultPrevented: window.__ctxEvent ? window.__ctxEvent.defaultPrevented : null, insideContainer: !!(${containerFinder})?.contains(window.__ctxEvent?.target ?? null), menu: !!document.querySelector('[role="menu"]') })`);
    };
    const popoverButton = (prefix) => `Array.from((${POPOVER})?.querySelectorAll('button') ?? []).find((b) => b.textContent.trim().startsWith(${JSON.stringify(prefix)}))`;
    const rowFiles = () => cdp.evaluate(`${ROW_BUTTONS}.map((b) => b.closest('[data-conversation-file]').getAttribute('data-conversation-file'))`);
    await cdp.waitFor(`${ROW_BUTTONS}.length === 5`, { timeoutMs: 20_000, label: '5 capped rows' }).catch(() => {});
    const capped = await rowFiles();
    check(capped.length === 5, 'seven Conversations show 5 rows before Show all', capped);
    check((await cdp.evaluate(`(${popoverButton('Show all')})?.textContent.trim() ?? null`)) === 'Show all (7)', 'the popover offers "Show all (7)"');
    await cdp.click(popoverButton('Show all'));
    await cdp.waitFor(`${ROW_BUTTONS}.length === 7`, { timeoutMs: 10_000, label: '7 rows after Show all' }).catch(() => {});
    const all = await rowFiles();
    const revealedFocus = await cdp.evaluate(ACTIVE_FILE);
    check(all.length === 7 && !!revealedFocus && !capped.includes(revealedFocus), 'Show all reveals 7 rows inline and focus lands on a newly revealed row', { all, revealedFocus });
    check((await expanded(a.id)) === 'true' && (await focusInPopover()), 'the popover stays open with focus inside after Show all');
    mark('show-all');

    await cdp.evaluate(`${ROW_BUTTONS}[0].focus()`);
    const KEY_STEPS = [
      ['ArrowDown', [40, 'ArrowDown', 'ArrowDown'], 1],
      ['ArrowDown', [40, 'ArrowDown', 'ArrowDown'], 2],
      ['ArrowUp', [38, 'ArrowUp', 'ArrowUp'], 1],
      ['End', [35, 'End', 'End'], 6],
      ['Home', [36, 'Home', 'Home'], 0]
    ];
    for (const [name, key, index] of KEY_STEPS) {
      await press(cdp, key);
      const landed = await cdp.evaluate(ACTIVE_FILE);
      check(landed === all[index], `${name} moves focus to row ${index + 1} of 7`, { landed, expected: all[index] });
    }
    mark('row-keys');

    const TABBABLE = `Array.from((${POPOVER})?.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])') ?? [])`;
    const tabbableCount = await cdp.evaluate(`(() => { const t = ${TABBABLE}; t[t.length - 1]?.focus(); return t.length; })()`);
    check(tabbableCount > 1, 'the popover has several tabbable controls', tabbableCount);
    await press(cdp, KEY.tab);
    check((await focusInPopover()) && (await cdp.evaluate('document.activeElement !== document.body')), 'modal: Tab from the last control stays inside the popover');
    await cdp.evaluate(`(() => { const t = ${TABBABLE}; t[0]?.focus(); })()`);
    await pressKey(cdp, 9, 'Tab', 'Tab', 8);
    check((await focusInPopover()) && (await cdp.evaluate('document.activeElement !== document.body')), 'modal: Shift+Tab from the first control stays inside the popover');
    mark('tab-loop');

    const popoverCtx = await rightClickProbed(`(${entry(2)})?.querySelector('[data-choice-item]')`, POPOVER);
    if (popoverCtx.menu) await press(cdp, KEY.escape);
    check(popoverCtx.seen && popoverCtx.insideContainer && !popoverCtx.menu && popoverCtx.defaultPrevented === false, 'a right-click inside the popover opens no [role=menu] and its contextmenu event is not default-prevented', popoverCtx);
    check((await expanded(a.id)) === 'true', 'the popover is still open after the right-click');
    mark('context-menu');

    const cap = await cdp.evaluate(`(() => { const s = getComputedStyle(${POPOVER}); return { maxHeight: s.maxHeight, overflowY: s.overflowY, inner: innerHeight }; })()`);
    check(cap.maxHeight !== 'none' && parseFloat(cap.maxHeight) <= cap.inner && /^(auto|scroll)$/.test(cap.overflowY), 'the popover panel height is capped by max-height and its overflow-y is auto or scroll', cap);
    try {
      const viewWidth = await cdp.evaluate('innerWidth');
      const setHeight = async (h) => {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewWidth, height: h, deviceScaleFactor: 1, mobile: false });
        await sleep(600);
      };
      if (await cdp.evaluate(`!!(${POPOVER})`)) {
        await press(cdp, KEY.escape);
        await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 10_000, label: 'closed before reopening in the short window' });
      }
      await setHeight(520);
      // 520px: below that the sidebar Session list collapses to 0 height and the History trigger is unreachable (#2833).
      // Probe before and after the row hover: a trigger that only reveals on hover is a script step, a cover that survives the hover is an app defect.
      const probeReach = () => cdp.evaluate(hitProbeExpression(historyButton(a.id), POPOVER));
      const reachBefore = await probeReach();
      await hoverRow(cdp, historyButton(a.id));
      await sleep(400);
      const reach = await probeReach();
      if (reach) reach.before = reachBefore;
      check(!!reach && reach.inside && reach.hittable, 'in the 520px window the History trigger is in the viewport and hit-testable after a row hover', reach);
      if (reach?.inside && reach.hittable) {
        // Radix measures the room when the panel opens, so the real case is a panel opened fresh in the short window, by hover plus click.
        await hoverRow(cdp, historyButton(a.id));
        await cdp.click(historyButton(a.id));
        await cdp.waitFor(`(${POPOVER})?.querySelectorAll('[data-conversation-file]').length > 0`, { timeoutMs: 20_000, label: 'popover opened fresh in the short window' });
        await sleep(400);
        const short = await cdp.evaluate(`(() => { const p = ${POPOVER}; const s = getComputedStyle(p); p.scrollTop = 40; return { overflowY: s.overflowY, maxHeight: s.maxHeight, scrollHeight: p.scrollHeight, clientHeight: p.clientHeight, scrollTopAfter: p.scrollTop, bottom: p.getBoundingClientRect().bottom, inner: innerHeight, side: p.getAttribute('data-side') }; })()`);
        check(/^(auto|scroll)$/.test(short.overflowY) && short.scrollHeight > short.clientHeight + 1 && short.scrollTopAfter > 0 && short.bottom <= short.inner + 1, 'in the 520px window the panel stays inside the window and itself scrolls (scrollHeight > clientHeight, scrollTop moves)', short);
        await shot('03a-short-window.png');
      }
    } catch (err) {
      check(false, 'the short-window scroll check ran', String(err));
    } finally {
      await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await sleep(400);
    }
    // The fresh open in the short window reset the 5-row cap; the delete step below plans its next row from all 7 rows.
    if (await cdp.evaluate(`!!(${popoverButton('Show all')})`)) {
      await cdp.click(popoverButton('Show all'));
      await cdp.waitFor(`${ROW_BUTTONS}.length === 7`, { timeoutMs: 10_000, label: '7 rows after Show all in the reopened popover' }).catch(() => {});
    }
    mark('height');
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
    await cdp.waitFor(`getComputedStyle(${del}).color === ${JSON.stringify(destructive)}`, { timeoutMs: 3000, label: 'delete icon colour transition settled' }).catch(() => {});
    const focused = await colour(del);
    check(focused === destructive, 'delete icon colour on focus-visible is --destructive', { focused, destructive });
    await shot('02-delete-focus-visible.png');
    mark('colour');

    // 4. Delete a non-current entry: the popover stays open, focus lands on the exact next row, and the History name follows the count.
    const newestFirst = (list) => [...list].sort((x, y) => y.createdAt.localeCompare(x.createdAt)).map((c) => c.file);
    const orderBefore = newestFirst(await ipc(a.id));
    const victimAt = orderBefore.findIndex((f) => f.includes('_seed-03.jsonl'));
    const expectedNext = victimAt === -1 ? null : (orderBefore[victimAt + 1] ?? orderBefore[victimAt - 1] ?? null);
    const alert = `document.querySelector('[data-slot="alert-dialog-content"]')`;
    const confirmDelete = async (gone) => {
      await cdp.waitFor(`!!(${alert})`, { timeoutMs: 20_000, label: 'delete confirmation' });
      await cdp.click(`Array.from(document.querySelectorAll('[data-slot="alert-dialog-action"]')).find((el) => el.textContent.trim() === 'Delete')`);
      await cdp.waitFor(`!(${gone}) && !(${alert})`, { timeoutMs: 30_000, label: 'entry deleted' }).catch(() => {});
    };
    await cdp.click(del);
    await cdp.waitFor(`!!(${alert})`, { timeoutMs: 20_000, label: 'delete confirmation before the right-click' });
    const dialogCtx = await rightClickProbed(alert, alert);
    if (dialogCtx.menu) await press(cdp, KEY.escape);
    check(dialogCtx.seen && dialogCtx.insideContainer && !dialogCtx.menu && dialogCtx.defaultPrevented === false, 'a right-click inside the delete confirmation opens no [role=menu] and its contextmenu event is not default-prevented', dialogCtx);
    check(!!(await cdp.evaluate(`!!(${alert})`)), 'the delete confirmation is still open after the right-click');
    await confirmDelete(entry(3));
    check((await cdp.evaluate(`!(${entry(3)})`)) === true, 'the deleted entry left the popover');
    check((await expanded(a.id)) === 'true', 'the popover stays open after the delete');
    await cdp.waitFor(`${ACTIVE_FILE} === ${JSON.stringify(expectedNext)}`, { timeoutMs: 10_000, label: 'focus on the next row' }).catch(() => {});
    const afterDelete = await cdp.evaluate(`({ file: ${ACTIVE_FILE}, isOpenButton: document.activeElement?.hasAttribute('data-choice-item') === true })`);
    check(!!expectedNext && afterDelete.file === expectedNext && afterDelete.isOpenButton, 'delete focuses the exact next row\'s open button', { expectedNext, afterDelete });
    await cdp.waitFor(`(${historyButton(a.id)})?.getAttribute('aria-label') === 'Conversations (6)'`, { timeoutMs: 10_000, label: 'History name Conversations (6)' }).catch(() => {});
    check((await cdp.evaluate(`(${historyButton(a.id)})?.getAttribute('aria-label')`)) === 'Conversations (6)', 'the History button name settles to "Conversations (6)" after the delete');
    await shot('03-after-delete.png');
    mark('delete-focus');

    // 5. Select a non-current Conversation: it becomes current and the popover closes.
    const target = (await ipc(a.id)).find((c) => !c.isCurrent && c.file.includes('_seed-06.jsonl'));
    await cdp.click(`(${entry(6)})?.querySelector('button')`);
    await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 30_000, label: 'popover closes after the switch' }).catch(() => {});
    check((await cdp.evaluate(`!(${POPOVER})`)) === true, 'selecting a Conversation closes the popover');
    const switched = await cdp.waitFor(`window.refract.conversations.list(${JSON.stringify(a.id)}).then((r) => r.ok && r.value.some((c) => c.isCurrent && c.file === ${JSON.stringify(target?.file ?? '')}))`, { timeoutMs: 30_000, label: 'seed-06 current' }).catch(() => false);
    check(!!target && !!switched, 'selecting seed-06 makes it the current Conversation (IPC)', target);
    // W12: after the switch the popover is gone, so focus must have gone somewhere real rather than <body>.
    await sleep(500);
    const afterSelect = await cdp.evaluate(DESCRIBE_ACTIVE);
    observe('focus after selecting a Conversation', afterSelect);
    check(!!afterSelect && !afterSelect.body, 'after selecting a Conversation focus is not on <body>', afterSelect);
    mark('select');

    // 5a. The Session row itself still owns its context menu (the popover is closed here: its modal layer would swallow the click).
    await rightClick(cdp, `(${sessionLi(a.id)})?.querySelector('[data-session-open]')`);
    const rowMenu = await cdp.waitFor(`!!document.querySelector('[role="menu"]')`, { timeoutMs: 5_000, label: 'Session row context menu' }).catch(() => false);
    check(!!rowMenu, 'a right-click on the Session row opens its [role=menu]');
    if (rowMenu) await press(cdp, KEY.escape);
    await cdp.waitFor(`!document.querySelector('[role="menu"]')`, { timeoutMs: 5_000, label: 'row menu closed' }).catch(() => {});
    mark('row-menu');

    // 6. A Session with no Conversation: "Conversations (0)" and only New conversation.
    check((await ipc(empty.id)).length === 0, 'the empty Session really has no Conversation (IPC)');
    await hoverRow(cdp, historyButton(empty.id));
    const zero = await cdp.waitFor(`(() => { const l = (${historyButton(empty.id)})?.getAttribute('aria-label') ?? ''; return /\\(\\d+\\)$/.test(l) ? l : false; })()`, { timeoutMs: 20_000, label: 'zero History button' }).catch(() => null);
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
    mark('zero');

    // 6a. The only deletable row: its neighbour is the Current Conversation (not deletable, but focusable), so focus lands there; the History button is the fallback only for an empty list, which a Current row prevents.
    const only = await newSession('First message of C');
    seedConversation(only.sessionDir, 1);
    await cdp.waitFor(`window.refract.conversations.list(${JSON.stringify(only.id)}).then((r) => r.ok && r.value.length === 2)`, { timeoutMs: 20_000, label: '2 Conversations listed' });
    const currentFile = (await ipc(only.id)).find((c) => c.isCurrent)?.file ?? null;
    await hoverRow(cdp, historyButton(only.id));
    await cdp.waitFor(`(() => { const l = (${historyButton(only.id)})?.getAttribute('aria-label') ?? ''; return /\\(\\d+\\)$/.test(l); })()`, { timeoutMs: 20_000, label: 'History count for C' }).catch(() => {});
    await cdp.click(historyButton(only.id));
    await cdp.waitFor(`!!(${entry(1)})`, { timeoutMs: 20_000, label: 'seed-01 entry' });
    await cdp.click(`(${entry(1)})?.querySelector('button[aria-label^="Delete "]')`);
    await confirmDelete(entry(1));
    await cdp.waitFor(`${ACTIVE_FILE} === ${JSON.stringify(currentFile)}`, { timeoutMs: 10_000, label: 'focus on the Current row' }).catch(() => {});
    check(!!currentFile && (await cdp.evaluate(ACTIVE_FILE)) === currentFile, 'deleting the only deletable row focuses the remaining Current Conversation', { currentFile, now: await cdp.evaluate(ACTIVE_FILE) });
    await cdp.waitFor(`(${historyButton(only.id)})?.getAttribute('aria-label') === 'Conversations (1)'`, { timeoutMs: 10_000, label: 'History name Conversations (1)' }).catch(() => {});
    check((await cdp.evaluate(`(${historyButton(only.id)})?.getAttribute('aria-label')`)) === 'Conversations (1)', 'the History button name settles to "Conversations (1)"');
    await press(cdp, KEY.escape);
    await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 10_000, label: 'closed' }).catch(() => {});
    check(await focusOnHistory(only.id), 'Escape returns focus to the History button');
    mark('only-deletable');

    // 6b. While the agent works, New conversation is aria-disabled and aria-describedby resolves to the reason text.
    const busy = await newSession(null);
    const held = await cdp.evaluate(`window.refract.chat.send(${JSON.stringify(busy.id)}, 'HOLD while I work')`);
    if (!held.ok) throw new Error(`chat.send failed: ${JSON.stringify(held)}`);
    await waitForSessionStatus(cdp, busy.id, 'working');
    await hoverRow(cdp, historyButton(busy.id));
    await cdp.click(historyButton(busy.id));
    await cdp.waitFor(`!!(${popoverButton('New conversation')})`, { timeoutMs: 20_000, label: 'New conversation button' });
    const reason = await cdp.evaluate(`(() => { const b = ${popoverButton('New conversation')}; const id = b?.getAttribute('aria-describedby'); return { disabled: b?.getAttribute('aria-disabled'), text: id ? (document.getElementById(id)?.textContent.trim() ?? null) : null }; })()`);
    check(reason.disabled === 'true' && reason.text === 'The agent is working', 'New conversation is aria-disabled and described by "The agent is working"', reason);
    await shot('05-working-reason.png');
    await press(cdp, KEY.escape);
    await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 10_000, label: 'closed' }).catch(() => {});
    await cdp.evaluate(`window.refract.chat.stop(${JSON.stringify(busy.id)})`).catch(() => {});
    mark('working-reason');

    // 6c. A fresh Session D (current + seed-01..04 = 5 rows): keys from the delete icon, a quick delete, an in-flight delete, refusals, a failure toast and the History count.
    const d = await newSession('First message of D');
    for (let i = 1; i <= 4; i++) seedConversation(d.sessionDir, i);
    await cdp.waitFor(`window.refract.conversations.list(${JSON.stringify(d.id)}).then((r) => r.ok && r.value.length === 5)`, { timeoutMs: 20_000, label: '5 Conversations listed for D' });
    const currentD = (await ipc(d.id)).find((c) => c.isCurrent)?.file ?? null;
    const openPopover = async (id) => {
      if (await cdp.evaluate(`!!(${POPOVER})`)) return;
      await hoverRow(cdp, historyButton(id));
      await cdp.click(historyButton(id));
      await cdp.waitFor(`(${POPOVER})?.querySelectorAll('[data-conversation-file]').length > 0`, { timeoutMs: 20_000, label: 'popover rows' });
    };
    const closeAll = async () => {
      for (let i = 0; i < 4 && (await cdp.evaluate(`!!(${POPOVER}) || !!(${alert})`)); i++) {
        await press(cdp, KEY.escape);
        await sleep(400);
      }
    };
    const deleteOf = (n) => `(${entry(n)})?.querySelector('button[aria-label^="Delete "]')`;
    const confirmButton = `Array.from(document.querySelectorAll('[data-slot="alert-dialog-action"]')).find((el) => el.textContent.trim() === 'Delete')`;
    await openPopover(d.id);
    await cdp.waitFor(`${ROW_BUTTONS}.length === 5`, { timeoutMs: 20_000, label: '5 rows of D' });
    const dRows = await rowFiles();

    // M3 / W5: Down, Up, Home and End from a row's open button and from its delete icon (row 3 of 5) land on the exact row, on its open button.
    const rowAt = (i) => `(${POPOVER})?.querySelectorAll('[data-conversation-file]')[${i}]`;
    const KEY_CASES = [
      ['ArrowDown', [40, 'ArrowDown', 'ArrowDown'], 3],
      ['ArrowUp', [38, 'ArrowUp', 'ArrowUp'], 1],
      ['Home', [36, 'Home', 'Home'], 0],
      ['End', [35, 'End', 'End'], 4]
    ];
    for (const [from, focusFinder] of [['open button', `(${rowAt(2)})?.querySelector('[data-choice-item]')`], ['delete icon', `(${rowAt(2)})?.querySelector('button[aria-label^="Delete "]')`]]) {
      for (const [name, key, to] of KEY_CASES) {
        await cdp.evaluate(`(${focusFinder})?.focus()`);
        const started = await cdp.evaluate(ACTIVE_FILE);
        await press(cdp, key);
        const landed = await cdp.evaluate(`({ file: ${ACTIVE_FILE}, isOpenButton: document.activeElement?.hasAttribute('data-choice-item') === true })`);
        check(started === dRows[2] && landed.file === dRows[to] && landed.isOpenButton, `${name} from row 3's ${from} lands on row ${to + 1}'s open button`, { started, landed, expected: dRows[to] });
      }
    }
    mark('delete-icon-keys');
    // Timing probe on the real IPC: it records how long the call took and can hold the call back (observation only; the outcome is still the real Rust delete).
    const probed = await cdp.evaluate(`(() => { const api = window.refract.conversations; const orig = api.delete; window.__deleteMs = []; window.__deleteResults = []; window.__deleteGate = null; api.delete = async (...args) => { if (window.__deleteGate) await window.__deleteGate; const t = performance.now(); try { const res = await orig.apply(api, args); window.__deleteResults.push(res); return res; } finally { window.__deleteMs.push(performance.now() - t); } }; return api.delete !== orig; })()`);
    if (probed !== true) skipCheck('delete IPC timing and the held in-flight delete', 'window.refract.conversations.delete could not be wrapped; the quick delete below asserts the outcome on the real path only');

    // W1: a delete that resolves in well under 100 ms (focus is still in the dialog when it finishes) keeps the popover open and lands focus on the neighbour row.
    const dBefore = newestFirst(await ipc(d.id));
    const quickAt = dBefore.findIndex((f) => f.includes('_seed-02.jsonl'));
    const quickNext = dBefore[quickAt + 1] ?? dBefore[quickAt - 1] ?? null;
    await cdp.click(deleteOf(2));
    await confirmDelete(entry(2));
    await cdp.waitFor(`${ACTIVE_FILE} === ${JSON.stringify(quickNext)}`, { timeoutMs: 10_000, label: 'focus on the neighbour after a quick delete' }).catch(() => {});
    const quick = await cdp.evaluate(`({ ms: window.__deleteMs ?? [], open: !!(${POPOVER}), expanded: ${historyButton(d.id)}?.getAttribute('aria-expanded'), file: ${ACTIVE_FILE}, isOpenButton: document.activeElement?.hasAttribute('data-choice-item') === true, gone: !(${entry(2)}) })`);
    if (probed === true) check(quick.ms.length === 1 && quick.ms[0] < 100, 'the delete IPC resolved in under 100 ms', quick);
    check(quick.gone && quick.open && quick.expanded === 'true', 'after the quick delete the row is gone and the popover stays open', quick);
    check(!!quickNext && quick.file === quickNext && quick.isOpenButton, 'after the quick delete focus lands on the neighbour row\'s open button', { quickNext, quick });
    mark('fast-delete');
    // Finn M2 / Bea L: Escape while a delete is in flight. The call is held back through the probe so the in-flight state can be observed; this is recorded, not judged.
    await openPopover(d.id);
    await cdp.evaluate(`(() => { window.__deleteGate = new Promise((resolve) => { window.__releaseDelete = resolve; }); })()`);
    await cdp.click(deleteOf(3));
    await cdp.waitFor(`!!(${alert})`, { timeoutMs: 20_000, label: 'delete confirmation for seed-03' });
    await cdp.click(confirmButton);
    const inFlight = await cdp.waitFor(`/Deleting/.test((${entry(3)})?.textContent ?? '')`, { timeoutMs: 10_000, label: 'seed-03 row shows Deleting…' }).catch(() => false);
    if (inFlight) {
      await press(cdp, KEY.escape);
      await sleep(500);
      observe('Escape while a delete is in flight', await cdp.evaluate(`({ popoverOpen: !!(${POPOVER}), expanded: ${historyButton(d.id)}?.getAttribute('aria-expanded'), alertOpen: !!(${alert}), active: ${DESCRIBE_ACTIVE} })`));
    } else {
      skipCheck('Escape while a delete is in flight', 'the held delete never showed a Deleting… row');
    }
    await cdp.evaluate(`(() => { const release = window.__releaseDelete; window.__deleteGate = null; release?.(); })()`);
    const released = await cdp.waitFor(`window.refract.conversations.list(${JSON.stringify(d.id)}).then((r) => r.ok && !r.value.some((c) => c.file.includes('_seed-03.jsonl')))`, { timeoutMs: 30_000, label: 'seed-03 deleted after release' }).catch(() => false);
    check(!!released, 'the held delete completes once released (IPC list no longer has seed-03)', released);
    mark('inflight-delete');
    // Bea M1: a refused delete (the current Conversation) returns focus to that row's delete button.
    await openPopover(d.id);
    const currentDelete = `Array.from((${POPOVER})?.querySelectorAll('[data-conversation-file]') ?? []).find((li) => li.getAttribute('data-conversation-file') === ${JSON.stringify(currentD)})?.querySelector('button[aria-label^="Delete "]')`;
    await cdp.click(currentDelete);
    await cdp.waitFor(`!!(${alert})`, { timeoutMs: 20_000, label: 'refusal dialog' });
    check(/cannot be deleted/i.test((await cdp.evaluate(`(${alert})?.textContent ?? ''`)) ?? ''), 'deleting the current Conversation shows the refusal text');
    await press(cdp, KEY.escape);
    await cdp.waitFor(`!(${alert})`, { timeoutMs: 10_000, label: 'refusal dialog closed' }).catch(() => {});
    await cdp.waitFor(`document.activeElement === (${currentDelete})`, { timeoutMs: 5000, label: 'focus back on the delete button' }).catch(() => {});
    const refusalFocus = await cdp.evaluate(`({ onButton: document.activeElement === (${currentDelete}), popoverOpen: !!(${POPOVER}), active: ${DESCRIBE_ACTIVE} })`);
    check(refusalFocus.onButton && refusalFocus.popoverOpen && !refusalFocus.active?.body, 'after a refused delete focus returns to that row\'s delete button and the popover stays open', refusalFocus);
    mark('refusal-focus');
    // L10: a failed delete is reported in the popover's own role=alert line, never in its role=status slot and never as a toast while the panel is mounted. The failure is real: seed-04's dialog is opened, seed-04 is made current through the IPC, then the stale dialog is confirmed and Rust refuses.
    const seed04 = (await ipc(d.id)).find((c) => c.file.includes('_seed-04.jsonl'))?.file ?? null;
    await cdp.click(deleteOf(4));
    await cdp.waitFor(`!!(${alert})`, { timeoutMs: 20_000, label: 'delete confirmation for seed-04' });
    const dialogTitle = await cdp.evaluate(`(${alert})?.querySelector('[data-slot="alert-dialog-title"]')?.textContent.trim().match(/^Delete “(.*)”\\?$/)?.[1] ?? null`);
    const switchedBehind = seed04 ? await cdp.evaluate(`window.refract.conversations.open(${JSON.stringify(d.id)}, ${JSON.stringify(seed04)}).then((r) => r.ok)`) : false;
    if (switchedBehind) {
      await cdp.click(confirmButton);
      await cdp.waitFor(`(window.__deleteResults ?? []).some((r) => r && r.ok === false)`, { timeoutMs: 15_000, label: 'the stale delete failed' }).catch(() => false);
      await cdp.waitFor(`!(${alert})`, { timeoutMs: 10_000, label: 'delete dialog closed' }).catch(() => {});
      const failureText = await cdp.evaluate(`(window.__deleteResults ?? []).filter((r) => r && r.ok === false).map((r) => r.error?.message ?? null).pop() ?? null`);
      // DialogError prefixes the line with a screen-reader-only "Error: ", so the alert's text is exactly that prefix plus the line.
      const expectedLine = failureText && dialogTitle ? `Could not delete “${dialogTitle}”: ${failureText}` : null;
      const POPOVER_ALERTS = `Array.from(document.querySelectorAll('[data-slot="popover-content"] [role="alert"]')).map((el) => el.textContent.trim()).filter(Boolean)`;
      const inAlert = expectedLine ? await cdp.waitFor(`(${POPOVER_ALERTS}).includes(${JSON.stringify(`Error: ${expectedLine}`)})`, { timeoutMs: 5000, label: 'failure line in the popover alert' }).catch(() => false) : false;
      observe('failed delete: alerts, statuses and toasts', await cdp.evaluate(`({ alerts: Array.from(document.querySelectorAll('[role="alert"]')).map((el) => ({ text: el.textContent.trim(), inPopover: !!el.closest('[data-slot="popover-content"]') })), statuses: Array.from(document.querySelectorAll('[role="status"]')).map((el) => ({ text: el.textContent.trim(), inPopover: !!el.closest('[data-slot="popover-content"]') })), toasts: Array.from(document.querySelectorAll('[data-sonner-toast]')).map((el) => el.textContent.trim()) })`));
      check(!!inAlert, 'the delete failure line "Could not delete “<title>”: <message>" is in the popover\'s role=alert', { dialogTitle, failureText, expectedLine, alerts: await cdp.evaluate(POPOVER_ALERTS) });
      check(!!failureText && !(await cdp.evaluate(STATUS_SLOT)).includes(failureText), 'the failure text is not in the popover\'s role=status slot', { failureText, slotText: await cdp.evaluate(STATUS_SLOT) });
      check((await cdp.evaluate(`Array.from(document.querySelectorAll('[data-sonner-toast]')).every((el) => !el.textContent.includes(${JSON.stringify(failureText ?? '')}))`)) === true, 'no failure toast repeats the line while the popover is mounted', failureText);
      check((await expanded(d.id)) === 'true' && (await cdp.evaluate(`!!(${POPOVER})`)), 'the modal popover is still open after the failed delete');
      // A toast left from an earlier step sits outside Radix's layer, so under the modal popover it inherits body pointer-events:none and cannot be clicked (#2831). Recorded, not judged.
      if (await cdp.evaluate(`!!${TOAST_CLOSE}`)) observe('toast at rest under the modal popover', await cdp.evaluate(toastHitProbeExpression(TOAST_CLOSE)));
    } else {
      skipCheck('delete failure line in the popover alert', 'could not make seed-04 current behind the open dialog');
    }
    mark('failure-toast');

    // M4: opening and closing the popover leaves the History count alone; a new Conversation moves it to N + 1.
    await closeAll();
    const countN = (await ipc(d.id)).length;
    const labelOf = `(${historyButton(d.id)})?.getAttribute('aria-label')`;
    await cdp.evaluate(`(() => { window.__labels = []; const li = ${sessionLi(d.id)}; new MutationObserver(() => window.__labels.push(${labelOf})).observe(li, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label'] }); })()`);
    await openPopover(d.id);
    await cdp.waitFor(`${labelOf} === 'Conversations (${countN})'`, { timeoutMs: 10_000, label: `label Conversations (${countN}) while open` }).catch(() => {});
    check((await cdp.evaluate(labelOf)) === `Conversations (${countN})`, `the History label reads "Conversations (${countN})" while the popover is open`, await cdp.evaluate(labelOf));
    await press(cdp, KEY.escape);
    await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 10_000, label: 'closed' }).catch(() => {});
    await sleep(500);
    check((await cdp.evaluate(labelOf)) === `Conversations (${countN})`, `the History label still reads "Conversations (${countN})" after closing`, await cdp.evaluate(labelOf));
    await openPopover(d.id);
    const diag = await diagnoseNewConversation({ cdp, sessionId: d.id, button: popoverButton('New conversation'), popover: POPOVER, labelOf, expected: countN + 1, sleep });
    observe('New conversation click diagnostics (b)', diag.report);
    await cdp.waitFor(`!(${POPOVER})`, { timeoutMs: 10_000, label: 'popover closes after New conversation' }).catch(() => {});
    check(diag.grown, `New conversation adds one Conversation (IPC list is ${countN + 1})`, diag.report.timeline);
    await cdp.waitFor(`${labelOf} === 'Conversations (${countN + 1})'`, { timeoutMs: 15_000, label: `label settles to ${countN + 1}` }).catch(() => {});
    check((await cdp.evaluate(labelOf)) === `Conversations (${countN + 1})`, `after creating a Conversation the History label settles to "Conversations (${countN + 1})"`, await cdp.evaluate(labelOf));
    const labels = await cdp.evaluate('window.__labels');
    observe('History label sequence', labels);
    check(labels.every((l) => l === 'Conversations' || l === `Conversations (${countN})` || l === `Conversations (${countN + 1})`), 'the History label never shows a count other than N or N + 1', labels);
    mark('count-label');

    // M5 / Bea L / W9: removing the Session while its popover is open must not strand focus on <body>.
    for (const kind of ['delete', 'archive']) {
      const s = await newSession(`First message of ${kind}`);
      await openPopover(s.id);
      // The app's own flow: the Delete dialog runs deleteCheck first and sends the counts it showed. A real user cannot click the row menu or the chat Archive under the modal popover, so an external archive stands in for the archive.
      const call = kind === 'delete' ? `window.refract.sessions.deleteCheck(${JSON.stringify(s.id)}).then((c) => c.ok ? window.refract.sessions.delete(${JSON.stringify(s.id)}, { confirmed: true, confirmedCounts: { uncommittedFiles: c.value.uncommittedFiles, unpushedCommits: c.value.unpushedCommits } }) : c)` : `window.refract.sessions.archive(${JSON.stringify(s.id)})`;
      const result = await cdp.evaluate(call);
      check(result.ok === true, `sessions.${kind} accepted the Session whose popover is open`, result);
      if (result.ok !== true) {
        await closeAll();
        continue;
      }
      await cdp.waitFor(`!document.querySelector('[data-session-open="${s.id}"]')`, { timeoutMs: 60_000, label: `${kind}d Session row gone` }).catch(() => {});
      await sleep(800);
      const after = await cdp.evaluate(`({ rowGone: !document.querySelector('[data-session-open="${s.id}"]'), popoverGone: !(${POPOVER}), active: ${DESCRIBE_ACTIVE} })`);
      check(after.rowGone && after.popoverGone, `the ${kind}d Session's row and popover are gone`, after);
      check(!!after.active && !after.active.body && after.active.sessionOpen !== null, `after a ${kind} under an open popover focus is on a Session open button, not <body>`, after);
    }
    mark('session-removal');

    // 7. Layout at 240, 320 and 390 px.
    await runLayoutChecks({ cdp, sessionId: a.id, widths: WIDTHS, find: { li: sessionLi, history: historyButton, ellipsis: ellipsisButton }, check, layout, shot });
    mark('layout');
    cdp.close();
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    console.log(`exception: ${err?.stack ?? err}`);
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    for (const file of USAGE_FILES) await removeWhenReleased(file);
    const skipped = SECTIONS.filter((name) => !ran.has(name));
    if (skipped.length) failures.push(`sections that did not run to the end: ${skipped.join(', ')}`);
    if (results.length < 20) failures.push(`only ${results.length} checks ran`);
    const verdict = failures.length ? 'FAILED' : 'PASSED';
    writeFileSync(path.join(ROOT, 'report.json'), JSON.stringify({ verdict, gitHead: head, exePath: EXE, exeSha256: exeSha, failures, notCovered, observations, layout, dataFiles: existsSync(DATA_DIR) ? readdirSync(DATA_DIR) : [], results }, null, 2));
    if (EVIDENCE) copyEvidence(EVIDENCE, SHOTS, path.join(ROOT, 'report.json'));
    console.log(`\nverify-2483: ${verdict}`);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

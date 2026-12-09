// Scratch-confinement guard, evidence copying and the hit-test probe for scripts/verify-tauri-2483.mjs.
import { mkdirSync, readdirSync, existsSync, realpathSync, copyFileSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pressKey } from './verify-tauri-session-list-helpers.mjs';
import { observe } from './verify-tauri-2483-notes.mjs';

const sameCase = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const strictlyUnder = (child, base) => child.startsWith(base) && child !== base;
const scratchDir = path.resolve(os.tmpdir(), 'scratch');

/** Throws unless `dir` sits strictly inside %TEMP%\scratch (lexical check, then realpath for junctions). */
export function assertUnderScratch(dir, name) {
  const refuse = () => new Error(`${name} must be a folder under ${scratchDir}`);
  if (!path.isAbsolute(dir) || !strictlyUnder(sameCase(path.resolve(dir) + path.sep), sameCase(scratchDir + path.sep))) throw refuse();
  // realpath needs an existing path, so check the nearest existing ancestor (a junction anywhere above it shows up there) before anything is created under it.
  let probe = path.resolve(dir);
  while (!existsSync(probe)) probe = path.dirname(probe);
  mkdirSync(scratchDir, { recursive: true });
  const realProbe = sameCase(realpathSync(probe));
  const realScratch = sameCase(realpathSync(scratchDir));
  if (!strictlyUnder(realProbe + path.sep, realScratch + path.sep) && realProbe !== realScratch) throw refuse();
}

/** Confines `root` to a direct %TEMP%\scratch\2483-* folder, then empties its data, serve and shots subfolders by literal path so a rerun starts from a clean app. */
export function resetRunRoot(root, name) {
  assertUnderScratch(root, name);
  const resolved = path.resolve(root);
  if (path.dirname(resolved) !== scratchDir || !path.basename(resolved).startsWith('2483-')) throw new Error(`${name} must be a direct child of ${scratchDir} named 2483-*`);
  for (const sub of ['data', 'serve', 'shots']) rmSync(path.join(resolved, sub), { recursive: true, force: true });
}

/** Validates and creates the optional evidence folder; returns its path or null when not requested. */
export function prepareEvidenceDir(dir) {
  if (!dir) return null;
  assertUnderScratch(dir, 'REFRACT_2483_EVIDENCE');
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Copies every shot and the report so they outlive the run's scratch root. */
export function copyEvidence(evidenceDir, shotsDir, reportFile) {
  for (const f of readdirSync(shotsDir)) copyFileSync(path.join(shotsDir, f), path.join(evidenceDir, f));
  copyFileSync(reportFile, path.join(evidenceDir, 'report.json'));
}

/** Page expression: where a pointer at the button's centre lands, what covers it, and which clipping ancestors bound it. */
export function hitProbeExpression(buttonExpr, popoverExpr) {
  return `(() => { const b = ${buttonExpr}; if (!b) return null; const r = b.getBoundingClientRect(); const px = r.left + r.width / 2, py = r.top + r.height / 2; const hit = document.elementFromPoint(px, py); const cs = getComputedStyle(b); const hs = hit ? getComputedStyle(hit) : null; const hr = hit?.getBoundingClientRect(); const slot = hit?.closest('[data-slot]'); const clips = []; for (let n = b.parentElement; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (s.overflowY !== 'visible' || s.overflowX !== 'visible') { const q = n.getBoundingClientRect(); clips.push({ tag: n.tagName, cls: String(n.className).slice(0, 80), overflow: s.overflowX + '/' + s.overflowY, rect: [q.left, q.top, q.right, q.bottom], scrollTop: n.scrollTop, scrollHeight: n.scrollHeight, clientHeight: n.clientHeight }); } } return { trigger: { rect: [r.left, r.top, r.right, r.bottom], opacity: cs.opacity, visibility: cs.visibility, pointerEvents: cs.pointerEvents, position: cs.position }, point: [px, py], inner: innerHeight, inside: r.top >= 0 && r.bottom <= innerHeight, hit: hit ? hit.tagName : null, hittable: !!hit && b.contains(hit), hitHtml: hit?.outerHTML.slice(0, 400) ?? null, hitClass: hit?.className ?? null, hitSlot: slot ? slot.getAttribute('data-slot') : null, hitRect: hr ? [hr.left, hr.top, hr.right, hr.bottom] : null, hitStyle: hs ? { zIndex: hs.zIndex, pointerEvents: hs.pointerEvents, position: hs.position } : null, stack: document.elementsFromPoint(px, py).slice(0, 6).map((e) => e.tagName + '.' + String(e.className).slice(0, 50)), clips, popoverMounted: !!${popoverExpr}, dialogMounted: !!document.querySelector('[role="dialog"], [role="alertdialog"]') }; })()`;
}

/** Page expression (async): waits for the toast to stop moving, then reports whether its close button can be hit and the pointer-events chain that decides it. */
export function toastHitProbeExpression(closeExpr) {
  return `(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    const rectKey = (b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => n.toFixed(1)).join(','); };
    let b = ${closeExpr};
    let still = 0, last = '';
    for (let i = 0; i < 180 && b && still < 3; i++) { await frame(); b = ${closeExpr}; if (!b) break; const k = rectKey(b); still = k === last ? still + 1 : 0; last = k; }
    if (!b) return { gone: true };
    const toast = b.closest('[data-sonner-toast]');
    const r = b.getBoundingClientRect(); const px = r.x + r.width / 2, py = r.y + r.height / 2;
    const hit = document.elementFromPoint(px, py);
    window.__toastClicked = false; b.addEventListener('click', () => { window.__toastClicked = true; }, { once: true });
    const pe = (el) => (el ? getComputedStyle(el).pointerEvents : null);
    return { settled: still >= 3, mounted: toast?.getAttribute('data-mounted'), visible: toast?.getAttribute('data-visible'), bodyInline: document.body.style.pointerEvents, bodyPe: pe(document.body), toasterPe: pe(toast?.closest('[data-sonner-toaster]')), toastPe: pe(toast), closePe: pe(b), point: [px, py], hit: hit ? hit.tagName : null, onButton: !!hit && b.contains(hit), stack: document.elementsFromPoint(px, py).slice(0, 6).map((e) => e.tagName + '.' + String(e.className).slice(0, 40)) };
  })()`;
}

/** Page expression: every popover alert, the popover's role=status text, whether an alert sits inside a status region, all toasts and the popover's data-state, for the failed-delete check. */
export const FAILED_DELETE_SNAPSHOT = `(() => {
  const pop = document.querySelector('[data-slot="popover-content"]');
  const alerts = Array.from(document.querySelectorAll('[data-slot="popover-content"] [role="alert"]')).filter((el) => el.textContent.trim());
  return {
    alertTexts: alerts.map((el) => el.textContent.trim()),
    alertInsideStatus: alerts.some((el) => !!el.closest('[role="status"]')),
    statusText: Array.from(document.querySelectorAll('[data-slot="popover-content"] [role="status"]')).map((el) => el.textContent.trim()).filter(Boolean).join(' | '),
    toastCount: document.querySelectorAll('[data-sonner-toast]').length,
    toastTexts: Array.from(document.querySelectorAll('[data-sonner-toast]')).map((el) => el.textContent.trim()),
    popoverState: pop ? pop.getAttribute('data-state') : null
  };
})()`;

/** Sends the first message of the started Conversation over the app's own IPC (what a UI send ends in), never by writing the file: the label must grow from the renderer's announce, not from a test-made event. The streamed reply keeps the turn open past the transcript-patch debounce, as a real model turn does. */
async function sendFirstMessage(cdp, sessionId) {
  return cdp.evaluate(`window.refract.chat.send(${JSON.stringify(sessionId)}, 'First message of the new Conversation STREAM_REPLY:two')`);
}

/** Clicks the popover's New conversation button while logging what decides the outcome: the button's state and hit-test, every conversations.* IPC call with timing, and the list length over time. A started Conversation is listed only after its first message, so once startNew has answered the helper sends that message through chat.send and the closed History label must follow without any further help. */
export async function diagnoseNewConversation({ cdp, sessionId, button, popover, labelOf, expected, sleep }) {
  const id = JSON.stringify(sessionId);
  await cdp.evaluate(`(() => { const api = window.refract.conversations; window.__rawList = api.list.bind(api); window.__ipcLog = []; for (const k of Object.keys(api)) { const f = api[k]; if (typeof f !== 'function') continue; api[k] = async (...args) => { const e = { name: k, at: Math.round(performance.now()), args: args.map((a) => (typeof a === 'string' ? a.slice(-24) : a)) }; window.__ipcLog.push(e); try { const r = await f.apply(api, args); e.ms = Math.round(performance.now() - e.at); e.ok = r?.ok; e.error = r?.error?.message; e.n = Array.isArray(r?.value) ? r.value.length : undefined; return r; } catch (err) { e.threw = String(err); throw err; } }; } })()`);
  const preClick = await cdp.evaluate(`(() => { const b = ${button}; if (!b) return null; const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); const rid = b.getAttribute('aria-describedby'); return { ariaDisabled: b.getAttribute('aria-disabled'), disabled: b.disabled, reason: rid ? (document.getElementById(rid)?.textContent.trim() ?? null) : null, onButton: !!hit && b.contains(hit), hit: hit ? hit.tagName + '.' + String(hit.className).slice(0, 40) : null, bodyPe: getComputedStyle(document.body).pointerEvents, rect: [r.x, r.y, r.width, r.height] }; })()`);
  const sessionState = () => cdp.evaluate(`window.refract.sessions.list().then((r) => { const s = r.value.find((x) => x.id === ${id}); return s ? { status: s.status, state: s.state ?? null, busy: s.busy ?? null } : null; })`);
  const rawLength = () => cdp.evaluate(`window.__rawList(${id}).then((r) => (r.ok ? r.value.length : 'error:' + r.error?.message))`);
  const statusBefore = await sessionState();
  const listBefore = await rawLength();
  const clickedAt = Date.now();
  await cdp.click(button);
  const timeline = [];
  const messaged = [];
  let grown = false;
  while (Date.now() - clickedAt < 20_000 && !grown) {
    await sleep(500);
    if (!messaged.length && (await cdp.evaluate(`window.__ipcLog.some((e) => e.name === 'startNew' && e.ok === true)`))) {
      const sent = await sendFirstMessage(cdp, sessionId);
      messaged.push({ ok: sent?.ok === true, ms: Date.now() - clickedAt });
    }
    const n = await rawLength();
    timeline.push({ ms: Date.now() - clickedAt, n, label: await cdp.evaluate(labelOf), popoverOpen: await cdp.evaluate(`!!(${popover})`) });
    grown = n === expected;
  }
  return { grown, report: { preClick, statusBefore, listBefore, messaged, timeline, statusAfter: await sessionState(), ipcLog: await cdp.evaluate('window.__ipcLog') } };
}

const ACTIVE_NOW = `(() => { const a = document.activeElement; const nav = document.querySelector('nav[aria-label="Sessions"]'); return { t: Date.now(), tag: a?.tagName ?? null, body: a === document.body, sessionOpen: a?.getAttribute?.('data-session-open') ?? null, sessionsNav: !!a && a === nav, label: a?.getAttribute?.('aria-label') ?? null }; })()`;
const OPEN_IDS = `Array.from(document.querySelectorAll('[data-session-open]')).filter((b) => !b.closest('[inert]')).map((b) => b.getAttribute('data-session-open'))`;
const openById = (id) => `document.querySelector('[data-session-open="' + CSS.escape(${JSON.stringify(id)}) + '"]')`;
const MANAGE_LIST = `document.querySelector('[aria-label="All sessions across projects"]')`;
const MANAGE_ACTIVE = `(() => { const a = document.activeElement; const nav = document.querySelector('nav[aria-label="Sessions"]'); const list = ${MANAGE_LIST}; const back = document.querySelector('[aria-label="Back to chat"]'); let root = list; while (root && back && !root.contains(back)) root = root.parentElement; return { t: Date.now(), tag: a?.tagName ?? null, label: a?.getAttribute?.('aria-label') ?? null, placeholder: a?.getAttribute?.('placeholder') ?? null, body: a === document.body, inSidebar: !!nav && !!a && nav.contains(a), inSurface: !!root && !!a && root.contains(a) && !(nav && nav.contains(a)) }; })()`;

const KEBAB_OF = (liExpr) => `Array.from((${liExpr})?.querySelectorAll('button') ?? []).find((b) => (b.getAttribute('aria-label') ?? '').startsWith('More actions for'))`;
const DELETE_CONFIRM = `Array.from(document.querySelectorAll('[data-slot="alert-dialog-action"]')).find((el) => el.textContent.trim() === 'Delete' && !el.disabled && el.getAttribute('aria-disabled') !== 'true')`;

/** The real user path for one Session delete: kebab menu opened by keyboard, Delete, then Enter on the enabled confirm button. The caller focuses the kebab first. */
async function deleteThroughKebabAndDialog(cdp, kebabExpr) {
  await cdp.evaluate(`(${kebabExpr})?.focus()`);
  await pressKey(cdp, 13, 'Enter', 'Enter');
  await cdp.waitFor(`!!document.querySelector('[role="menu"][data-state="open"]')`, { timeoutMs: 10_000, label: 'row kebab menu open' });
  await cdp.waitFor(`(() => { const m = document.querySelector('[role="menu"][data-state="open"]'); return !!m && m.getAnimations().length === 0; })()`, { timeoutMs: 5_000, label: 'row kebab menu open animation settled' });
  await cdp.click(`Array.from(document.querySelectorAll('[role="menuitem"]')).find((el) => /^Delete/.test(el.textContent.trim()))`);
  await cdp.waitFor(`!!(${DELETE_CONFIRM})`, { timeoutMs: 20_000, label: 'Delete confirmation enabled' });
  await cdp.evaluate(`(${DELETE_CONFIRM})?.focus()`);
  await pressKey(cdp, 13, 'Enter', 'Enter', 0, '\r');
}

/**
 * Deletes every Session and asserts where focus lands: the next row's open button, the previous one for the last row, the Sessions nav for the only row.
 * The first (middle-row) delete takes the real user path (kebab menu, Delete, Enter in the dialog); the dialog's close focus walks the row's next sibling first, and all Sessions here share one repository group.
 * The rest call sessions.delete with the row's open button focused. Writes the timestamped activeElement log to `logFile`. Run last: it removes every Session.
 */
export async function runSessionDeleteFocusChecks({ cdp, check, sleep, mark, logFile }) {
  const cases = [];
  await runManageSessionsDeleteFocusCheck({ cdp, check, sleep, mark });
  const refused = new Set();
  await cdp.evaluate(`(() => { clearInterval(window.__focusPoll); window.__focusLog = []; let last = ''; window.__focusPoll = setInterval(() => { const d = ${ACTIVE_NOW}; const k = JSON.stringify([d.tag, d.sessionOpen, d.sessionsNav, d.label]); if (k !== last) { last = k; window.__focusLog.push(d); } }, 25); })()`);
  for (let step = 0; step < 12; step++) {
    const ids = await cdp.evaluate(OPEN_IDS);
    const free = ids.map((id, i) => i).filter((i) => !refused.has(ids[i]));
    if (!free.length) break;
    const kind = ids.length === 1 ? 'only' : step === 0 && ids.length >= 3 ? 'middle' : step === 1 ? 'last' : 'first';
    const wanted = kind === 'middle' ? 1 : kind === 'last' ? ids.length - 1 : 0;
    const at = free.includes(wanted) ? wanted : free[0];
    const id = ids[at];
    const caseKind = ids.length === 1 ? 'only' : at === ids.length - 1 ? 'last' : at === 0 ? 'first' : 'middle';
    const expected = ids.length === 1 ? 'sessions-nav' : at < ids.length - 1 ? ids[at + 1] : ids[at - 1];
    const viaKebab = step === 0 && ids.length >= 3;
    const kebabExpr = KEBAB_OF(`(${openById(id)})?.closest('li')`);
    const focused = await cdp.evaluate(`(() => { const b = ${viaKebab ? kebabExpr : openById(id)}; b?.focus(); window.__focusLog.length = 0; return ${ACTIVE_NOW}; })()`);
    const call = `window.refract.sessions.deleteCheck(${JSON.stringify(id)}).then((c) => c.ok ? window.refract.sessions.delete(${JSON.stringify(id)}, { confirmed: true, confirmedCounts: { uncommittedFiles: c.value.uncommittedFiles, unpushedCommits: c.value.unpushedCommits } }) : c)`;
    const startedAt = Date.now();
    const result = viaKebab ? await deleteThroughKebabAndDialog(cdp, kebabExpr).then(() => ({ ok: true, via: 'kebab menu, Delete, Enter in the dialog' })) : await cdp.evaluate(call);
    await cdp.waitFor(`!${openById(id)}`, { timeoutMs: 60_000, label: `Session ${id} row gone` }).catch(() => {});
    const goneAt = Date.now();
    const landed = `(() => { const a = document.activeElement; return ${expected === 'sessions-nav' ? `a === document.querySelector('nav[aria-label="Sessions"]')` : `a?.getAttribute('data-session-open') === ${JSON.stringify(expected)}`}; })()`;
    const ok = await cdp.waitFor(landed, { timeoutMs: 4000, label: `focus on ${expected}` }).then(() => true, () => false);
    await sleep(300);
    const after = await cdp.evaluate(ACTIVE_NOW);
    const timeline = await cdp.evaluate('window.__focusLog.slice()');
    const entry = { kind: caseKind, via: viaKebab ? 'kebab' : 'api', id, expected, focusedBefore: focused, result, startedAt, goneAt, after, timeline, ok };
    cases.push(entry);
    console.log(`session-delete-focus ${caseKind} ${id}: expected ${expected}, after ${JSON.stringify(after)}, timeline ${JSON.stringify(timeline)}`);
    if (result?.ok !== true) {
      refused.add(id);
      check(false, `sessions.delete accepted the ${caseKind} Session (${id})`, result);
      continue;
    }
    check(viaKebab ? (focused.label ?? '').startsWith('More actions for') : focused.sessionOpen === id, `${caseKind} row: its ${viaKebab ? 'kebab button' : 'open button'} held focus before the delete`, focused);
    check(ok && (expected === 'sessions-nav' ? after.sessionsNav : after.sessionOpen === expected), `deleting the ${caseKind} Session ${viaKebab ? 'through its kebab menu and the Delete dialog' : 'with its open button focused'} lands focus on ${expected === 'sessions-nav' ? 'the Sessions nav' : `${at < ids.length - 1 ? 'the next' : 'the previous'} row's open button`}`, { expected, after, timeline });
  }
  await cdp.evaluate(`clearInterval(window.__focusPoll)`);
  writeFileSync(logFile, JSON.stringify({ cases }, null, 2));
  check(['first', 'middle', 'last', 'only'].every((k) => cases.some((c) => c.kind === k)), 'the focus-after-Session-delete run covered the first, middle, last and only-row cases', cases.map((c) => c.kind));
  check(cases.some((c) => c.via === 'kebab' && c.ok), 'a Session delete through the row kebab menu and the Delete dialog was observed landing focus on its next row', cases.map((c) => ({ kind: c.kind, via: c.via, ok: c.ok })));
  mark('session-delete-focus');
}

/** Deletes a Session from the Manage sessions table through the real path (kebab menu, Delete, keyboard confirm) and asserts focus stays inside that surface: the sidebar hand-off is for the tree layout only. Leaves the screen open for the caller to close. */
export async function runManageSessionsDeleteFocusCheck({ cdp, check, sleep, mark }) {
  // The table layout (SessionRowTable.tsx) carries no data-session-open, so its rows are the list's own items and the Session is named by its kebab label.
  const rows = `Array.from(document.querySelectorAll('[aria-label="All sessions across projects"] > li'))`;
  const rowState = () => cdp.evaluate(`({ surfaceOpen: !!document.querySelector('[aria-label="Back to chat"]'), listPresent: !!(${MANAGE_LIST}), rows: ${rows}.length })`);
  const logRows = async (when) => console.log(`manage-sessions-rows ${new Date().toISOString()} ${when}: selector '[aria-label="All sessions across projects"] > li', ${JSON.stringify(await rowState())}`);
  await cdp.click(`document.querySelector('[data-profile-name-button]')`);
  // Radix mounts the menu before its open animation ends, so the item's rect still moves; a click then lands off the item and closes the menu.
  const profileMenu = `Array.from(document.querySelectorAll('[role="menu"][data-state="open"]')).find((el) => el.textContent.includes('Manage sessions'))`;
  await cdp.waitFor(`(() => { const m = ${profileMenu}; return !!m && m.getAnimations().length === 0; })()`, { timeoutMs: 10_000, label: 'Profile menu open and settled' });
  await cdp.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  await cdp.click(`Array.from(document.querySelectorAll('[role="menuitem"]')).find((el) => el.textContent.trim() === 'Manage sessions')`);
  await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]') && ${rows}.length >= 2`, { timeoutMs: 15_000, label: 'Manage sessions open with at least two rows' }).catch(async (err) => {
    await logRows('wait timed out');
    throw err;
  });
  await logRows('wait satisfied');
  const rowsBefore = (await rowState()).rows;
  const victim = `window.__manageVictim`;
  const name = await cdp.evaluate(`(() => { const li = ${rows}[0]; window.__manageVictim = li; return (${KEBAB_OF(victim)})?.getAttribute('aria-label') ?? null; })()`);
  const kebab = KEBAB_OF(victim);
  await cdp.evaluate(`(() => { clearInterval(window.__manageFocusPoll); window.__manageFocus = []; let last = ''; window.__manageFocusPoll = setInterval(() => { const d = ${MANAGE_ACTIVE}; const k = JSON.stringify([d.tag, d.label, d.body, d.inSidebar, d.inSurface]); if (k !== last) { last = k; window.__manageFocus.push(d); } }, 25); })()`);
  const startedAt = Date.now();
  await deleteThroughKebabAndDialog(cdp, kebab);
  await cdp.waitFor(`!${victim}.isConnected`, { timeoutMs: 60_000, label: `Manage sessions row "${name}" gone` }).catch(() => {});
  const goneAt = Date.now();
  await sleep(1000);
  const after = await cdp.evaluate(MANAGE_ACTIVE);
  const timeline = await cdp.evaluate('window.__manageFocus.slice()');
  await cdp.evaluate(`clearInterval(window.__manageFocusPoll)`);
  const rowsAfter = (await rowState()).rows;
  console.log(`manage-sessions-delete-focus "${name}": startedAt ${startedAt}, goneAt ${goneAt}, rows ${rowsBefore} -> ${rowsAfter}, after ${JSON.stringify(after)}, timeline ${JSON.stringify(timeline)}`);
  check(!!name && (await cdp.evaluate(`!${victim}.isConnected`)) && rowsAfter === rowsBefore - 1, `the Manage sessions row "${name}" was deleted through the kebab menu and the confirm dialog`, { rowsBefore, rowsAfter, after, timeline });
  check(!timeline.some((d) => d.inSidebar) && !after.inSidebar, 'Manage sessions delete: focus never moves into the sidebar', { after, timeline });
  observe('Manage sessions delete focus (#2831, pre-existing table focus)', { body: after.body, inSurface: after.inSurface });
  await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
  await cdp.waitFor(`!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 10_000, label: 'back in chat' });
  mark('manage-sessions-delete-focus');
}

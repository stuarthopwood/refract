#!/usr/bin/env node
// Live CDP check for #2487: Settings > Commands, skills and hooks lists a developer's skill/hook description whole up to 1,024 characters,
// and a longer one cut at the last word with an ellipsis. A scratch skills/ and hooks/ folder is seeded under the scratch agent dir, which the
// app reads because PI_CODING_AGENT_DIR points there (omp::advisor_roster::agent_dir, used by ipc/preinstalled.rs); the real ~/.omp is never read.
// Usage: REFRACT_2487_ROOT=<%TEMP%\scratch\2487-live> REFRACT_2487_EXE=<private exe copy> node scripts/verify-tauri-2487.mjs
// Writes screenshots to <ROOT>\evidence and <ROOT>\evidence\summary.json; the scratch usage.db files are deleted by literal path at the end.
import { mkdirSync, writeFileSync, existsSync, unlinkSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository } from './verify-tauri-session-list-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2487_ROOT;
const EXE = process.env.REFRACT_2487_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2487_ROOT and REFRACT_2487_EXE');
// The run writes into ROOT and deletes files under it, so ROOT must sit strictly inside %TEMP%\scratch (lexical check, then realpath for junctions).
const sameCase = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const strictlyUnder = (child, base) => child.startsWith(base) && child !== base;
const scratchDir = path.resolve(os.tmpdir(), 'scratch');
const refuse = () => new Error(`REFRACT_2487_ROOT must be a folder under ${scratchDir}`);
if (!strictlyUnder(sameCase(path.resolve(ROOT) + path.sep), sameCase(scratchDir + path.sep))) throw refuse();
mkdirSync(ROOT, { recursive: true });
if (!strictlyUnder(sameCase(realpathSync(ROOT) + path.sep), sameCase(realpathSync(scratchDir) + path.sep))) throw refuse();

const DATA_DIR = path.join(ROOT, 'data');
const AGENT_DIR = path.join(ROOT, 'omp-agent');
const EVIDENCE = path.join(ROOT, 'evidence');
for (const d of ['data', 'import', 'shim', 'launcher', 'repo', 'copilot-home', 'evidence']) mkdirSync(path.join(ROOT, d), { recursive: true });
// Literal scratch files removed at the end (the shell's usage database and its WAL sidecars); never computed from anything but ROOT.
const USAGE_FILES = [path.join(DATA_DIR, 'usage.db'), path.join(DATA_DIR, 'usage.db-wal'), path.join(DATA_DIR, 'usage.db-shm')];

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
const check = (ok, what, detail) => {
  results.push({ ok, what, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}${ok ? '' : ` ${JSON.stringify(detail)}`}`);
  if (!ok) failures.push(`${what}: ${JSON.stringify(detail)}`);
};

// ---- seed ----------------------------------------------------------------------------------------------------------------------------
const MAX_LISTED = 1024;
const words = (count, prefix) => Array.from({ length: count }, (_, i) => `${prefix}${String(i).padStart(3, '0')}`);
const fit = (list, min) => {
  let text = list.join(' ');
  for (let i = 0; text.length < min; i++) text += ` pad${i}`;
  return text;
};
const MEDIUM = fit(words(34, 'medium'), 300);
const LONG = fit(words(160, 'longword'), MAX_LISTED + 200);
const HOOK = fit(words(30, 'hookword'), 300);
// One unbroken URL-like token (no whitespace) longer than the cap: the hard-cut path, and the worst case for sideways overflow.
const TOKEN = 'https://example.test/'.concat('segment-0123456789/'.repeat(80)).slice(0, MAX_LISTED + 276);

/** The decided cut, restated independently of the Rust: whole when <= 1,024 chars, else the last whitespace at or before char 1,024, trimmed, plus U+2026. */
function expectedListed(text) {
  if (text.length <= MAX_LISTED) return text;
  const prefix = text.slice(0, MAX_LISTED);
  const at = prefix.search(/\s\S*$/);
  return `${(at === -1 ? prefix : prefix.slice(0, at)).replace(/\s+$/, '')}\u2026`;
}

const SKILLS = [
  { name: 'live-medium-2487', description: MEDIUM },
  { name: 'live-long-2487', description: LONG },
  { name: 'live-token-2487', description: TOKEN }
];
const HOOKS = [{ name: 'live-hook-2487', description: HOOK }];
function seed() {
  for (const skill of SKILLS) {
    const dir = path.join(AGENT_DIR, 'skills', skill.name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n# ${skill.name}\n`);
  }
  mkdirSync(path.join(AGENT_DIR, 'hooks'), { recursive: true });
  for (const hook of HOOKS) writeFileSync(path.join(AGENT_DIR, 'hooks', `${hook.name}.js`), `// ${hook.description}\n\nexport default function hook() {}\n`);
}

// ---- driving -------------------------------------------------------------------------------------------------------------------------
// Mirrors preinstalledRows.rowDomId; the description span's id is `<rowDomId>-description` (SettingRow).
const descriptionId = (kind, name) => `preinstalled-${kind}-user-${name.replace(/[^a-z0-9]/gi, (c) => `_${c.codePointAt(0).toString(16)}_`)}-description`;
const byId = (id) => `document.getElementById(${JSON.stringify(id)})`;
const navButton = (label) => `Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === ${JSON.stringify(label)})`;

/** Every ancestor from the description up to <body> that scrolls sideways, plus the description's own right edge against the viewport. */
const OVERFLOW_PROBE = (id) => `(() => {
  const desc = ${byId(id)};
  if (!desc) return null;
  const wide = [];
  for (let el = desc; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) wide.push({ tag: el.tagName, id: el.id, cls: String(el.className).slice(0, 80), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
  }
  const pane = desc.closest('main, [role="region"], section') ?? document.body;
  return { wide, descRight: Math.round(desc.getBoundingClientRect().right), viewport: window.innerWidth, pane: { scrollWidth: pane.scrollWidth, clientWidth: pane.clientWidth } };
})()`;

/** The row is the nearest ancestor of the description that holds buttons; each button must fit its own content and the group must sit inside the row. */
const BUTTON_PROBE = (id) => `(() => {
  const desc = ${byId(id)};
  if (!desc) return null;
  let row = desc.parentElement;
  while (row && row !== document.body && !row.querySelector('button')) row = row.parentElement;
  if (!row || row === document.body) return null;
  const rr = row.getBoundingClientRect();
  const buttons = Array.from(row.querySelectorAll('button'));
  const squeezed = buttons.filter((b) => b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1).map((b) => ({ text: b.textContent.trim(), scrollWidth: b.scrollWidth, clientWidth: b.clientWidth, scrollHeight: b.scrollHeight, clientHeight: b.clientHeight }));
  const rects = buttons.map((b) => b.getBoundingClientRect());
  const insideRow = rects.every((r) => r.left >= rr.left - 1 && r.right <= rr.right + 1);
  return { count: buttons.length, squeezed, insideRow, row: { left: Math.round(rr.left), right: Math.round(rr.right) }, buttons: buttons.map((b, i) => ({ text: b.textContent.trim(), left: Math.round(rects[i].left), right: Math.round(rects[i].right) })) };
})()`;

async function main() {
  seed();
  const launcherExe = buildLauncher(path.join(ROOT, 'launcher'));
  const shimDir = path.join(ROOT, 'shim');
  buildOmpShim(shimDir);
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo', 'live-2487'), 'verify-2487');
  const head = gitHead(REPO_ROOT);
  const realHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  check(head === realHead, 'recorded gitHead equals git rev-parse HEAD', { head, realHead });
  const exeSha = sha256OfFile(EXE);
  // PI_CODING_AGENT_DIR is the scratch agent dir the seed lives in (and a debug build with REFRACT_DATA_DIR but no scratch agent dir turns the token guard off);
  // COPILOT_HOME keeps the Usage worker off the real ~/.copilot.
  const env = {
    PI_CODING_AGENT_DIR: AGENT_DIR,
    COPILOT_HOME: path.join(ROOT, 'copilot-home'),
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath
  };

  let app;
  const summary = { gitHead: head, exePath: EXE, exeSha256: exeSha, scratchRoot: ROOT, seeded: { skills: SKILLS.map((s) => ({ name: s.name, chars: s.description.length })), hooks: HOOKS.map((h) => ({ name: h.name, chars: h.description.length })) } };
  try {
    const port = await getFreePort();
    app = await launchBuiltExeWithEnv(launcherExe, EXE, { port, dataDir: DATA_DIR, importSourceDir: path.join(ROOT, 'import'), pathPrepend: shimDir, logFile: path.join(ROOT, 'app.log'), extraEnv: env });
    const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
    assertExeMatchesProcess(app.targetPid, EXE, exeSha);
    console.log(`verify-2487: launched exe pid ${app.targetPid} on port ${port}`);

    await cdp.waitFor(`!!document.querySelector('[data-readiness-primary]') || !!document.querySelector('[aria-label="Settings"]')`, { timeoutMs: 60_000, label: 'Readiness or main screen' });
    if (await cdp.evaluate(`!document.querySelector('[aria-label="Settings"]') && !!document.querySelector('[data-readiness-primary]')`)) {
      await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
      await addRepository(cdp, repoDir);
    }
    await cdp.waitFor(`!!document.querySelector('[aria-label="Settings"]')`, { timeoutMs: 30_000, label: 'Settings button' });
    await cdp.click(`document.querySelector('[aria-label="Settings"]')`);
    await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 15_000, label: 'Settings opened' });
    await cdp.click(navButton('Commands, skills and hooks'));

    const mediumId = descriptionId('skill', SKILLS[0].name);
    const longId = descriptionId('skill', SKILLS[1].name);
    const hookId = descriptionId('hook', HOOKS[0].name);
    const tokenId = descriptionId('skill', SKILLS[2].name);
    await cdp.waitFor(`!!${byId(mediumId)} && !!${byId(longId)} && !!${byId(hookId)} && !!${byId(tokenId)}`, { timeoutMs: 30_000, label: 'the four seeded rows listed' });
    const textOf = (id) => cdp.evaluate(`${byId(id)}.textContent`);

    // 1. Wide window: the 300-character skill and the hook are whole; the over-long skill is cut at a word with an ellipsis.
    const medium = await textOf(mediumId);
    check(medium === SKILLS[0].description && medium.length === SKILLS[0].description.length, `the ${SKILLS[0].description.length}-char skill description is listed whole, no ellipsis`, { got: medium.length, endsWith: medium.slice(-24) });
    const hook = await textOf(hookId);
    check(hook === HOOKS[0].description, `the ${HOOKS[0].description.length}-char hook description is listed whole, no ellipsis`, { got: hook.length, endsWith: hook.slice(-24) });
    const long = await textOf(longId);
    const want = expectedListed(SKILLS[1].description);
    check(long.endsWith('\u2026'), `the ${SKILLS[1].description.length}-char skill description ends with the ellipsis`, { endsWith: long.slice(-24) });
    check(long.length <= MAX_LISTED + 1, 'the long description is at most 1,025 characters (1,024 plus the ellipsis)', { length: long.length });
    check(long === want, 'the long description is exactly the word-cut prefix of the seeded text', { got: long.length, want: want.length, tail: long.slice(-24), wantTail: want.slice(-24) });
    check(/\d\u2026$/.test(long) && !/\s\u2026$/.test(long), 'the cut falls on a whole word: no trailing space and no partial word before the ellipsis', { tail: long.slice(-16) });
    await cdp.evaluate(`${byId(longId)}.scrollIntoView({ block: 'center' })`);
    await sleep(300);
    await cdp.screenshot(path.join(EVIDENCE, 'wide-descriptions.png'));
    Object.assign(summary, { mediumChars: medium.length, longChars: long.length, longTail: long.slice(-40), hookChars: hook.length });
    const token = await textOf(tokenId);
    check(token === `${SKILLS[2].description.slice(0, MAX_LISTED)}\u2026` && token === expectedListed(SKILLS[2].description), 'the unbroken token description is 1,024 characters plus the ellipsis', { length: token.length, tail: token.slice(-24) });
    summary.tokenChars = token.length;

    // 2. Three widths of the settings content pane (viewport override; CDP cannot resize the window). The window is widened by the fixed chrome
    // (nav + page padding, measured live) so a 390px pane is not a 48px sliver: no sideways overflow and no squeezed action buttons for every seeded row.
    const rows = [['medium', mediumId], ['long', longId], ['hook', hookId], ['token', tokenId]];
    summary.widths = {};
    const chrome = await cdp.evaluate(`(() => {
      const section = document.querySelector('nav[aria-label="Settings sections"]').nextElementSibling;
      const cs = getComputedStyle(section);
      return window.innerWidth - (section.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    })()`);
    summary.paneChrome = chrome;
    for (const width of [390, 448, 640]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: width + chrome, height: 800, deviceScaleFactor: 1, mobile: false });
      await cdp.waitFor(`window.innerWidth === ${width + chrome}`, { timeoutMs: 5_000, label: `viewport is ${width + chrome}px wide` });
      await sleep(600);
      const measured = {};
      for (const [label, id] of rows) {
        await cdp.evaluate(`${byId(id)}.scrollIntoView({ block: 'center' })`);
        await sleep(200);
        const overflow = await cdp.evaluate(OVERFLOW_PROBE(id));
        const buttons = await cdp.evaluate(BUTTON_PROBE(id));
        measured[label] = { overflow, buttons };
        check(overflow !== null && overflow.wide.length === 0 && overflow.descRight <= overflow.viewport && overflow.pane.scrollWidth <= overflow.pane.clientWidth, `@${width}px the ${label} row has no horizontal overflow (row, ancestors, settings pane)`, overflow);
        check(buttons !== null && buttons.count > 0 && buttons.squeezed.length === 0 && buttons.insideRow, `@${width}px the ${label} row's action buttons are whole, unclipped and inside the row`, buttons);
        await cdp.screenshot(path.join(EVIDENCE, `${width === 640 ? 'wide' : 'narrow'}-${width}-${label}.png`));
      }
      check((await textOf(longId)) === want, `@${width}px the long description text is unchanged (the cut is in the app, not the layout)`, { length: (await textOf(longId)).length });
      summary.widths[width] = measured;
      await cdp.send('Emulation.clearDeviceMetricsOverride');
    }
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    console.log(`exception: ${err?.stack ?? err}`);
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    for (const file of USAGE_FILES) await removeWhenReleased(file);
    const verdict = failures.length ? 'FAILED' : 'PASSED';
    writeFileSync(path.join(EVIDENCE, 'summary.json'), JSON.stringify({ verdict, ...summary, failures, results }, null, 2));
    console.log(`\nverify-2487: ${verdict}`);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

#!/usr/bin/env node
// Live CDP check for #2539: the checklist "Blocks #iN" / "Depends on #iN" label is drawn in the theme's --accent-text, on hover and on keyboard focus.
// Usage: REFRACT_2539_ROOT=<%TEMP%\scratch\2539-live> REFRACT_2539_EXE=<private exe copy under ROOT> node scripts/verify-tauri-2539.mjs
// Evidence (report.json, sha256.json, screenshots) goes to <ROOT>\evidence; the scratch usage.db files are deleted by literal path at the end.
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, readdirSync, existsSync, unlinkSync, realpathSync } from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile, citeScreenshots, switchTheme } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2539_ROOT;
const EXE = process.env.REFRACT_2539_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2539_ROOT and REFRACT_2539_EXE');
// The run writes into ROOT and deletes files under it, so ROOT must sit strictly inside %TEMP%\scratch (lexically first, then by realpath to catch a junction).
const sameCase = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const strictlyUnder = (child, base) => child.startsWith(base) && child !== base;
const scratchDir = path.resolve(os.tmpdir(), 'scratch');
const refuse = () => new Error(`REFRACT_2539_ROOT must be a folder under ${scratchDir}`);
if (!strictlyUnder(sameCase(path.resolve(ROOT) + path.sep), sameCase(scratchDir + path.sep))) throw refuse();
mkdirSync(ROOT, { recursive: true });
if (!strictlyUnder(sameCase(realpathSync(ROOT) + path.sep), sameCase(realpathSync(scratchDir) + path.sep))) throw refuse();
if (!strictlyUnder(sameCase(path.resolve(EXE)), sameCase(path.resolve(ROOT) + path.sep))) throw new Error('REFRACT_2539_EXE must be a private copy inside REFRACT_2539_ROOT');
const EVIDENCE = path.join(ROOT, 'evidence');
const DATA_DIR = path.join(ROOT, 'data');
const USAGE_FILES = [path.join(DATA_DIR, 'usage.db'), path.join(DATA_DIR, 'usage.db-wal'), path.join(DATA_DIR, 'usage.db-shm')];
for (const d of ['data', 'import', 'shim', 'launcher', 'repo', 'fake', 'evidence']) mkdirSync(path.join(ROOT, d), { recursive: true });

// The app's process tree may still hold the usage database for a moment after the launcher exits.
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

const THEMES = [
  { id: 'light', name: 'Light' },
  { id: 'dark', name: 'Dark' },
  { id: 'light-high-contrast', name: 'Light (high contrast)' },
  { id: 'dark-high-contrast', name: 'Dark (high contrast)' }
];
const SECTION = `document.querySelector('section[aria-label="Checklist"]')`;
const rowSel = (id) => `document.querySelector('[data-checklist-item="${id}"]')`;
// i2 depends on i1 and is what i3 depends on, so highlighting i2 shows both relations at once: i1 "Blocks #i2", i3 "Depends on #i2".
const FIXTURE = [{ text: 'Cut the release branch' }, { text: 'Publish the signed release candidate' }, { text: 'Announce the release' }];
const EXPECTED = { i1: 'Blocks #i2', i3: 'Depends on #i2' };

// The probe resolves var(--accent-text) through the same cascade as the label; an undefined variable would silently inherit, so the raw value is read too.
const READ_LABELS = `(() => {
  const accentVar = getComputedStyle(document.documentElement).getPropertyValue('--accent-text').trim();
  const accentOf = (host) => { const p = document.createElement('span'); p.style.color = 'var(--accent-text)'; host.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return c; };
  return Array.from(document.querySelectorAll('[data-checklist-item]')).map((li) => {
    const label = li.querySelector('[data-dependency-label]');
    const id = li.getAttribute('data-checklist-item');
    if (!label) return { id, label: false };
    const style = getComputedStyle(label);
    return { id, label: true, relation: li.getAttribute('data-dependency-highlight'), text: label.textContent.replace(/\\s+/g, ' ').trim(), color: style.color, accent: accentOf(li), accentVar, background: style.backgroundColor, rowColor: getComputedStyle(li).color, ringed: li.className.includes('ring-ring') };
  });
})()`;

async function main() {
  const recordFile = path.join(ROOT, 'fake', 'host-tools.jsonl');
  const callsFile = path.join(ROOT, 'fake', 'host-calls.jsonl');
  writeFileSync(recordFile, '');
  writeFileSync(callsFile, '');
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2539');
  const repoName = path.basename(repoDir);
  const shimDir = path.join(ROOT, 'shim');
  buildOmpShim(shimDir);
  const launcherExe = buildLauncher(path.join(ROOT, 'launcher'));
  const env = {
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath,
    REFRACT_FAKE_OMP_SCENARIO: 'session-tools-1858',
    REFRACT_FAKE_OMP_DEBUG_LOG: path.join(ROOT, 'fake', 'invocations.log'),
    REFRACT_FAKE_OMP_HOST_TOOL_RECORD: recordFile,
    REFRACT_FAKE_OMP_HOST_TOOL_CALLS: callsFile,
    REFRACT_FAKE_OMP_HOST_TOOL_REFUSE_FILE: path.join(ROOT, 'fake', 'refuse')
  };
  const head = gitHead(REPO_ROOT);
  const realHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  check(head === realHead, 'recorded gitHead equals git rev-parse HEAD', { head, realHead });
  const exeSha = sha256OfFile(EXE);
  state.head = head;
  state.exeSha = exeSha;

  const records = () => readFileSync(recordFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  let n = 0;
  const call = async (args, pid) => {
    const id = `hc-${++n}`;
    appendFileSync(callsFile, `${JSON.stringify({ type: 'host_tool_call', id, toolCallId: `t-${n}`, toolName: 'refract_checklist', arguments: args, __pid: pid })}\n`);
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const hit = records().find((r) => r.frame.type === 'host_tool_result' && r.frame.id === id);
      if (hit) return { isError: hit.frame.isError === true, body: JSON.parse(hit.frame.result.content[0].text) };
      await sleep(150);
    }
    throw new Error(`no host_tool_result for ${id} within 20s`);
  };
  const ok = (r) => !r.isError && r.body.error === undefined;

  let app;
  try {
    const port = await getFreePort();
    app = await launchBuiltExeWithEnv(launcherExe, EXE, { port, dataDir: DATA_DIR, importSourceDir: path.join(ROOT, 'import'), pathPrepend: shimDir, logFile: path.join(ROOT, 'app.log'), extraEnv: env });
    const cdp = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
    assertExeMatchesProcess(app.targetPid, EXE, exeSha);
    state.launch = { exePath: EXE, exeSha256: exeSha, port, pid: app.targetPid, dataDir: DATA_DIR };
    await cdp.waitFor(`!!window.refract?.checklist`, { timeoutMs: 60_000, label: 'bridge mounted' });
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    await addRepository(cdp, repoDir);
    const rowCount = `(Array.from(document.querySelectorAll('[data-repository-id]')).find((el) => el.textContent.includes(${JSON.stringify(repoName)}))?.querySelectorAll('li').length ?? 0)`;
    const rowsBefore = await cdp.evaluate(rowCount);
    await clickQuickCreate(cdp, repoName);
    const decline = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${decline}`, { timeoutMs: 15_000, label: 'trust prompt shown' });
    await cdp.click(decline);
    await cdp.waitFor(`(() => { const msg = document.querySelector('[aria-label="Message"]'); return ${rowCount} > ${rowsBefore} && !!msg && !msg.disabled; })()`, { timeoutMs: 60_000, label: 'Session added and composer enabled' });
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');
    const sid = session.id;
    const pid = await (async () => {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const r = records().find((x) => x.frame.type === 'set_host_tools');
        if (r) return r.pid;
        await sleep(200);
      }
      return null;
    })();
    if (pid === null) throw new Error('omp never registered host tools');

    const list = await cdp.evaluate(`window.refract.sessions.list()`);
    check(list.ok && list.value.length === 1 && list.value[0].id === sid, 'sessions.list() returns only the Session this script created', list.value?.map((s) => s.id));
    check(existsSync(DATA_DIR) && readdirSync(DATA_DIR).length > 0, 'scratch data folder has files', readdirSync(DATA_DIR));

    const created = await call({ action: 'create', requestId: 'live-2539', title: 'Dependency labels 2539', items: FIXTURE }, pid);
    check(ok(created), 'agent created the three-step fixture checklist', created.body);
    const got = await call({ action: 'get', full: true }, pid);
    const linked = await call({ action: 'update', baseRev: got.body.seenRev, ops: [{ op: 'edit', id: 'i2', dependsOn: ['i1'] }, { op: 'edit', id: 'i3', dependsOn: ['i2'] }] }, pid);
    check(ok(linked), 'agent made #i2 depend on #i1 and #i3 depend on #i2', linked.body);
    await cdp.evaluate(`window.refract.settings.setChecklistView('all')`);
    await cdp.waitFor(`!!${SECTION} && ['i1', 'i2', 'i3'].every((id) => !!document.querySelector('[data-checklist-item="' + id + '"]'))`, { timeoutMs: 15_000, label: 'panel opened with every row' });
    const stored = (await cdp.evaluate(`window.refract.checklist.get(${JSON.stringify(sid)})`)).value.checklist.items;
    check(stored.find((i) => i.id === 'i2')?.dependsOn?.join() === 'i1' && stored.find((i) => i.id === 'i3')?.dependsOn?.join() === 'i2', 'the stored checklist holds the i1 <- i2 <- i3 chain', stored.map((i) => ({ id: i.id, dependsOn: i.dependsOn })));

    // The window may not own OS focus under CDP; without emulation the row's focus handlers would never fire.
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    const press = async (key, code, vk) => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
    };
    const park = async () => {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
      await cdp.evaluate(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
      await cdp.waitFor(`!document.querySelector('[data-dependency-label]')`, { timeoutMs: 6000, label: 'no dependency label while nothing is hovered or focused' });
    };
    const labelsNow = () => cdp.evaluate(READ_LABELS);
    const shotNames = [];
    const shot = async (name) => {
      await cdp.screenshot(path.join(EVIDENCE, name));
      shotNames.push(name);
    };

    /** Asserts the story-only marker first, then colour equals the resolved --accent-text on both linked rows and only on them. */
    const assertAccent = (rows, theme, how) => {
      const tag = `${theme.id} ${how}`;
      for (const [id, text] of Object.entries(EXPECTED)) {
        const row = rows.find((r) => r.id === id);
        check(row?.label === true, `[${tag}] #${id} shows a [data-dependency-label]`, row);
        if (row?.label !== true) continue;
        check(row.text === text, `[${tag}] #${id} label reads "${text}"`, row.text);
        check(row.ringed, `[${tag}] #${id} keeps the ring beside the accent label`, row);
        check(row.accentVar !== '' && row.accent !== '' && row.color !== '', `[${tag}] #${id} label colour and --accent-text both resolve to a value`, { color: row.color, accent: row.accent, accentVar: row.accentVar });
        check(row.color !== '' && row.color === row.accent, `[${tag}] #${id} label computed colour equals the resolved --accent-text`, { color: row.color, accent: row.accent, rowForeground: row.rowColor });
      }
      check(rows.find((r) => r.id === 'i2')?.label === false, `[${tag}] the hovered or focused row #i2 carries no label`, rows.find((r) => r.id === 'i2'));
      state.colours.push({ theme: theme.id, how, rows: rows.filter((r) => r.label).map((r) => ({ id: r.id, text: r.text, color: r.color, accent: r.accent, accentVar: r.accentVar, background: r.background })) });
    };

    for (const theme of THEMES) {
      await switchTheme(cdp, theme.id, theme.name);
      await sleep(300);
      await park();

      // Hover: a real pointer move onto the row, nothing focused.
      await cdp.evaluate(`${rowSel('i2')}.scrollIntoView({ block: 'center' })`);
      const centre = await cdp.evaluate(`(() => { const r = ${rowSel('i2')}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: centre.x, y: centre.y });
      await cdp.waitFor(`document.querySelectorAll('[data-dependency-label]').length === 2`, { timeoutMs: 6000, label: `both labels shown on hover in ${theme.id}` }).catch(() => {});
      await sleep(250);
      assertAccent(await labelsNow(), theme, 'hover');
      await shot(`2539-${theme.id}-hover.png`);

      // Focus: pointer parked off the list, focus walks in by Tab from the previous row, as a keyboard user would.
      await park();
      await cdp.evaluate(`(() => { const c = ${rowSel('i1')}.querySelector('[role="checkbox"], button'); c.focus(); })()`);
      let focusedIn = false;
      for (let tries = 0; tries < 20 && !focusedIn; tries++) {
        await press('Tab', 'Tab', 9);
        await sleep(120);
        focusedIn = await cdp.evaluate(`${rowSel('i2')}.contains(document.activeElement)`);
      }
      check(focusedIn, `[${theme.id} focus] Tab moved keyboard focus into #i2`, await cdp.evaluate(`document.activeElement?.outerHTML.slice(0, 160)`));
      const noHover = await cdp.evaluate(`!Array.from(document.querySelectorAll('[data-checklist-item]')).some((r) => r.matches(':hover'))`);
      check(noHover, `[${theme.id} focus] no row is pointer-hovered, so the labels come from focus alone`, noHover);
      await cdp.waitFor(`document.querySelectorAll('[data-dependency-label]').length === 2`, { timeoutMs: 6000, label: `both labels shown on focus in ${theme.id}` }).catch(() => {});
      await sleep(250);
      assertAccent(await labelsNow(), theme, 'focus');
      await shot(`2539-${theme.id}-focus.png`);
    }

    const seen = new Set(state.colours.flatMap((c) => c.rows.map((r) => r.text)));
    check(seen.has(EXPECTED.i1) && seen.has(EXPECTED.i3), "both the 'Blocks' and the 'Depends on' relations appeared", [...seen]);
    state.screenshots = citeScreenshots(EVIDENCE, shotNames);
    cdp.close();
  } catch (err) {
    failures.push(`exception: ${err?.stack ?? err}`);
    console.log(`exception: ${err?.stack ?? err}`);
  } finally {
    if (app?.child) await stopLauncher(app.child).catch(() => {});
    for (const file of USAGE_FILES) await removeWhenReleased(file);
  }
}

// Filled in as the run proceeds so a partial run still reports what it measured.
const state = { head: null, exeSha: null, launch: null, colours: [], screenshots: [] };

await main();
const verdict = failures.length === 0 && results.length > 0 && state.colours.length === THEMES.length * 2 ? 'PASSED' : 'FAILED';
writeFileSync(path.join(EVIDENCE, 'report.json'), JSON.stringify({ verdict, gitHead: state.head, launch: state.launch, failures, colours: state.colours, results }, null, 2));
writeFileSync(path.join(EVIDENCE, 'sha256.json'), JSON.stringify({ exe: { path: EXE, sha256: state.exeSha }, screenshots: state.screenshots }, null, 2));
console.log(`\nverify-2539: ${verdict}`);
process.exitCode = verdict === 'PASSED' ? 0 : 1;

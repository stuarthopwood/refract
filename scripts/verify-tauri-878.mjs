#!/usr/bin/env node
// Live CDP check of #878 (editable Markdown file tabs, spec 137 T039, FR-035 to FR-048) against one scratch debug build.
// Isolated per skill refract-tauri-live-check-isolation: scratch data/profile/import dirs, recorded fake omp, scratch git repo,
// real registry.json hashed before and after. Runs no cargo: pass an already built exe.
// Usage: node scripts/verify-tauri-878.mjs --exe <path to refract exe> [--port 9378] [--scratch <dir>]
// Every step runs in its own section, once in Dark and once in Light (own files per theme), so one failure never hides another.

import { mkdtempSync, writeFileSync, existsSync, copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, waitForCdpTarget, isTargetOwningPort, stopLauncher } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, safeRmSync, switchTheme, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, createSessionViaQuickCreate, pressKey } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const EXE = arg('exe', process.env.REFRACT_878_EXE);
const PORT = Number(arg('port', process.env.REFRACT_878_PORT || 9378));
const SCRATCH = path.resolve(arg('scratch', process.env.REFRACT_878_SCRATCH_DIR || 'C:/Users/shopwood/AppData/Local/Temp/scratch/refract-live-878'));

const CTRL = 2;
const KEYS = { S: [83, 's', 'KeyS'], A: [65, 'a', 'KeyA'], Home: [36, 'Home', 'Home'], End: [35, 'End', 'End'] };
const THEMES = [['dark', 'Dark'], ['light', 'Light']];
const EDIT = ' EDITED';
const SECOND = 'Second paragraph here.';

// One body per line-ending flavour; the edit lands in SECOND so the expected bytes are a plain string replace.
const lines = ['# Fidelity title', '', 'First paragraph here.', '', SECOND, '', '- item one', '- item two', ''];
const BODIES = {
  plain: Buffer.from(lines.join('\n')),
  crlf: Buffer.from(lines.join('\r\n')),
  // 4 CRLF and 3 LF endings, with the edited line ending in CRLF.
  mixed: Buffer.from(`# Fidelity title\r\n\r\nFirst paragraph here.\n\n${SECOND}\r\n\r\nTail line.\n`),
  toolbar: Buffer.from('Toolbar first line\n\nToolbar second line\n'),
  disk: Buffer.from('Disk original\n\nDisk paragraph.\n'),
  close: Buffer.from('Close original\n\nClose paragraph.\n'),
  // 0xFF 0xFE can never occur in UTF-8.
  bad: Buffer.from([0x23, 0x20, 0x42, 0x61, 0x64, 0xff, 0xfe, 0x0a, 0x62, 0x6f, 0x64, 0x79, 0x0a])
};
const fileName = (theme, kind) => `${theme}-${kind}.md`;

function git(repoDir, args) {
  const r = spawnSync('git', ['-C', repoDir, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
}

function seedFiles(repoDir) {
  // The Session worktree is checked out under core.autocrlf=true, which turns every fixture LF into CRLF (33 bytes became 36).
  // `* -text` makes git store and check out the exact bytes, so on-disk size checks compare against the fixture bytes.
  writeFileSync(path.join(repoDir, '.gitattributes'), '* -text\n');
  // other.txt keeps a second tab open so the strip renders a tablist (a lone tab shows only a title, no dirty dot).
  writeFileSync(path.join(repoDir, 'other.txt'), 'other\n');
  for (const [theme] of THEMES) for (const [kind, body] of Object.entries(BODIES)) writeFileSync(path.join(repoDir, fileName(theme, kind)), body);
  git(repoDir, ['add', '-A']);
  git(repoDir, ['-c', 'user.name=v', '-c', 'user.email=v@example.invalid', 'commit', '-q', '-m', 'seed markdown fixtures']);
}

const realRegistry = path.join(process.env.APPDATA ?? '', 'refract-tauri', 'registry.json');
const realRegistryHash = () => (existsSync(realRegistry) ? createHash('sha256').update(readFileSync(realRegistry)).digest('hex') : 'absent');

const TOOLBAR = (label) => `document.querySelector('[aria-label="Markdown formatting"] [aria-label="${label}"]')`;
const EDITOR = `document.querySelector('.cm-content')`;
const DOC_TEXT = `[...document.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\\n')`;
const BAR = `document.querySelector('[data-testid="disk-change-bar"]')`;
const DIALOG = `document.querySelector('[role="alertdialog"]')`;
const tabOf = (name) => `[...document.querySelectorAll('[role="tab"]')].find((t) => (t.getAttribute('aria-label') ?? '').startsWith(${JSON.stringify(`File, ${name}`)}))`;
const buttonIn = (scope, text) => `([...(${scope}).querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)}))`;
const SOURCE_TOGGLE = buttonIn(`document.querySelector('[aria-label="Markdown view"]')`, 'Source');
// Which loaded script chunks carry CodeMirror: its CSS class prefix is in every build of it and in nothing else.
const CODEMIRROR_CHUNKS = `(async () => { const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\\.js(\\?|$)/.test(n)); const hits = []; for (const u of urls) { try { if ((await (await fetch(u)).text()).includes('cm-editor')) hits.push(u); } catch {} } return { count: urls.length, hits }; })()`;

async function main() {
  const findings = [];
  const failures = [];
  const check = (name, ok, detail) => {
    findings.push(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
    if (!ok) failures.push(name);
  };
  const dirs = {};
  const evidence = path.join(SCRATCH, 'evidence');
  let child, cdp, headSha = null;
  const registryBefore = realRegistryHash();
  try {
    if (!EXE || !existsSync(EXE)) throw new Error('pass --exe <path to the built refract exe> (or REFRACT_878_EXE); this script runs no cargo');
    mkdirSync(evidence, { recursive: true });
    headSha = gitHead(REPO_ROOT);
    for (const n of ['shim', 'data', 'import', 'exe', 'launcher']) dirs[n] = mkdtempSync(path.join(SCRATCH, `${n}-`));
    dirs.repo = makeScratchRepo(mkdtempSync(path.join(SCRATCH, 'repo-')), 'verify-878');
    seedFiles(dirs.repo);
    buildOmpShim(dirs.shim);
    const launcherExe = buildLauncher(dirs.launcher);
    // A copy, so the launched exe is never the shared build output another worker may be rebuilding.
    const exeCopy = path.join(dirs.exe, path.basename(EXE));
    copyFileSync(EXE, exeCopy);
    findings.push(`head ${headSha}; exe ${EXE} sha256 ${sha256OfFile(exeCopy)}; real registry.json sha256 before: ${registryBefore}`);
    const launched = await launchBuiltExeWithEnv(launcherExe, exeCopy, {
      port: PORT,
      dataDir: dirs.data,
      importSourceDir: dirs.import,
      pathPrepend: dirs.shim,
      logFile: path.join(dirs.exe, 'app.log'),
      extraEnv: { REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'), REFRACT_FAKE_OMP_NODE: process.execPath }
    });
    child = launched.child;
    cdp = await CdpSession.connect(await waitForCdpTarget(PORT, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(PORT, launched.targetPid)) throw new Error('CDP target is not owned by the launched process');
    findings.push(`launched pid ${launched.targetPid} on CDP port ${PORT}, data dir ${dirs.data}`);
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 90_000, label: 'Readiness green' });

    const repoName = path.basename(dirs.repo);
    await addRepository(cdp, dirs.repo);
    await createSessionViaQuickCreate(cdp, repoName);
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');

    // The Session works in its own git worktree, not in the scratch repo the fixtures were committed to: edits land in the worktree.
    const worktreePath = await cdp.evaluate(`window.refract.sessions.list().then((r) => (r.ok ? (r.value.find((s) => s.id === ${JSON.stringify(session.id)})?.worktreePath ?? null) : null))`);
    if (!worktreePath || !existsSync(worktreePath)) throw new Error(`could not resolve the Session worktree path: ${worktreePath}`);
    findings.push(`Session ${session.id} worktree ${worktreePath}`);
    const onDisk = (name) => readFileSync(path.join(worktreePath, name));
    const shot = (name) => cdp.screenshot(path.join(evidence, name));
    const docText = () => cdp.evaluate(DOC_TEXT);
    const isDirty = (name) => cdp.evaluate(`(() => { const t = ${tabOf(name)}; return !!t && (t.getAttribute('aria-label') ?? '').includes('unsaved') && !!t.querySelector('[data-testid="unsaved-dot"]'); })()`);
    const waitDirty = (name, want) => cdp.waitFor(`(() => { const t = ${tabOf(name)}; return !!t && (t.getAttribute('aria-label') ?? '').includes('unsaved') === ${want}; })()`, { timeoutMs: 15_000, label: `${name} tab ${want ? 'unsaved' : 'saved'}` });
    const editable = () => cdp.evaluate(`${EDITOR}?.getAttribute('contenteditable') === 'true'`);
    const waitEditor = () => cdp.waitFor(`${EDITOR}?.getAttribute('contenteditable') === 'true'`, { timeoutMs: 45_000, label: 'editable editor' });

    // The rail button toggles on the ACTIVE PANEL id, which stays the Explorer while a document tab is selected, so a rail click would CLOSE it.
    // Select the Explorer's own tab when it is open; click the rail only when it is closed.
    const openFile = async (name) => {
      const row = `document.querySelector('[role="tree"][aria-label="Files"] [data-tree-row-path="${name}"]')`;
      const rowVisible = `(() => { const r = ${row}; return !!r && r.getClientRects().length > 0 && r.getBoundingClientRect().width > 0; })()`;
      const explorerTab = `[...document.querySelectorAll('[role="tab"]')].find((t) => (t.getAttribute('aria-label') ?? '').startsWith('File explorer'))`;
      // The rail button toggles on the active PANEL id, which stays the Explorer while a document tab is selected: one click can close it
      // instead of showing it. So click, and click once more if the tree is still not showing.
      for (let attempt = 0; attempt < 2 && !(await cdp.evaluate(rowVisible)); attempt++) {
        if (await cdp.evaluate(`!!(${explorerTab})`)) await cdp.click(explorerTab);
        else await cdp.click(`document.querySelector('[data-rail-button="file-explorer"]')`);
        await sleep(1_000);
      }
      try {
        await cdp.waitFor(rowVisible, { timeoutMs: 15_000, label: `Explorer row ${name}` });
      } catch (err) {
        const state = await cdp.evaluate(`JSON.stringify({ tabs: [...document.querySelectorAll('[role="tab"]')].map((t) => t.getAttribute('aria-label')), trees: [...document.querySelectorAll('[role="tree"]')].map((t) => t.getAttribute('aria-label') + ':' + t.getClientRects().length), rows: [...document.querySelectorAll('[data-tree-row-path]')].map((r) => r.getAttribute('data-tree-row-path')).slice(0, 20), railPressed: document.querySelector('[data-rail-button="file-explorer"]')?.getAttribute('aria-pressed'), title: document.querySelector('#right-pane-panel-title')?.textContent })`);
        console.error(`verify-878: openFile(${name}) state: ${state}`);
        throw err;
      }
      await cdp.click(row);
      const opened = `!!(${tabOf(name)}) || document.querySelector('#right-pane-panel-title')?.textContent.includes(${JSON.stringify(name)})`;
      try {
        await cdp.waitFor(opened, { timeoutMs: 5_000, label: `${name} tab after a click` });
      } catch {
        await cdp.evaluate(`(${row}).focus()`);
        await pressKey(cdp, 13, 'Enter', 'Enter');
        await cdp.waitFor(opened, { timeoutMs: 15_000, label: `${name} tab after Enter` });
      }
    };
    // Click the line's far right then End, so the caret is after the last character whatever the click lands on.
    const caretAtLineEnd = async (text) => {
      await cdp.click(`[...document.querySelectorAll('.cm-line')].find((l) => l.textContent.includes(${JSON.stringify(text)}))`);
      await pressKey(cdp, ...KEYS.End);
    };
    const typeText = (text) => cdp.send('Input.insertText', { text });
    const saveAndRead = async (name, expected) => {
      await pressKey(cdp, ...KEYS.S, CTRL);
      await waitDirty(name, false);
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && !onDisk(name).equals(expected)) await sleep(200);
      return onDisk(name);
    };
    const section = async (name, fn) => {
      try {
        await fn();
      } catch (err) {
        failures.push(`ERROR in ${name}: ${err?.stack ?? err}`);
        console.error(`verify-878: ${name} FAILED:`, err?.stack ?? err);
        await cdp.screenshot(path.join(evidence, `error-${name.replace(/\W+/g, '-')}.png`)).catch(() => {});
        if (process.env.V878_STOP_ON_ERROR) throw err;
      }
    };

    await cdp.waitFor(`!!document.querySelector('[data-rail-toggle]')`, { timeoutMs: 15_000, label: 'rail toggle' });
    if (await cdp.evaluate(`document.querySelector('[data-rail-toggle]').getAttribute('aria-expanded') !== 'true'`)) await cdp.click(`document.querySelector('[data-rail-toggle]')`);
    await openFile('other.txt');

    for (const [theme, themeLabel] of THEMES) {
      const T = (kind) => fileName(theme, kind);
      await switchTheme(cdp, theme, themeLabel);
      await sleep(600);

      await section(`${theme}-1-open`, async () => {
        const before = await cdp.evaluate(CODEMIRROR_CHUNKS);
        if (theme === 'dark') check('1 no CodeMirror chunk loaded before the first Markdown open', before.hits.length === 0, `${before.count} scripts scanned, CodeMirror in: ${JSON.stringify(before.hits)}`);
        await openFile(T('plain'));
        await waitEditor();
        check(`1 ${theme} Rendered view is editable`, await editable(), `${T('plain')} .cm-content contenteditable=true`);
        if (theme === 'dark') {
          const after = await cdp.evaluate(CODEMIRROR_CHUNKS);
          check('1 the editor chunk arrived with the first Markdown open', after.hits.length > 0, `${after.count} scripts scanned, CodeMirror in: ${JSON.stringify(after.hits)}`);
        }
        await shot(`878-${theme}-1-rendered.png`);
      });

      await section(`${theme}-2-edit-save`, async () => {
        const name = T('plain');
        check(`2 ${theme} clean tab is not marked unsaved`, !(await isDirty(name)), name);
        await caretAtLineEnd(SECOND);
        await typeText(EDIT);
        await waitDirty(name, true);
        check(`2 ${theme} dirty dot and "unsaved" in the tab name`, await isDirty(name), await cdp.evaluate(`${tabOf(name)}?.getAttribute('aria-label')`));
        const expected = Buffer.from(BODIES.plain.toString('utf8').replace(SECOND, SECOND + EDIT));
        const saved = await saveAndRead(name, expected);
        check(`2 ${theme} Ctrl+S writes only the edited paragraph`, saved.equals(expected), `${saved.length} bytes on disk, expected ${expected.length}`);
      });

      for (const kind of ['crlf', 'mixed']) {
        await section(`${theme}-3-${kind}`, async () => {
          const name = T(kind);
          await openFile(name);
          await waitEditor();
          await caretAtLineEnd(SECOND);
          await typeText(EDIT);
          await waitDirty(name, true);
          const expected = Buffer.from(BODIES[kind].toString('utf8').replace(SECOND, SECOND + EDIT));
          const saved = await saveAndRead(name, expected);
          check(`3 ${theme} ${kind} keeps its line endings`, saved.equals(expected), `${saved.length} bytes on disk, expected ${expected.length}; CRLF count ${saved.toString('utf8').split('\r\n').length - 1}, bare LF count ${saved.toString('utf8').replace(/\r\n/g, '').split('\n').length - 1}`);
        });
      }

      await section(`${theme}-4-source`, async () => {
        await openFile(T('plain'));
        await waitEditor();
        await cdp.click(SOURCE_TOGGLE);
        await cdp.waitFor(`${DOC_TEXT}.includes('# Fidelity title')`, { timeoutMs: 15_000, label: 'Source view shows the heading markup' });
        const text = await docText();
        check(`4 ${theme} Source shows the same text, editable`, text.includes(SECOND + EDIT) && (await editable()), `contains the edited paragraph and the "# " markup; ${text.split('\n').length} lines`);
        await shot(`878-${theme}-2-source.png`);
      });

      await section(`${theme}-5-toolbar`, async () => {
        const name = T('toolbar');
        await openFile(name);
        await waitEditor();
        await cdp.click(SOURCE_TOGGLE);
        await cdp.waitFor(`${DOC_TEXT}.includes('Toolbar first line')`, { timeoutMs: 15_000, label: 'toolbar file in Source view' });
        await cdp.click(`document.querySelector('.cm-line')`);
        await pressKey(cdp, ...KEYS.Home);
        for (const [level, prefix] of [[1, '# '], [2, '## '], [3, '### ']]) {
          await cdp.click(TOOLBAR('Heading'));
          await cdp.waitFor(`!!document.querySelector('[role="menuitem"]')`, { timeoutMs: 10_000, label: 'Heading menu open' });
          if (level === 1) await shot(`878-${theme}-3-toolbar-heading-menu.png`);
          await cdp.click(`[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent.trim() === 'Heading ${level}')`);
          await cdp.waitFor(`!document.querySelector('[role="menuitem"]')`, { timeoutMs: 10_000, label: 'Heading menu closed' });
          const first = (await docText()).split('\n')[0];
          check(`5 ${theme} Heading ${level} writes "${prefix}"`, first === `${prefix}Toolbar first line`, JSON.stringify(first));
        }
        await cdp.evaluate(`${EDITOR}.focus()`);
        await pressKey(cdp, ...KEYS.A, CTRL);
        await cdp.click(TOOLBAR('Bold'));
        await cdp.waitFor(`${DOC_TEXT}.includes('**')`, { timeoutMs: 10_000, label: 'Bold wrote **' });
        const bolded = await docText();
        check(`5 ${theme} Bold on a selection writes **`, bolded.startsWith('**') && bolded.trimEnd().endsWith('**'), JSON.stringify(bolded.slice(0, 40)));
        await shot(`878-${theme}-4-toolbar.png`);
      });

      await section(`${theme}-6-disk-change`, async () => {
        const name = T('disk');
        const diskPath = path.join(worktreePath, name);
        await openFile(name);
        await waitEditor();
        await caretAtLineEnd('Disk paragraph.');
        await typeText(EDIT);
        await waitDirty(name, true);
        const first = Buffer.from('Disk changed once\n\nDisk reload paragraph.\n');
        writeFileSync(diskPath, first);
        await cdp.waitFor(`!!(${BAR})`, { timeoutMs: 45_000, label: 'disk-change bar' });
        check(`6 ${theme} disk-change bar shows for a dirty tab`, true, (await cdp.evaluate(`${BAR}.textContent`)).replace(/\s+/g, ' ').trim());
        await shot(`878-${theme}-5-disk-change-bar.png`);
        await cdp.click(`(${buttonIn(BAR, 'Reload')})`);
        await cdp.waitFor(`!(${BAR})`, { timeoutMs: 15_000, label: 'bar gone after Reload' });
        await cdp.waitFor(`${DOC_TEXT}.includes('Disk reload paragraph.')`, { timeoutMs: 15_000, label: 'editor shows the disk content' });
        const reloaded = await docText();
        check(`6 ${theme} Reload restores the disk content`, reloaded.includes('Disk reload paragraph.') && !reloaded.includes(EDIT.trim()) && !(await isDirty(name)), JSON.stringify(reloaded.slice(0, 60)));

        await caretAtLineEnd('Disk reload paragraph.');
        await typeText(' MINE');
        await waitDirty(name, true);
        const second = Buffer.from('Disk changed twice\n\nDisk keep paragraph.\n');
        writeFileSync(diskPath, second);
        await cdp.waitFor(`!!(${BAR})`, { timeoutMs: 45_000, label: 'disk-change bar again' });
        await cdp.click(`(${buttonIn(BAR, 'Keep mine')})`);
        await cdp.waitFor(`!(${BAR})`, { timeoutMs: 15_000, label: 'bar gone after Keep mine' });
        const kept = await docText();
        check(`6 ${theme} Keep mine keeps the edits and writes nothing`, kept.includes('Disk reload paragraph. MINE') && (await isDirty(name)) && onDisk(name).equals(second), JSON.stringify(kept.slice(0, 60)));
      });

      await section(`${theme}-7-close-prompt`, async () => {
        const name = T('close');
        await openFile(name);
        await waitEditor();
        await caretAtLineEnd('Close paragraph.');
        await typeText(EDIT);
        await waitDirty(name, true);
        const closeButton = `${tabOf(name)}.closest('[role="presentation"]').querySelector('[data-panel-close]')`;
        await cdp.click(closeButton);
        await cdp.waitFor(`!!(${DIALOG})`, { timeoutMs: 15_000, label: 'close prompt' });
        const labels = await cdp.evaluate(`[...(${DIALOG}).querySelectorAll('button')].map((b) => b.textContent.trim())`);
        check(`7 ${theme} close prompt offers Save / Don't save / Cancel`, ['Save', "Don't save", 'Cancel'].every((l) => labels.includes(l)), JSON.stringify(labels));
        await shot(`878-${theme}-6-close-prompt.png`);
        await cdp.click(`(${buttonIn(DIALOG, 'Cancel')})`);
        await cdp.waitFor(`!(${DIALOG})`, { timeoutMs: 15_000, label: 'prompt closed by Cancel' });
        check(`7 ${theme} Cancel keeps the dirty tab open`, await isDirty(name), name);
        await cdp.click(closeButton);
        await cdp.waitFor(`!!(${DIALOG})`, { timeoutMs: 15_000, label: 'close prompt again' });
        await cdp.click(`(${buttonIn(DIALOG, "Don't save")})`);
        await cdp.waitFor(`!(${tabOf(name)})`, { timeoutMs: 15_000, label: 'tab closed by Don\'t save' });
        check(`7 ${theme} Don't save closes the tab and leaves the file alone`, onDisk(name).equals(BODIES.close), `${onDisk(name).length} bytes on disk`);
      });

      await section(`${theme}-8-invalid-utf8`, async () => {
        const name = T('bad');
        await openFile(name);
        await sleep(2_500);
        const state = await cdp.evaluate(`({ editable: ${EDITOR}?.getAttribute('contenteditable') === 'true', pane: (document.querySelector('[role="tabpanel"]')?.textContent ?? '').replace(/\\s+/g, ' ').trim().slice(0, 200) })`);
        check(`8 ${theme} invalid UTF-8 .md opens read-only`, state.editable === false && onDisk(name).equals(BODIES.bad), `editable=${state.editable}; pane: ${state.pane}`);
        await shot(`878-${theme}-7-invalid-utf8.png`);
      });
    }

    const registryAfter = realRegistryHash();
    check('real %APPDATA%\\refract-tauri\\registry.json untouched', registryAfter === registryBefore, `before ${registryBefore}, after ${registryAfter}`);
  } catch (err) {
    failures.push(`ERROR ${err?.stack ?? err}`);
    if (cdp) await cdp.screenshot(path.join(evidence, 'error.png')).catch(() => {});
    console.error('verify-878: FAILED:', err?.stack ?? err);
  } finally {
    writeFileSync(path.join(evidence, 'report.json'), JSON.stringify({ gitHead: headSha, findings, failures, exitCode: failures.length ? 1 : 0 }, null, 2));
    if (cdp) cdp.close();
    if (child) await stopLauncher(child).catch(() => {});
    try {
      if (dirs.exe && existsSync(path.join(dirs.exe, 'app.log'))) copyFileSync(path.join(dirs.exe, 'app.log'), path.join(evidence, 'app.log'));
    } catch {}
    for (const d of Object.values(dirs)) await safeRmSync(d);
    process.exitCode = failures.length ? 1 : 0;
  }
}

main();

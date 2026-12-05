#!/usr/bin/env node
// Live CDP check for Director mode. A fake omp plays the agent and records the argv and `--config` overlays each launch was
// really started with; that argv is the only place a restricted tool list is observable without a model turn.
// A failed Director list build starts no process; the Rust unit test a_director_profile_with_no_list_fails_the_launch covers that, not this live check.
// Usage: REFRACT_2672_ROOT=<task folder> REFRACT_2672_EXE=<private exe copy> node scripts/verify-tauri-2672.mjs

import { mkdirSync, writeFileSync, readFileSync, existsSync, appendFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, getFreePort, waitForCdpTarget, isTargetOwningPort, assertExeMatchesProcess, stopLauncher, sleep } from './verify-tauri-cdp.mjs';
import { gitHead, buildLauncher, makeScratchRepo, sha256OfFile } from './verify-tauri-scratch-helpers.mjs';
import { buildOmpShim, launchBuiltExeWithEnv } from './verify-941-stage-naming-helpers.mjs';
import { addRepository, clickQuickCreate } from './verify-tauri-session-list-helpers.mjs';
import { latestSessionIdAndName, waitForSessionStatus } from './verify-tauri-560-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const ROOT = process.env.REFRACT_2672_ROOT;
const EXE = process.env.REFRACT_2672_EXE;
if (!ROOT || !EXE || !path.isAbsolute(ROOT) || !path.isAbsolute(EXE)) throw new Error('set absolute REFRACT_2672_ROOT and REFRACT_2672_EXE');
const EVIDENCE = path.join(ROOT, 'evidence');
for (const d of ['data', 'import', 'shim', 'launcher', 'repo', 'fake', 'evidence']) mkdirSync(path.join(ROOT, d), { recursive: true });

const FULL_LIST = 'read,grep,glob,find,ast_grep,web_search,task,wait,todo';
const STRICT_LIST = 'task,wait,todo';
const WRITE_TOOLS = ['edit', 'write', 'ast_edit', 'bash'];
const READ_TOOLS = ['read', 'grep', 'glob', 'find', 'ast_grep', 'web_search'];
const HOST_TOOLS = ['refract_create_session', 'refract_send_session_message', 'refract_checklist', 'refract_ask'];
const MCP_NAMES = ['mcp__scratch__lookup', 'mcp__scratch__publish'];

const transcript = [];
const failures = [];
const log = (step, value) => transcript.push({ step, at: new Date().toISOString(), value });
const check = (ok, what, detail) => {
  log(`${ok ? 'PASS' : 'FAIL'}: ${what}`, detail);
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`);
  if (!ok) failures.push(`${what}: ${JSON.stringify(detail)}`);
};

const MODE_CHIP = `document.querySelector('button[aria-label$="working mode"], button[aria-label*="working mode."]')`;

async function main() {
  const dataDir = path.join(ROOT, 'data');
  const debugLog = path.join(ROOT, 'fake', 'invocations.log');
  const recordFile = path.join(ROOT, 'fake', 'host-tools.jsonl');
  const dumpFile = path.join(ROOT, 'fake', 'dump-tools.json');
  const storeFile = path.join(ROOT, 'fake', 'config-store.json');
  const catalogFile = path.join(__dirname, 'fixtures', 'model-catalogs', 'chat-1069.json');
  for (const f of [debugLog, recordFile]) writeFileSync(f, '');
  writeFileSync(storeFile, JSON.stringify({ modelRoles: { default: 'github-copilot/claude-fable-5' } }));
  const repoDir = makeScratchRepo(path.join(ROOT, 'repo'), 'verify-2672');
  const repoName = path.basename(repoDir);
  const shimDir = path.join(ROOT, 'shim');
  buildOmpShim(shimDir);
  const launcherExe = buildLauncher(path.join(ROOT, 'launcher'));
  const env = {
    REFRACT_FAKE_OMP_SCRIPT: path.join(__dirname, 'verify-tauri-fake-omp.mjs'),
    REFRACT_FAKE_OMP_NODE: process.execPath,
    REFRACT_FAKE_OMP_SCENARIO: 'conversations-1861',
    REFRACT_FAKE_OMP_SERVE_ROOT: path.join(ROOT, 'fake', 'serve'),
    REFRACT_FAKE_OMP_SERVE_DUMP_TOOLS_FILE: dumpFile,
    REFRACT_FAKE_OMP_DEBUG_LOG: debugLog,
    REFRACT_FAKE_OMP_HOST_TOOL_RECORD: recordFile,
    REFRACT_FAKE_OMP_CONFIG_STORE: storeFile,
    REFRACT_FAKE_OMP_MODEL_CATALOG: catalogFile
  };
  const exeSha = sha256OfFile(EXE);
  log('provenance', { gitHead: gitHead(REPO_ROOT), exe: EXE, exeSha256: exeSha, dataDir });

  /** Every Session launch of the fake omp: one-shot `config`/`models` calls and the readiness probe are not launches. */
  const launches = () =>
    readFileSync(debugLog, 'utf8')
      .split('\n')
      .map((l) => /^pid=(\d+) argv=(\[.*\]) cwd=/.exec(l))
      .filter(Boolean)
      .map((m) => ({ pid: Number(m[1]), argv: JSON.parse(m[2]) }))
      .filter((l) => l.argv.includes('rpc-ui') && !l.argv.includes('--no-session'));
  const overlays = (pid) =>
    readFileSync(debugLog, 'utf8')
      .split('\n')
      .filter((l) => l.startsWith(`pid=${pid} CONFIG-OVERLAY `))
      .map((l) => JSON.parse(l.slice(`pid=${pid} CONFIG-OVERLAY `.length)));
  const toolsOf = (launch) => {
    const at = launch.argv.indexOf('--tools');
    return at < 0 ? null : launch.argv[at + 1];
  };
  const hostToolText = (pid) =>
    readFileSync(recordFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .filter((r) => r.pid === pid && r.frame.type === 'set_host_tools')
      .map((r) => JSON.stringify(r.frame))
      .join('');
  const received = (pid) =>
    readFileSync(debugLog, 'utf8')
      .split('\n')
      .filter((l) => l.startsWith(`pid=${pid} RECV `))
      .map((l) => l.slice(`pid=${pid} RECV `.length));

  const started = await launchApp();
  const { cdp } = started;
  const shot = (name) => cdp.screenshot(path.join(EVIDENCE, name));
  try {
    await cdp.waitFor(`(() => { const b = document.querySelector('[data-readiness-primary]'); return b && b.getAttribute('aria-disabled') !== 'true' && !b.disabled; })()`, { timeoutMs: 60_000, label: 'Readiness green' });
    await addRepository(cdp, repoDir);
    const rowCount = `(Array.from(document.querySelectorAll('[data-repository-id]')).find((el) => el.textContent.includes(${JSON.stringify(repoName)}))?.querySelectorAll('li').length ?? 0)`;
    const rowsBefore = await cdp.evaluate(rowCount);
    await clickQuickCreate(cdp, repoName);
    const declineTrust = `Array.from(document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')).find((b) => b.textContent.trim() === 'Start without trusting')`;
    await cdp.waitFor(`!!${declineTrust}`, { timeoutMs: 15_000, label: 'trust prompt shown' });
    await cdp.click(declineTrust);
    await cdp.waitFor(`(() => { const msg = document.querySelector('[aria-label="Message"]'); return ${rowCount} > ${rowsBefore} && !!msg && !msg.disabled; })()`, { timeoutMs: 60_000, label: 'Session row added and composer enabled' });
    const session = await latestSessionIdAndName(cdp, repoName, []);
    await waitForSessionStatus(cdp, session.id, 'idle');
    const standard = launches().at(-1);
    check(standard && toolsOf(standard) === null, 'a Staff (Standard) launch passes no --tools, so every built-in tool stays', { argv: standard?.argv });

    /** chat.send calls the app has finished, from its log. */
    const chatSends = () => (readFileSync(path.join(ROOT, 'app.log'), 'utf8').match(/refract_request chat\.send ->/g) ?? []).length;
    /**
     * Types a slash command; a first Enter may only complete the command menu, so a second goes only if text is left.
     * `/director` is held until the launch has settled its MCP tools (up to 20 s with no remembered list), and the composer
     * keeps its draft until that send returns, so the next command is typed only once this one has.
     */
    const slash = async (text) => {
      const sendsBefore = chatSends();
      await cdp.typeIntoByLabel('Message', text);
      await sleep(400);
      await cdp.pressEnter();
      await sleep(900);
      const left = await cdp.evaluate(`document.querySelector('[aria-label="Message"]')?.value ?? ''`);
      if (left.trim() !== '') await cdp.pressEnter();
      const deadline = Date.now() + 60_000;
      while (chatSends() === sendsBefore) {
        if (Date.now() > deadline) throw new Error(`${text}: chat.send never returned`);
        await sleep(250);
      }
    };
    const chipText = () => cdp.evaluate(`${MODE_CHIP}?.getAttribute('aria-label') ?? null`);
    const waitLaunches = async (count, label) => {
      const deadline = Date.now() + 90_000;
      while (launches().length < count) {
        if (Date.now() > deadline) throw new Error(`${label}: only ${launches().length} launches, wanted ${count}`);
        await sleep(300);
      }
      await sleep(500);
    };
    const waitMode = (name) => cdp.waitFor(`${MODE_CHIP}?.getAttribute('aria-label')?.startsWith(${JSON.stringify(name)})`, { timeoutMs: 60_000, label: `mode chip ${name}` });
    const openSettings = async (section) => {
      await cdp.click(`document.querySelector('[aria-label="Settings"]')`);
      await cdp.waitFor(`!!document.querySelector('[aria-label="Back to chat"]')`, { timeoutMs: 15_000, label: 'Settings opened' });
      await cdp.click(`Array.from(document.querySelectorAll('nav[aria-label="Settings sections"] button')).find((el) => el.textContent.trim() === ${JSON.stringify(section)})`);
    };
    const closeSettings = async () => {
      await cdp.click(`document.querySelector('[aria-label="Back to chat"]')`);
      await cdp.waitFor(`!!document.querySelector('[aria-label="Message"]')`, { timeoutMs: 15_000, label: 'chat back' });
    };
    const setStrict = async (on) => {
      await openSettings('Sessions');
      const sel = `document.getElementById('director-strict-toggle')`;
      await cdp.waitFor(`!!${sel}`, { timeoutMs: 15_000, label: 'Strict toggle mounted' });
      await cdp.evaluate(`${sel}.scrollIntoView({ block: 'center' })`);
      await sleep(300);
      if ((await cdp.evaluate(`${sel}.getAttribute('aria-checked') === 'true'`)) !== on) await cdp.click(sel);
      await cdp.waitFor(`${sel}.getAttribute('aria-checked') === ${JSON.stringify(String(on))}`, { timeoutMs: 10_000, label: `Strict ${on}` });
      await closeSettings();
    };

    // A failed list build starts no process; a Rust unit test covers it rather than a second exe with an emptied list.
    log('SC-175 covered by unit test', 'src-tauri/src/omp/process_args.test.rs: a_director_profile_with_no_list_fails_the_launch; build_args runs (and its error returns) before the spawn in process.rs');
    console.log('COVERED BY UNIT TEST (not run live): a Director launch whose tool list cannot be built starts no process (SC-175, FR-684): a_director_profile_with_no_list_fails_the_launch');

    // 1: /director -> Director chip, one restart, the restricted list, host tools intact. No MCP tools exist yet.
    const beforeDirector = launches().length;
    await slash('/director');
    await waitMode('Director mode');
    await waitLaunches(beforeDirector + 1, 'director launch');
    await shot('01-director-chip.png');
    const director = launches().at(-1);
    check(launches().length === beforeDirector + 1, 'entering Director restarts omp exactly once when no MCP tool exists', { launches: launches().length - beforeDirector });
    check(toolsOf(director) === FULL_LIST, 'Director --tools is exactly the read tools, task, wait and todo (FR-684, SC-170)', { tools: toolsOf(director) });
    const listed = (toolsOf(director) ?? '').split(',');
    check(WRITE_TOOLS.every((t) => !listed.includes(t)), 'the Director list has no edit, write, ast_edit or bash (SC-172)', { listed });
    // A first Director launch in a Project holds for its MCP servers to join (up to 20 s) before the host tools are registered.
    for (let i = 0; i < 160 && !HOST_TOOLS.every((t) => hostToolText(director.pid).includes(t)); i++) await sleep(250);
    check(HOST_TOOLS.every((t) => hostToolText(director.pid).includes(t)), 'the Refract host tools are still registered for the Director launch (FR-692)', { frame: hostToolText(director.pid).slice(0, 400) });
    check(JSON.stringify(await chipText()).includes('Director mode'), 'the mode chip reads Director', await chipText());

    // 2 (Staff still works): leaving Director returns to a launch with no tool limit, which is what a task subagent inherits.
    const beforeOff = launches().length;
    await slash('/director off');
    await waitLaunches(beforeOff + 1, 'director off');
    await waitMode('Interactive');
    check(toolsOf(launches().at(-1)) === null, 'after /director off the launch carries no --tools, so Staff keeps edit, write and bash', { argv: launches().at(-1).argv });

    // 3: Strict removes the read tools at the next Director launch and Strict off brings them back.
    await setStrict(true);
    let n = launches().length;
    await slash('/director');
    await waitLaunches(n + 1, 'strict director');
    await waitMode('Director mode');
    await shot('03-strict-chip.png');
    check(toolsOf(launches().at(-1)) === STRICT_LIST, 'Strict Director --tools is exactly task, wait and todo (FR-685, SC-171)', { tools: toolsOf(launches().at(-1)) });
    check(READ_TOOLS.every((t) => !(toolsOf(launches().at(-1)) ?? '').split(',').includes(t)), 'Strict lists none of read, grep, glob, find, ast_grep, web_search', {});
    check((await chipText()).includes('Strict'), 'the chip says Strict in words', await chipText());
    n = launches().length;
    await slash('/director off');
    await waitLaunches(n + 1, 'strict director off');
    await setStrict(false);
    n = launches().length;
    await slash('/director');
    await waitLaunches(n + 1, 'director again');
    check(toolsOf(launches().at(-1)) === FULL_LIST, 'with Strict off the read tools are back after the next launch (SC-171)', { tools: toolsOf(launches().at(-1)) });
    n = launches().length;
    await slash('/director off');
    await waitLaunches(n + 1, 'director off 2');

    // 4: roles store and read back; Staff left blank says it follows Task; Director mode applies the Director model and off restores the earlier one.
    const setRole = (role, value) => cdp.evaluate(`window.refract.modelRoles.set(${JSON.stringify(role)}, ${JSON.stringify(value)})`);
    const roles = async () => (await cdp.evaluate(`window.refract.modelRoles.list()`)).value;
    log('roles set', [await setRole('director', 'anthropic/claude-opus-5.5'), await setRole('manager', 'anthropic/claude-haiku-5.5'), await setRole('staff', 'github-copilot/gpt-5.6-terra')]);
    let stored = await roles();
    check(stored.director === 'anthropic/claude-opus-5.5' && stored.manager === 'anthropic/claude-haiku-5.5' && stored.staff === 'github-copilot/gpt-5.6-terra', 'Director, Manager and Staff each store and read back (FR-689, SC-173)', stored);
    await setRole('staff', null);
    stored = await roles();
    check(stored.staff === undefined || stored.staff === '', 'clearing Staff reads back blank', stored);
    await openSettings('Models');
    await cdp.waitFor(`!!document.getElementById('model-role-staff-current')`, { timeoutMs: 20_000, label: 'Staff row mounted' });
    const rowText = (role) => cdp.evaluate(`document.getElementById('model-role-${role}-current')?.textContent.trim() ?? null`);
    await cdp.waitFor(`document.getElementById('model-role-director-current')?.textContent.includes('Claude Opus 5.5')`, { timeoutMs: 20_000, label: 'Director row shows its model' });
    const staffDescription = await cdp.evaluate(`document.getElementById('model-role-staff-description')?.textContent.trim() ?? null`);
    // The Staff row sits below the fold; a mouse event outside the viewport hits nothing, so it is scrolled into view first.
    const changeButton = `document.getElementById('model-role-staff-change')`;
    const pickerTrigger = `document.querySelector('[aria-label="Change Staff model"]')`;
    await cdp.evaluate(`${changeButton}.scrollIntoView({ block: 'center' })`);
    await sleep(300);
    await cdp.click(changeButton);
    try {
      await cdp.waitFor(`!!${pickerTrigger}`, { timeoutMs: 10_000, label: 'Staff picker trigger mounted' });
    } catch (err) {
      await shot('04a-staff-picker-missing.png');
      throw err;
    }
    await cdp.click(pickerTrigger);
    await cdp.waitFor(`document.querySelectorAll('[role="option"]').length > 0`, { timeoutMs: 10_000, label: 'Staff picker options' });
    const blankOption = await cdp.evaluate(`document.querySelector('[role="option"]')?.textContent.trim() ?? null`);
    await shot('04a-staff-picker.png');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
    check((blankOption ?? '').includes('Follows Task') && (staffDescription ?? '').includes('falls back to Task') && (await rowText('staff')).includes('Follows Task'), 'Staff left blank shows that it follows Task in its option, description and summary (FR-689, SC-173)', { blankOption, description: staffDescription, summary: await rowText('staff') });
    check((await rowText('director')).includes('Claude Opus 5.5') && (await rowText('manager')).includes('Claude Haiku 5.5'), 'Settings shows the stored Director and Manager models', { director: await rowText('director'), manager: await rowText('manager') });
    await shot('04-models.png');
    await closeSettings();
    const switchFrames = (pid) => received(pid).filter((f) => /@\w+/.test(f) && /switch|set_model|cycle_model/.test(f));
    n = launches().length;
    await slash('/director');
    await waitLaunches(n + 1, 'director with role');
    await sleep(2500);
    const withRole = launches().at(-1);
    const directorSwitched = received(withRole.pid).some((f) => f.includes('@director'));
    check(directorSwitched, 'entering Director switches to the Director model role (FR-690, SC-174)', { frames: switchFrames(withRole.pid) });
    // The fake omp never records the switch it is sent; real omp writes a model_change entry, which is how Refract learns the Session is on the role.
    appendFileSync(newestConversationFile(), `${JSON.stringify({ type: 'model_change', id: 'mc-director', timestamp: new Date().toISOString(), model: 'anthropic/claude-opus-5.5', role: 'director', resolvedModelIsFallback: false })}\n`);
    n = launches().length;
    await slash('/director off');
    await waitLaunches(n + 1, 'director off 3');
    await sleep(2500);
    const restored = launches().at(-1);
    log('restored launch frames', received(restored.pid));
    check(received(restored.pid).some((f) => /\/switch @(?!director)\w+/.test(f)), '/director off queues the earlier role back and never leaves the Session on the director role (FR-691)', { frames: switchFrames(restored.pid) });

    // MCP denial: the first Director launch after the names appear relaunches once with every name denied.
    writeFileSync(dumpFile, JSON.stringify([...READ_TOOLS, ...MCP_NAMES]));
    n = launches().length;
    await slash('/director');
    await waitLaunches(n + 2, 'director with MCP tools');
    await waitMode('Director mode');
    const pair = launches().slice(n);
    const withOverlay = pair.at(-1);
    const body = overlays(withOverlay.pid).map((o) => o.content).join('\n');
    check(MCP_NAMES.every((name) => body.includes(`"${name}": deny`)), 'the relaunched Director carries an overlay that denies every MCP tool by exact name (FR-687, SC-172)', { overlays: overlays(withOverlay.pid) });
    check(pair.length === 2 && overlays(pair[0].pid).every((o) => !o.content.includes('mcp__')), 'the first launch of that pair had no overlay and the restart happened once (FR-697)', { launches: pair.map((l) => l.pid) });
    check(toolsOf(withOverlay) === FULL_LIST, 'the MCP relaunch keeps the Director tool list', { tools: toolsOf(withOverlay) });
    await shot('05-mcp-director.png');
    check(!JSON.stringify(withOverlay.argv).includes('mcp__'), 'no MCP tool is named on the argv as allowed', {});
    n = launches().length;
    await slash('/director off');
    await waitLaunches(n + 1, 'final off');
    check(overlays(launches().at(-1).pid).every((o) => !o.content.includes('mcp__')), 'a Standard launch carries no MCP denial overlay (FR-687)', {});
  } finally {
    await cdp.close?.();
    await stopLauncher(started.child);
  }

  /** The conversation file the fake omp most recently opened for a launch. */
  function newestConversationFile() {
    const serveRoot = path.join(ROOT, 'fake', 'serve');
    const files = readdirSync(serveRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .flatMap((d) => readdirSync(path.join(serveRoot, d.name)).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(serveRoot, d.name, f)));
    if (files.length === 0) throw new Error(`no conversation file under ${serveRoot}`);
    return files.map((f) => ({ f, t: statSync(f).mtimeMs })).sort((a, b) => b.t - a.t)[0].f;
  }

  async function launchApp() {
    const port = await getFreePort();
    const app = await launchBuiltExeWithEnv(launcherExe, EXE, { port, dataDir, importSourceDir: path.join(ROOT, 'import'), pathPrepend: shimDir, logFile: path.join(ROOT, 'app.log'), extraEnv: env });
    const session = await CdpSession.connect(await waitForCdpTarget(port, { timeoutMs: 60_000 }));
    if (!isTargetOwningPort(port, app.targetPid)) throw new Error(`CDP target on port ${port} is not owned by pid ${app.targetPid}`);
    try {
      assertExeMatchesProcess(app.targetPid, EXE, exeSha);
      check(true, 'the running process is the exe copy this run hashed', { pid: app.targetPid, exeSha });
    } catch (err) {
      check(false, 'the running process is the exe copy this run hashed', String(err));
    }
    return { ...app, cdp: session };
  }
}

let crashed = null;
try {
  await main();
} catch (err) {
  crashed = err;
  console.error(err);
  log('CRASH', String(err?.stack ?? err));
}
writeFileSync(path.join(EVIDENCE, 'transcript.json'), JSON.stringify(transcript, null, 2));
if (existsSync(path.join(ROOT, 'fake', 'invocations.log'))) writeFileSync(path.join(EVIDENCE, 'invocations.log'), readFileSync(path.join(ROOT, 'fake', 'invocations.log')));
console.log(failures.length === 0 && !crashed ? 'RESULT: PASS' : `RESULT: FAIL (${failures.length} failed${crashed ? ', crashed' : ''})`);
process.exit(failures.length === 0 && !crashed ? 0 : 1);

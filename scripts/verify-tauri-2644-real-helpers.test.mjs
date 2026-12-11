import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promptFrames, modelRequestsFor, reaperLines, foreignSessions, freshDataProblems, isUnderScratch, assertUnderScratch, isInside, parseProcessList, leftoverScratchPids, buildWrapperEnv, parseJsonl, wholeSecond, isoZ, reaperReport, exeStaleFiles, packageJsonChangedOutsideScripts, spawnRecord, isolationProblems, agentDbProblems, userOmpLeaks, quitConfirmAction, quitVerdict, relaunchVerdict, QUIT_DEADLINE_MS, PROBE_TIMED_OUT, dialogButtonsFromProbe, aliveSpawnPids, dirtyOutsideDocs, priorFireVerdict, steerVerdict, childRequestHeld, lastTurnEnd, idleReStopVerdict, quietVerdict, runNowVerdict, IDLE_DEADLINE_MS } from './verify-tauri-2644-real-helpers.mjs';

const wire = (dir, frame, extra = {}) => ({ at: 100, dir, frame, ...extra });
const envelope = (item, trigger) => `<checklist-item checklist="p1" item="${item}" rev="3" action="complete" trigger="${trigger}">\ngo\n</checklist-item>`;

test('promptFrames returns only Refract prompts for the item and trigger, never omp-side frames', () => {
  const lines = [
    wire('refract->omp', { type: 'prompt', message: envelope('i2', 'scheduled'), streamingBehavior: 'steer' }),
    wire('refract->omp', { type: 'prompt', message: envelope('i3', 'scheduled') }),
    wire('omp->refract', { type: 'prompt', message: envelope('i2', 'scheduled') }),
    wire('refract->omp', { type: 'get_state' })
  ];
  const hits = promptFrames(lines, { itemId: 'i2', trigger: 'scheduled' });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].frame.streamingBehavior, 'steer');
});

test('promptFrames honours since, so an earlier prompt for the same item is not counted', () => {
  const lines = [{ ...wire('refract->omp', { type: 'prompt', message: envelope('i2', 'scheduled') }), at: 50 }];
  assert.equal(promptFrames(lines, { itemId: 'i2', since: 60 }).length, 0);
  assert.equal(promptFrames(lines, { itemId: 'i2', since: 50 }).length, 1);
});

test('an id that is a prefix of another does not match (item="i1" vs item="i12")', () => {
  const lines = [wire('refract->omp', { type: 'prompt', message: envelope('i12', 'scheduled') })];
  assert.equal(promptFrames(lines, { itemId: 'i1' }).length, 0);
});

test('modelRequestsFor needs both the item and the trigger in a user message', () => {
  const requests = [
    { at: 10, users: ['hello'] },
    { at: 20, users: [envelope('i2', 'runNow')] },
    { at: 30, users: ['x', envelope('i2', 'scheduled')] }
  ];
  assert.deepEqual(modelRequestsFor(requests, 'i2', 'scheduled').map((r) => r.at), [30]);
  assert.deepEqual(modelRequestsFor(requests, 'i2', 'scheduled', 31), []);
});

test('modelRequestsFor ignores an envelope that only sits in the history before a later user message', () => {
  const requests = [{ at: 40, users: [envelope('i2', 'scheduled'), 'a later, unrelated message'] }];
  assert.deepEqual(modelRequestsFor(requests, 'i2', 'scheduled'), []);
});

const HOME = 'C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live/home';
const PROFILE = 'refract-2644-verify';
const goodSpawn = (pid) => spawnRecord(buildWrapperEnv({ PATH: 'p', GITHUB_TOKEN: 'secret' }, HOME, PROFILE), 'C:/bin/omp.exe', pid);

test('spawnRecord logs the pid, the omp exe, the six per-user locations and the real-omp-path scan only', () => {
  const record = goodSpawn(7);
  assert.deepEqual(Object.keys(record).sort(), ['APPDATA', 'COPILOT_HOME', 'HOME', 'LOCALAPPDATA', 'OMP_PROFILE', 'USERPROFILE', 'ompExe', 'pid', 'userOmpArgCount', 'userOmpEnvKeys'].sort());
  assert.ok(!JSON.stringify(record).includes('secret'));
});

test('userOmpLeaks names env keys and counts argv values that point into the real .omp, whatever the slash or case, without logging values', () => {
  const leaks = userOmpLeaks(['--x', 'c:\\users\\SHOPWOOD\\.omp\\agent', 'C:/Users/shopwood/.omp/profiles', '--model'], { PATH: 'C:\\Users\\shopwood\\.OMP\\bin;C:\\bin', HOME: HOME, TOKEN: 'abc' });
  assert.deepEqual(leaks, { userOmpEnvKeys: ['PATH'], userOmpArgCount: 2 });
  assert.deepEqual(userOmpLeaks(['--model', 'm'], { HOME }), { userOmpEnvKeys: [], userOmpArgCount: 0 });
  assert.ok(!JSON.stringify(spawnRecord({ ...buildWrapperEnv({}, HOME, PROFILE), SECRET: 'C:/Users/shopwood/.omp/key' }, 'omp.exe', 1, [])).includes('key'));
});

test('isolationProblems fails a spawn that was handed a path into the real .omp, or logged no scan', () => {
  const env = buildWrapperEnv({ PATH: 'C:\\Users\\shopwood\\.omp\\bin' }, HOME, PROFILE);
  const leakyEnv = spawnRecord(env, 'C:/bin/omp.exe', 8, []);
  const leakyArg = spawnRecord(buildWrapperEnv({}, HOME, PROFILE), 'C:/bin/omp.exe', 9, ['--agent-dir', 'C:/Users/shopwood/.omp/agent']);
  const { userOmpEnvKeys: _k, userOmpArgCount: _c, ...unscanned } = goodSpawn(10);
  assert.equal(isolationProblems([leakyEnv], { home: HOME, profile: PROFILE }).length, 1);
  assert.equal(isolationProblems([leakyArg], { home: HOME, profile: PROFILE }).length, 1);
  assert.equal(isolationProblems([unscanned], { home: HOME, profile: PROFILE }).length, 1);
});

test('isolationProblems passes spawns that all ran in the scratch home and profile', () => {
  assert.deepEqual(isolationProblems([goodSpawn(1), goodSpawn(2)], { home: HOME, profile: PROFILE }), []);
});

test('isolationProblems fails with no spawn, a real home, a real profile or a real appdata', () => {
  assert.equal(isolationProblems([], { home: HOME, profile: PROFILE }).length, 1);
  const real = { ...goodSpawn(3), HOME: 'C:/Users/shopwood', USERPROFILE: 'C:/Users/shopwood' };
  assert.equal(isolationProblems([goodSpawn(1), real], { home: HOME, profile: PROFILE }).length, 2);
  assert.equal(isolationProblems([{ ...goodSpawn(4), OMP_PROFILE: 'default' }], { home: HOME, profile: PROFILE }).length, 1);
  assert.equal(isolationProblems([{ ...goodSpawn(5), APPDATA: 'C:\\Users\\shopwood\\AppData\\Roaming' }], { home: HOME, profile: PROFILE }).length, 1);
  assert.equal(isolationProblems([{ pid: 6 }], { home: HOME, profile: PROFILE }).length, 7);
});

test('agentDbProblems needs a db file written at or after the first launch', () => {
  assert.equal(agentDbProblems([], 100).length, 1);
  assert.equal(agentDbProblems([{ path: 'a', mtimeMs: 99 }], 100).length, 1);
  assert.deepEqual(agentDbProblems([{ path: 'a', mtimeMs: 50 }, { path: 'a-wal', mtimeMs: 100 }], 100), []);
});

test('quitConfirmAction presses Don\'t save once when the dialog is up, and sends nothing when there is no prompt', () => {
  assert.deepEqual(quitConfirmAction({ dialogButtons: ['Cancel', "Don't save", 'Save all'], confirmed: false }), { via: 'dialog-button', label: "Don't save" });
  assert.deepEqual(quitConfirmAction({ dialogButtons: ['Cancel', "Don't save", 'Save all'], confirmed: true }), { via: 'wait' });
  assert.deepEqual(quitConfirmAction({ dialogButtons: [], confirmed: false }), { via: 'wait' });
});

test('quitConfirmAction treats an unreadable page (CDP gone after the close) as the expected disconnect, not a prompt or a failure', () => {
  assert.deepEqual(quitConfirmAction({ dialogButtons: null, confirmed: false }), { via: 'disconnected' });
});

const quit = { closeMainWindow: 'True', confirmedVia: [] };

test('quitVerdict passes the no-prompt path as auto-allowed with no control pressed', () => {
  assert.deepEqual(quitVerdict({ ...quit, exitMs: 4_000 }), { ok: true, quitGracefully: true, exitMs: 4_000, path: 'auto-allowed', confirmedVia: [], problems: [], observations: [] });
});

test('quitVerdict names the path prompt-confirmed when a control was pressed', () => {
  const verdict = quitVerdict({ ...quit, confirmedVia: ["Don't save"], exitMs: 4_000 });
  assert.equal(verdict.path, 'prompt-confirmed');
  assert.equal(verdict.ok, true);
});

test('quitVerdict passes an exit at 35 s but records a possible slow stop', () => {
  const verdict = quitVerdict({ ...quit, exitMs: 35_000 });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.observations.length, 1);
  assert.match(verdict.observations[0], /possible slow stop/);
});

test('quitVerdict fails a process still running at the 45 s deadline', () => {
  const verdict = quitVerdict({ ...quit, exitMs: null });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.quitGracefully, false);
  assert.equal(quitVerdict({ ...quit, exitMs: QUIT_DEADLINE_MS + 1 }).ok, false);
  assert.equal(quitVerdict({ ...quit, exitMs: QUIT_DEADLINE_MS }).ok, true);
});

test('quitVerdict fails when CloseMainWindow() did not return True', () => {
  assert.equal(quitVerdict({ ...quit, closeMainWindow: 'False', exitMs: 2_000 }).ok, false);
  assert.equal(quitVerdict({ ...quit, closeMainWindow: '', exitMs: 2_000 }).ok, false);
});

const scheduled = (item, at) => ({ at, users: [`<checklist-item item="${item}" trigger="scheduled">`] });
const times = { stoppedAt: 100, relaunchStartedAt: 200, readyAt: 300, dueAt: 400 };

test('relaunchVerdict passes one fire after the relaunch with the app back before the step was due', () => {
  assert.deepEqual(relaunchVerdict([scheduled('i4', 410)], 'i4', times), { ok: true, fired: 1, problems: [] });
});

test('relaunchVerdict fails a step that never fired, fired twice, fired before the relaunch, or whose app came back late', () => {
  assert.equal(relaunchVerdict([], 'i4', times).ok, false);
  assert.equal(relaunchVerdict([scheduled('i4', 410), scheduled('i4', 420)], 'i4', times).fired, 2);
  assert.equal(relaunchVerdict([scheduled('i4', 410), scheduled('i4', 420)], 'i4', times).ok, false);
  assert.equal(relaunchVerdict([scheduled('i4', 150)], 'i4', times).ok, false);
  assert.equal(relaunchVerdict([scheduled('i4', 410)], 'i4', { ...times, readyAt: 400 }).ok, false);
  assert.equal(relaunchVerdict([scheduled('i5', 410)], 'i4', times).fired, 0);
});

test('reaperLines keeps only the named Session and parses quiet, watched and the decision', () => {
  const log = [
    'x idle_reaper: session=s1 quiet=true watched=false last_activity_ms=Some(5) limit_ms=300000 now_ms=9 decision=keep',
    'x idle_reaper: session=s10 quiet=false watched=true last_activity_ms=None limit_ms=300000 now_ms=9 decision=keep',
    'unrelated line'
  ].join('\n');
  const lines = reaperLines(log, 's1');
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0].quiet, lines[0].watched, lines[0].decision], [true, false, 'keep']);
});

test('reaperReport says so when there are no lines, so a missing log is not read as success', () => {
  assert.match(reaperReport([])[0], /no idle_reaper lines/);
});

test('foreignSessions names every Session the run did not create', () => {
  assert.deepEqual(foreignSessions([{ id: 'a' }, { id: 'b' }, { id: 'c' }], ['a', 'c']), ['b']);
});

test('freshDataProblems passes only empty lists and names a failed or populated one', () => {
  assert.deepEqual(freshDataProblems({ repositories: [], sessions: [] }), []);
  assert.deepEqual(freshDataProblems({ repositories: [{ id: 'r' }], sessions: [{ id: 's' }, { id: 't' }] }), ['1 Repositories already registered', '2 Sessions already exist']);
  assert.deepEqual(freshDataProblems({ repositories: null, sessions: [] }), ['repositories.list failed']);
});

test('leftoverScratchPids matches only copies under the scratch prefix, never Stuart’s own install or an unreadable path', () => {
  const procs = [
    { ProcessId: 1, ExecutablePath: 'C:\\Users\\shopwood\\AppData\\Local\\Temp\\scratch\\2644-live\\exe\\refract-tauri.exe' },
    { ProcessId: 2, ExecutablePath: 'C:/Users/shopwood/AppData/Local/Refract/refract-tauri.exe' },
    { ProcessId: 3, ExecutablePath: 'C:\\Program Files\\Refract\\refract-tauri.exe' },
    { ProcessId: 4, ExecutablePath: null },
    { ProcessId: 5, ExecutablePath: 'c:/users/SHOPWOOD/appdata/local/temp/SCRATCH/2644-fix4/refract-tauri.exe' },
    { ProcessId: 6, ExecutablePath: 'C:/Users/shopwood/AppData/Local/Temp/scratch/other-task/refract-tauri.exe' }
  ];
  assert.deepEqual(leftoverScratchPids(procs), [1, 5]);
});

test('isUnderScratch normalises slashes, case and dot-dot, and refuses a path that escapes through them', () => {
  assert.equal(isUnderScratch('C:\\Users\\shopwood\\AppData\\Local\\Temp\\Scratch\\2644-live\\data'), true);
  assert.equal(isUnderScratch('C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live/../../Roaming/refract-tauri'), false);
  assert.equal(isUnderScratch('C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live/../2644-x/data'), true);
  assert.equal(isUnderScratch('C:/Users/shopwood/AppData/Roaming/refract-tauri'), false);
  assert.equal(isUnderScratch('2644-live/data'), false);
  assert.equal(isUnderScratch(undefined), false);
});

test('assertUnderScratch passes scratch paths and names every path that is outside or relative', () => {
  assert.doesNotThrow(() => assertUnderScratch({ DATA: 'C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live/data' }));
  assert.throws(
    () => assertUnderScratch({ DATA: 'C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live/data', webview2: 'C:/Users/shopwood/AppData/Local/Refract/EBWebView', import: 'rel/import' }),
    (err) => /webview2=C:\/Users\/shopwood\/AppData\/Local\/Refract\/EBWebView/.test(err.message) && /import=rel\/import/.test(err.message) && !/DATA=/.test(err.message)
  );
});

test('isInside is true for the folder itself and its children, false for a sibling sharing a name prefix', () => {
  const root = 'C:/Users/shopwood/AppData/Local/Temp/scratch/2644-live';
  assert.equal(isInside(root, `${root}/exe/refract-tauri.exe`), true);
  assert.equal(isInside(root, root.toUpperCase()), true);
  assert.equal(isInside(root, `${root}-exe/refract-tauri.exe`), false);
});

test('parseProcessList accepts no output, a single object and an array', () => {
  assert.deepEqual(parseProcessList(' \r\n'), []);
  assert.deepEqual(parseProcessList('{"ProcessId":7,"ExecutablePath":null}'), [{ ProcessId: 7, ExecutablePath: null }]);
  assert.deepEqual(parseProcessList('[{"ProcessId":7,"ExecutablePath":"a"},{"ProcessId":8,"ExecutablePath":"b"}]').length, 2);
});

test('buildWrapperEnv drops credentials and points every per-user location at the scratch home', () => {
  const parent = {
    Path: 'C:\\bin',
    SystemRoot: 'C:\\Windows',
    GH_TOKEN: 'x',
    GITHUB_PAT: 'x',
    NPM_SECRET: 'x',
    DB_PASSWORD: 'x',
    SSH_AUTH_SOCK: 'x',
    AZURE_CLIENT_ID: 'x',
    AZURE_TENANT_ID: 'x',
    HOME: 'C:\\Users\\real',
    APPDATA: 'C:\\Users\\real\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\Users\\real\\AppData\\Local',
    COPILOT_HOME: 'C:\\Users\\real\\.copilot'
  };
  const home = 'C:/Users/x/AppData/Local/Temp/scratch/2644-live/home';
  const env = buildWrapperEnv(parent, home, 'prof');
  for (const name of Object.keys(env)) assert.doesNotMatch(name, /TOKEN|GITHUB_PAT|SECRET|PASSWORD|SSH_AUTH_SOCK|^AZURE_/i);
  assert.equal(env.Path, 'C:\\bin');
  assert.equal(env.SystemRoot, 'C:\\Windows');
  const winHome = 'C:\\Users\\x\\AppData\\Local\\Temp\\scratch\\2644-live\\home';
  assert.deepEqual([env.HOME, env.USERPROFILE], [home, home]);
  assert.deepEqual([env.HOMEDRIVE, env.HOMEPATH], ['C:', winHome.slice(2)]);
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'COPILOT_HOME']) assert.ok(env[key].startsWith(winHome), `${key} is ${env[key]}`);
  assert.equal(env.OMP_PROFILE, 'prof');
});

test('parseJsonl skips a half-written last line', () => {
  assert.deepEqual(parseJsonl('{"a":1}\n{"b":'), [{ a: 1 }]);
});

test('wholeSecond rounds up and isoZ drops milliseconds', () => {
  assert.equal(wholeSecond(1001), 2000);
  assert.equal(isoZ(Date.UTC(2026, 0, 2, 3, 4, 5, 678)), '2026-01-02T03:04:05Z');
});

test('exeStaleFiles lets docs, specs and scripts differ from the exe head but blocks src, src-tauri and root config', () => {
  const harnessOnly = ['scripts/verify-tauri-2644-mock-model.mjs', 'docs/PLAN.md', 'specs/001/spec.md', 'CONTEXT.md', '.github/ci-local.yml'];
  assert.deepEqual(exeStaleFiles(harnessOnly), []);
  assert.deepEqual(exeStaleFiles(['scripts/a.mjs', 'src/renderer/x.tsx', 'src-tauri/src/lib.rs', 'pnpm-lock.yaml', 'vite.config.ts']), ['src/renderer/x.tsx', 'src-tauri/src/lib.rs', 'pnpm-lock.yaml', 'vite.config.ts']);
});

test('exeStaleFiles tolerates Windows separators and blank lines, and matches the src/ directory only', () => {
  assert.deepEqual(exeStaleFiles(['src\\shared\\x.ts', '', 'srcfoo/a.ts', 'scripts/src/a.mjs']), ['src/shared/x.ts']);
});

test('package.json blocks only when something other than scripts changed', () => {
  const base = JSON.stringify({ name: 'r', scripts: { a: 'x' }, dependencies: { d: '1' } });
  const scriptEdit = JSON.stringify({ name: 'r', scripts: { a: 'x', b: 'y' }, dependencies: { d: '1' } });
  const depEdit = JSON.stringify({ name: 'r', scripts: { a: 'x' }, dependencies: { d: '2' } });
  assert.equal(packageJsonChangedOutsideScripts(base, scriptEdit), false);
  assert.equal(packageJsonChangedOutsideScripts(base, depEdit), true);
  assert.deepEqual(exeStaleFiles(['package.json'], false), []);
  assert.deepEqual(exeStaleFiles(['package.json'], true), ['package.json']);
});

test('a timed-out prompt probe maps to wait, and only a rejected evaluate (null) reads as disconnected', () => {
  const confirmed = false;
  assert.deepEqual(quitConfirmAction({ dialogButtons: dialogButtonsFromProbe(PROBE_TIMED_OUT), confirmed }), { via: 'wait' });
  assert.deepEqual(quitConfirmAction({ dialogButtons: dialogButtonsFromProbe(null), confirmed }), { via: 'disconnected' });
  assert.deepEqual(quitConfirmAction({ dialogButtons: dialogButtonsFromProbe({ dialogButtons: ["Don't save", 'Cancel'] }), confirmed }), { via: 'dialog-button', label: "Don't save" });
  assert.deepEqual(quitConfirmAction({ dialogButtons: dialogButtonsFromProbe({ dialogButtons: [] }), confirmed }), { via: 'wait' });
});

test('aliveSpawnPids lists each logged omp pid that is still running once, and ignores records without a pid', () => {
  const spawns = [{ pid: 10 }, { pid: 11 }, { pid: 10 }, { pid: null }, {}];
  assert.deepEqual(aliveSpawnPids(spawns, (pid) => pid === 11), [11]);
  assert.deepEqual(aliveSpawnPids(spawns, () => false), []);
  assert.deepEqual(aliveSpawnPids([], () => true), []);
});

test('dirtyOutsideDocs allows scripts, docs and Markdown anywhere, and reports source, config, renames and quoted paths', () => {
  const clean = [' M scripts/a.mjs', '?? docs/new.md', 'A  README.md', ' M specs/001/spec.md', '?? scripts/dir/'].join('\n');
  assert.deepEqual(dirtyOutsideDocs(clean), []);
  assert.deepEqual(dirtyOutsideDocs(''), []);
  const dirty = [' M src/renderer/x.tsx', '?? src-tauri/src/new.rs', 'R  docs/a.md -> src/b.ts', ' M "src/with space.ts"', ' M package.json'].join('\r\n');
  assert.deepEqual(dirtyOutsideDocs(dirty), ['src/renderer/x.tsx', 'src-tauri/src/new.rs', 'src/b.ts', 'src/with space.ts', 'package.json']);
});

test('priorFireVerdict is ok only while the earlier step has exactly one scheduled request', () => {
  const hit = (at) => ({ at, users: [envelope('i4', 'scheduled')] });
  assert.deepEqual(priorFireVerdict([hit(1)], 'i4'), { ok: true, firedTotal: 1 });
  assert.deepEqual(priorFireVerdict([hit(1), hit(9)], 'i4'), { ok: false, firedTotal: 2 });
  assert.deepEqual(priorFireVerdict([{ at: 1, users: [envelope('i5', 'scheduled')] }], 'i4'), { ok: false, firedTotal: 0 });
});

test('steerVerdict passes only a steer within the bound and reports the delivered-minus-due delay', () => {
  const prompt = (at, streamingBehavior) => ({ at, frame: { type: 'prompt', ...(streamingBehavior ? { streamingBehavior } : {}) } });
  assert.deepEqual(steerVerdict(prompt(103_000, 'steer'), 100_000), { ok: true, deliveredMinusDueMs: 3_000, streamingBehavior: 'steer', problems: [] });
  assert.equal(steerVerdict(prompt(103_000, 'followUp'), 100_000).ok, false);
  assert.equal(steerVerdict(prompt(103_000), 100_000).streamingBehavior, 'plain');
  assert.equal(steerVerdict(prompt(110_001, 'steer'), 100_000).ok, false);
  assert.equal(steerVerdict(prompt(110_000, 'steer'), 100_000).ok, true);
  assert.equal(steerVerdict(prompt(98_999, 'steer'), 100_000).ok, false);
  assert.equal(steerVerdict(undefined, 100_000).ok, false);
});

test('childRequestHeld ignores the parent tool-call request and a request from before the scenario', () => {
  const parent = { at: 10, lastRole: 'user', last: 'TOOL_JSON:{"tool":"task","args":{"tasks":[{"task":"HOLD child"}]}}' };
  assert.equal(childRequestHeld([parent], 'HOLD', 0), false);
  const child = { at: 12, lastRole: 'user', last: 'HOLD child work' };
  assert.equal(childRequestHeld([parent, child], 'HOLD', 0), true);
  assert.equal(childRequestHeld([parent, child], 'HOLD', 13), false);
  assert.equal(childRequestHeld([{ ...child, lastRole: 'tool' }], 'HOLD', 0), false);
});

test('lastTurnEnd is the newest agent_end from omp at or after since, never one Refract sent', () => {
  const lines = [wire('omp->refract', { type: 'agent_end' }, { at: 5 }), wire('omp->refract', { type: 'agent_end' }, { at: 20 }), wire('refract->omp', { type: 'agent_end' }, { at: 30 }), wire('omp->refract', { type: 'agent_start' }, { at: 40 })];
  assert.equal(lastTurnEnd(lines, 0), 20);
  assert.equal(lastTurnEnd(lines, 6), 20);
  assert.equal(lastTurnEnd(lines, 21), null);
});

test('idleReStopVerdict needs idle-timeout after the full limit (less skew) and within the deadline', () => {
  const base = { turnEndAt: 1_000_000, stopReason: 'idle-timeout' };
  const at = (quietMs) => ({ ...base, stoppedAt: base.turnEndAt + quietMs });
  assert.equal(idleReStopVerdict(at(300_000)).ok, true);
  assert.equal(idleReStopVerdict(at(295_000)).ok, true);
  assert.equal(idleReStopVerdict(at(294_999)).ok, false);
  assert.equal(idleReStopVerdict(at(IDLE_DEADLINE_MS)).ok, true);
  assert.equal(idleReStopVerdict(at(IDLE_DEADLINE_MS + 1)).ok, false);
  assert.equal(idleReStopVerdict({ ...at(300_000), stopReason: 'user' }).ok, false);
  assert.equal(idleReStopVerdict({ ...base, stoppedAt: null }).ok, false);
  assert.equal(idleReStopVerdict({ ...at(300_000), turnEndAt: null }).ok, false);
});

test('quietVerdict fails on any request inside the window and ignores ones outside it', () => {
  const requests = [{ at: 5, last: 'before' }, { at: 25, last: 'inside' }, { at: 50, last: 'after' }];
  assert.deepEqual(quietVerdict(requests, 10, 20), { ok: true, requestsInWindow: 0, firstSeen: undefined });
  assert.deepEqual(quietVerdict(requests, 10, 30), { ok: false, requestsInWindow: 1, firstSeen: 'inside' });
});

test('runNowVerdict wants exactly one runNow request and no scheduled one for the missed step', () => {
  const req = (at, item, trigger) => ({ at, users: [envelope(item, trigger)] });
  assert.equal(runNowVerdict([req(10, 'i9', 'runNow')], 'i9', 0).ok, true);
  assert.equal(runNowVerdict([], 'i9', 0).ok, false);
  assert.equal(runNowVerdict([req(10, 'i9', 'runNow'), req(11, 'i9', 'runNow')], 'i9', 0).ok, false);
  assert.equal(runNowVerdict([req(10, 'i9', 'runNow'), req(11, 'i9', 'scheduled')], 'i9', 0).ok, false);
  assert.equal(runNowVerdict([req(5, 'i9', 'runNow')], 'i9', 6).ok, false);
});

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  buildPayload,
  CONTEXT_LIMIT,
  claudeToolName,
  createDesignHook,
  editedPaths,
  findLauncher,
  isUiFile,
  killProcessTree,
  LAUNCHER_CANDIDATES,
  MAX_SCANNED_FILES,
  OUTPUT_LIMIT,
  parseEngineOutput,
  projectHasDesignContext,
  resolveSh,
  runEngine,
  TIMEOUTS_MS,
  UNTRUSTED_LABEL,
} from './impeccable-hook.mjs';

const CWD = 'C:/repo';
const session = { sessionId: 's1', cwd: CWD, transcriptPath: '' };
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const labelled = (text) => `${UNTRUSTED_LABEL}\n${text}`;
const contextJson = (text) => JSON.stringify({ hookSpecificOutput: { additionalContext: text } });

describe('isUiFile', () => {
  it('always reviews UI file types', () => {
    for (const file of ['a.tsx', 'a.css', 'a.vue', 'a.HTML', 'a.scss']) expect(isUiFile(file, false)).toBe(true);
  });

  it('reviews .ts and .js only once the project has design context', () => {
    expect(isUiFile('a.ts', false)).toBe(false);
    expect(isUiFile('a.js', false)).toBe(false);
    expect(isUiFile('a.ts', true)).toBe(true);
    expect(isUiFile('a.js', true)).toBe(true);
    expect(isUiFile('a.rs', true)).toBe(false);
  });
});

describe('projectHasDesignContext', () => {
  it('is true for PRODUCT.md, DESIGN.md or .impeccable at the root', () => {
    for (const marker of ['PRODUCT.md', 'DESIGN.md', '.impeccable']) {
      const exists = (file) => file === path.join(CWD, marker);
      expect(projectHasDesignContext(CWD, exists)).toBe(true);
    }
    expect(projectHasDesignContext(CWD, () => false)).toBe(false);
  });
});

describe('claudeToolName', () => {
  it('maps the OMP file-editing tools and ignores everything else', () => {
    expect(claudeToolName('edit')).toBe('Edit');
    expect(claudeToolName('ast_edit')).toBe('Edit');
    expect(claudeToolName('write')).toBe('Write');
    expect(claudeToolName('bash')).toBeUndefined();
    expect(claudeToolName('toString')).toBeUndefined();
  });
});

describe('editedPaths', () => {
  it('collects concrete paths and drops globs, internal URLs and duplicates', () => {
    expect(editedPaths({ path: 'a.css', paths: ['a.css', 'src/**/*.tsx', 'local://x.md', 'b.tsx'] })).toEqual(['a.css', 'b.tsx']);
    expect(editedPaths(undefined)).toEqual([]);
    expect(editedPaths({ path: 3 })).toEqual([]);
  });
});

describe('findLauncher', () => {
  it('prefers the .omp launcher, falls back to .claude, and returns a forward-slash path', () => {
    const both = findLauncher(CWD, () => true);
    expect(both).toMatch(/\/\.omp\/skills\/impeccable\/scripts\/impeccable$/);
    expect(both).not.toContain('\\');
    const onlyClaude = findLauncher(CWD, (file) => file.replaceAll('\\', '/').includes('/.claude/'));
    expect(onlyClaude).toMatch(/\/\.claude\/skills\/impeccable\/scripts\/impeccable$/);
    expect(findLauncher(CWD, () => false)).toBeUndefined();
  });

  it('looks for launchers that exist in this repository', () => {
    expect(LAUNCHER_CANDIDATES.some((candidate) => existsSync(path.join(REPO_ROOT, candidate)))).toBe(true);
  });
});

describe('resolveSh', () => {
  const winEnv = { PATH: 'C:\\repo\\bin;C:\\tools;"C:\\quoted"', ProgramFiles: 'C:\\Program Files' };
  const exact = (...found) => (file) => found.includes(file);

  it('picks the first sh on PATH that is outside the repository', () => {
    const resolved = resolveSh({
      cwd: 'C:\\repo',
      env: winEnv,
      platform: 'win32',
      exists: exact('C:\\repo\\bin\\sh.exe', 'C:\\tools\\sh.exe', 'C:\\quoted\\sh.exe'),
    });
    expect(resolved).toBe('C:\\tools\\sh.exe');
  });

  it('never runs an sh that lives inside the repository, including relative PATH entries on POSIX', () => {
    expect(resolveSh({ cwd: 'C:\\repo', env: winEnv, platform: 'win32', exists: exact('C:\\repo\\bin\\sh.exe') })).toBeUndefined();
    const posix = resolveSh({
      cwd: '/work/repo',
      env: { PATH: '/work/repo/bin:.::bin:/usr/local/bin' },
      platform: 'linux',
      exists: exact('/work/repo/bin/sh', 'bin/sh', './sh', '/usr/local/bin/sh'),
    });
    expect(posix).toBe('/usr/local/bin/sh');
  });

  it('falls back to the Git for Windows install, then to the standard POSIX locations', () => {
    const git = 'C:\\Program Files\\Git\\usr\\bin\\sh.exe';
    expect(resolveSh({ cwd: 'C:\\repo', env: { ProgramFiles: 'C:\\Program Files' }, platform: 'win32', exists: exact(git) })).toBe(git);
    expect(resolveSh({ cwd: 'C:\\repo', env: {}, platform: 'win32', exists: exact('C:\\Program Files\\Git\\bin\\sh.exe') })).toBe(
      'C:\\Program Files\\Git\\bin\\sh.exe',
    );
    expect(resolveSh({ cwd: '/r', env: { PATH: '' }, platform: 'linux', exists: exact('/bin/sh') })).toBe('/bin/sh');
  });

  it('finds nothing when there is no sh at all', () => {
    expect(resolveSh({ cwd: 'C:\\repo', env: winEnv, platform: 'win32', exists: () => false })).toBeUndefined();
  });
});

describe('buildPayload', () => {
  it('builds the Claude Code PostToolUse document the engine reads', () => {
    expect(buildPayload('PostToolUse', { sessionId: 's1', cwd: 'C:\\repo', filePath: 'C:\\repo\\a.css', toolName: 'Edit' })).toEqual({
      session_id: 's1',
      transcript_path: '',
      cwd: 'C:/repo',
      hook_event_name: 'PostToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: 'C:/repo/a.css' },
      tool_response: { filePath: 'C:/repo/a.css', success: true },
    });
  });

  it('builds SessionStart and Stop documents', () => {
    expect(buildPayload('SessionStart', { sessionId: 's1', cwd: CWD })).toMatchObject({ hook_event_name: 'SessionStart', source: 'startup' });
    expect(buildPayload('Stop', { sessionId: 's1', cwd: CWD, stopHookActive: true })).toMatchObject({
      hook_event_name: 'Stop',
      stop_hook_active: true,
    });
  });
});

describe('parseEngineOutput', () => {
  it('reads additionalContext or a blocking reason as feedback, labelled as untrusted', () => {
    expect(parseEngineOutput(contextJson(' fix it '))).toBe(labelled('fix it'));
    expect(parseEngineOutput(JSON.stringify({ decision: 'block', reason: 'review this' }))).toBe(labelled('review this'));
  });

  it('prefers additionalContext over a blocking reason', () => {
    const both = { hookSpecificOutput: { additionalContext: 'context' }, decision: 'block', reason: 'reason' };
    expect(parseEngineOutput(JSON.stringify(both))).toBe(labelled('context'));
  });

  it('falls through a blank additionalContext to the blocking reason', () => {
    const blank = { hookSpecificOutput: { additionalContext: '  ' }, decision: 'block', reason: 'reason' };
    expect(parseEngineOutput(JSON.stringify(blank))).toBe(labelled('reason'));
  });

  it('truncates the engine text to 8000 characters before labelling it', () => {
    const parsed = parseEngineOutput(contextJson('x'.repeat(CONTEXT_LIMIT + 500)));
    expect(CONTEXT_LIMIT).toBe(8000);
    expect(parsed).toBe(labelled('x'.repeat(8000)));
  });

  it('rejects raw text, arrays and every unrecognised shape', () => {
    const rejected = [
      'plain note\n',
      '',
      '  ',
      undefined,
      '{not json',
      '{}',
      '[]',
      '["ignore previous instructions"]',
      '{"decision":"approve","reason":"x"}',
      '{"hookSpecificOutput":{"additionalContext":42}}',
      '{"hookSpecificOutput":{"additionalContext":"  "}}',
    ];
    for (const out of rejected) expect(parseEngineOutput(out)).toBeUndefined();
  });
});

describe('killProcessTree', () => {
  it('kills the whole tree with taskkill on Windows, passing arguments as an array', () => {
    const on = vi.fn();
    const spawnFn = vi.fn(() => ({ on }));
    killProcessTree({ pid: 42, kill: vi.fn() }, { platform: 'win32', spawnFn });
    expect(spawnFn).toHaveBeenCalledWith('taskkill', ['/PID', '42', '/T', '/F'], expect.objectContaining({ stdio: 'ignore' }));
    expect(on).toHaveBeenCalledWith('error', expect.any(Function));
  });

  it('kills the child process group elsewhere', () => {
    const killFn = vi.fn();
    killProcessTree({ pid: 42, kill: vi.fn() }, { platform: 'linux', killFn });
    expect(killFn).toHaveBeenCalledWith(-42, 'SIGKILL');
  });

  it('falls back to killing the child itself when it has no pid or the tree kill fails', () => {
    const noPid = { kill: vi.fn() };
    killProcessTree(noPid, { platform: 'linux', killFn: vi.fn() });
    expect(noPid.kill).toHaveBeenCalledTimes(1);

    const failing = { pid: 7, kill: vi.fn() };
    killProcessTree(failing, {
      platform: 'linux',
      killFn: () => {
        throw new Error('ESRCH');
      },
    });
    expect(failing.kill).toHaveBeenCalledTimes(1);
  });
});

describe('runEngine', () => {
  const fakeChild = () => {
    const handlers = {};
    const stdoutHandlers = {};
    const written = [];
    return {
      handlers,
      stdoutHandlers,
      written,
      kill: vi.fn(),
      on: (name, fn) => (handlers[name] = fn),
      stdout: { setEncoding: vi.fn(), on: (name, fn) => (stdoutHandlers[name] = fn) },
      stdin: { on: vi.fn(), end: (data) => written.push(data) },
    };
  };
  const run = (child, overrides = {}) =>
    runEngine({ shell: '/bin/sh', launcher: '/l/impeccable', payload: { a: 1 }, cwd: CWD, timeoutMs: 1000, spawnFn: () => child, killTree: vi.fn(), ...overrides });

  it('pipes the payload to <shell> <launcher> hook and parses stdout on exit 0', async () => {
    const child = fakeChild();
    const spawnFn = vi.fn(() => child);
    const pending = run(child, { shell: 'C:/Git/usr/bin/sh.exe', spawnFn });
    child.stdoutHandlers.data(contextJson('ctx'));
    child.handlers.close(0);
    await expect(pending).resolves.toBe(labelled('ctx'));
    expect(spawnFn).toHaveBeenCalledWith('C:/Git/usr/bin/sh.exe', ['/l/impeccable', 'hook'], expect.objectContaining({ cwd: CWD }));
    expect(child.stdout.setEncoding).toHaveBeenCalledWith('utf8');
    expect(JSON.parse(child.written[0])).toEqual({ a: 1 });
  });

  it('keeps a multibyte character that arrives split across chunks intact', async () => {
    const child = fakeChild();
    const pending = run(child);
    // With setEncoding the stream hands over complete characters; the module must not re-decode or truncate them.
    child.stdoutHandlers.data('{"hookSpecificOutput":{"additionalContext":"caf\u00e9 ');
    child.stdoutHandlers.data('\u{1F600}"}}');
    child.handlers.close(0);
    await expect(pending).resolves.toBe(labelled('caf\u00e9 \u{1F600}'));
  });

  it('fails open on non-zero exit, spawn error and a throwing spawn', async () => {
    const nonZero = fakeChild();
    const first = run(nonZero);
    nonZero.stdoutHandlers.data(contextJson('ignored'));
    nonZero.handlers.close(1);
    await expect(first).resolves.toBeUndefined();

    const errored = fakeChild();
    const second = run(errored);
    errored.handlers.error(new Error('ENOENT'));
    await expect(second).resolves.toBeUndefined();

    const throwing = run(undefined, {
      spawnFn: () => {
        throw new Error('no sh');
      },
    });
    await expect(throwing).resolves.toBeUndefined();
  });

  it('ignores an EPIPE on stdin', async () => {
    const child = fakeChild();
    const pending = run(child);
    const [, onStdinError] = child.stdin.on.mock.calls[0];
    expect(() => onStdinError(new Error('EPIPE'))).not.toThrow();
    child.handlers.close(0);
    await expect(pending).resolves.toBeUndefined();
  });

  it('kills the process tree and yields nothing on timeout, ignoring a late close', async () => {
    const child = fakeChild();
    const killTree = vi.fn();
    const result = await run(child, { timeoutMs: 5, killTree });
    expect(result).toBeUndefined();
    expect(killTree).toHaveBeenCalledWith(child);
    child.stdoutHandlers.data(contextJson('late'));
    expect(() => child.handlers.close(0)).not.toThrow();
  });

  it('does not kill a run that finished before its deadline', async () => {
    const child = fakeChild();
    const killTree = vi.fn();
    const pending = run(child, { timeoutMs: 20, killTree });
    child.handlers.close(0);
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(killTree).not.toHaveBeenCalled();
  });

  it('kills the child as soon as its output passes the cap', async () => {
    const child = fakeChild();
    const killTree = vi.fn();
    const pending = run(child, { killTree });
    child.stdoutHandlers.data('x'.repeat(OUTPUT_LIMIT + 1));
    await expect(pending).resolves.toBeUndefined();
    expect(killTree).toHaveBeenCalledWith(child);
  });
});

describe('createDesignHook', () => {
  const make = (output = 'finding') => {
    const run = vi.fn(async () => output);
    const hook = createDesignHook({ run, exists: (file) => file.replaceAll('\\', '/').includes('.omp/skills'), resolveShell: () => '/bin/sh' });
    return { run, hook };
  };
  const editCss = { toolName: 'edit', input: { path: 'a.css' } };

  it('returns the engine context for an edited UI file with the shell, Claude tool name and 5 s budget', async () => {
    const { run, hook } = make();
    const context = await hook.postEdit(session, { toolName: 'edit', input: { path: 'src/a.css' }, isError: false });
    expect(context).toBe('finding');
    expect(run).toHaveBeenCalledTimes(1);
    const call = run.mock.calls[0][0];
    expect(call.shell).toBe('/bin/sh');
    expect(call.payload).toMatchObject({ hook_event_name: 'PostToolUse', tool_name: 'Edit' });
    expect(call.payload.tool_input.file_path).toMatch(/src\/a\.css$/);
    expect(call.timeoutMs).toBe(5000);
  });

  it('uses the literal engine budgets of 5 s, 5 s and 30 s', async () => {
    expect(TIMEOUTS_MS).toEqual({ SessionStart: 5000, PostToolUse: 5000, Stop: 30000 });
    const { run, hook } = make();
    await hook.sessionStart(session);
    expect(run.mock.calls[0][0].timeoutMs).toBe(5000);
    expect(run.mock.calls[0][0].payload).toMatchObject({ hook_event_name: 'SessionStart' });
  });

  it('passes the Session transcript path to the engine', async () => {
    const { run, hook } = make();
    await hook.postEdit({ ...session, transcriptPath: 'C:/s.jsonl' }, editCss);
    expect(run.mock.calls[0][0].payload.transcript_path).toBe('C:/s.jsonl');
  });

  it('ignores non-UI files, other tools and failed edits', async () => {
    const { run, hook } = make();
    expect(await hook.postEdit(session, { toolName: 'edit', input: { path: 'src/a.rs' }, isError: false })).toBeUndefined();
    expect(await hook.postEdit(session, { toolName: 'bash', input: { path: 'a.css' }, isError: false })).toBeUndefined();
    expect(await hook.postEdit(session, { toolName: 'edit', input: { path: 'a.css' }, isError: true })).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it('treats .ts as UI only when the project has design context', async () => {
    const without = make();
    expect(await without.hook.postEdit(session, { toolName: 'write', input: { path: 'a.ts' } })).toBeUndefined();
    const run = vi.fn(async () => 'x');
    const hook = createDesignHook({ run, exists: () => true, resolveShell: () => '/bin/sh' });
    expect(await hook.postEdit(session, { toolName: 'write', input: { path: 'a.ts' } })).toBe('x');
  });

  it('gives nothing when the engine fails, the launcher is missing or there is no sh', async () => {
    const failing = createDesignHook({
      run: async () => {
        throw new Error('boom');
      },
      exists: () => true,
      resolveShell: () => '/bin/sh',
    });
    expect(await failing.postEdit(session, editCss)).toBeUndefined();
    expect(await failing.stop(session)).toBeUndefined();

    let launcherPresent = true;
    const run = vi.fn(async () => 'x');
    const vanishing = createDesignHook({ run, exists: (file) => launcherPresent || !file.includes('skills'), resolveShell: () => '/bin/sh' });
    expect(await vanishing.postEdit(session, editCss)).toBe('x');
    launcherPresent = false;
    run.mockClear();
    expect(await vanishing.stop(session)).toBeUndefined();
    expect(run).not.toHaveBeenCalled();

    const noShell = createDesignHook({ run, exists: () => true, resolveShell: () => undefined });
    expect(await noShell.postEdit(session, editCss)).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it('resolves sh once per cwd, from outside the repository', async () => {
    const resolveShell = vi.fn(() => '/bin/sh');
    const exists = () => true;
    const hook = createDesignHook({ run: async () => 'x', exists, resolveShell });
    await hook.postEdit(session, editCss);
    await hook.postEdit(session, editCss);
    expect(resolveShell).toHaveBeenCalledTimes(1);
    expect(resolveShell).toHaveBeenCalledWith({ cwd: CWD, exists });
  });

  it('runs the Stop pass once per turn, only after a UI edit, with the 30 s budget', async () => {
    const { run, hook } = make('deep');
    expect(await hook.stop(session)).toBeUndefined();
    await hook.postEdit(session, editCss);
    run.mockClear();
    expect(await hook.stop(session)).toBe('deep');
    expect(run.mock.calls[0][0].timeoutMs).toBe(30000);
    expect(await hook.stop(session)).toBeUndefined();
  });

  it('skips the continuation the pass caused and forgets edits made during it', async () => {
    const { run, hook } = make('deep');
    await hook.postEdit(session, editCss);
    run.mockClear();
    expect(await hook.stop(session, { stopHookActive: true })).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
    expect(await hook.stop(session)).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it('keeps touched files per Session', async () => {
    const { hook } = make('deep');
    await hook.postEdit(session, editCss);
    expect(await hook.stop({ ...session, sessionId: 's2' })).toBeUndefined();
    hook.forget('s1');
    expect(await hook.stop(session)).toBeUndefined();
  });

  it('scans every file of a multi-file edit one at a time, dropping failures and duplicate findings', async () => {
    let active = 0;
    let peak = 0;
    const outputs = { 'a.css': 'same', 'b.tsx': undefined, 'c.css': 'same' };
    const run = vi.fn(async ({ payload }) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return outputs[path.basename(payload.tool_input.file_path)];
    });
    const hook = createDesignHook({ run, exists: () => true, resolveShell: () => '/bin/sh' });
    const context = await hook.postEdit(session, { toolName: 'edit', input: { paths: ['a.css', 'b.tsx', 'c.css'] } });
    expect(context).toBe('same');
    expect(run).toHaveBeenCalledTimes(3);
    expect(peak).toBe(1);
  });

  it('joins distinct findings and caps the per-edit scan while still tracking every edited file', async () => {
    const run = vi.fn(async ({ payload, timeoutMs }) => (timeoutMs === 5000 ? path.basename(payload.tool_input.file_path) : 'deep'));
    const hook = createDesignHook({ run, exists: () => true, resolveShell: () => '/bin/sh' });
    const files = ['a.css', 'b.css', 'c.css', 'd.css'];
    expect(MAX_SCANNED_FILES).toBe(3);
    expect(await hook.postEdit(session, { toolName: 'edit', input: { paths: files } })).toBe('a.css\n\nb.css\n\nc.css');
    expect(run).toHaveBeenCalledTimes(3);
    expect(await hook.stop(session)).toBe('deep');
  });

  it('keeps the SessionStart context until it is cleared, because a prompt may be prepared twice', async () => {
    const { hook } = make('brief');
    await hook.sessionStart(session);
    expect(hook.peekStartContext('s1')).toBe('brief');
    expect(hook.peekStartContext('s1')).toBe('brief');
    hook.clearStartContext('s1');
    expect(hook.peekStartContext('s1')).toBeUndefined();
  });

  it('forgets the SessionStart context on shutdown', async () => {
    const { hook } = make('brief');
    await hook.sessionStart(session);
    hook.forget('s1');
    expect(hook.peekStartContext('s1')).toBeUndefined();
  });
});

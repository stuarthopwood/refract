import { describe, expect, it, vi } from 'vitest';
import {
  buildPayload,
  claudeToolName,
  createDesignHook,
  editedPaths,
  findLauncher,
  isUiFile,
  parseEngineOutput,
  projectHasDesignContext,
  runEngine,
  TIMEOUTS_MS,
} from './impeccable-hook.mjs';

const CWD = 'C:/repo';
const session = { sessionId: 's1', cwd: CWD, transcriptPath: '' };

describe('isUiFile', () => {
  it('always reviews UI file types', () => {
    for (const file of ['a.tsx', 'a.css', 'a.vue', 'a.HTML', 'a.scss']) expect(isUiFile(file, false)).toBe(true);
  });

  it('reviews .ts and .js only once the project has design context', () => {
    expect(isUiFile('a.ts', false)).toBe(false);
    expect(isUiFile('a.js', false)).toBe(false);
    expect(isUiFile('a.ts', true)).toBe(true);
    expect(isUiFile('a.rs', true)).toBe(false);
  });
});

describe('projectHasDesignContext', () => {
  it('is true for PRODUCT.md, DESIGN.md or .impeccable at the root', () => {
    for (const marker of ['PRODUCT.md', 'DESIGN.md', '.impeccable']) {
      expect(projectHasDesignContext(CWD, (file) => file.replaceAll('\\', '/').endsWith(`/${marker}`))).toBe(true);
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
  it('reads additionalContext, a blocking reason as feedback, or plain text', () => {
    expect(parseEngineOutput(JSON.stringify({ hookSpecificOutput: { additionalContext: ' fix it ' } }))).toBe('fix it');
    expect(parseEngineOutput(JSON.stringify({ decision: 'block', reason: 'review this' }))).toBe('review this');
    expect(parseEngineOutput('plain note\n')).toBe('plain note');
  });

  it('returns nothing for empty, malformed or unrecognised output', () => {
    for (const out of ['', '  ', '{not json', '{}', '{"decision":"approve","reason":"x"}', undefined]) {
      expect(parseEngineOutput(out)).toBeUndefined();
    }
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
      stdout: { on: (name, fn) => (stdoutHandlers[name] = fn) },
      stdin: { on: () => {}, end: (data) => written.push(data) },
    };
  };

  it('pipes the payload to sh <launcher> hook and parses stdout on exit 0', async () => {
    const child = fakeChild();
    const spawnFn = vi.fn(() => child);
    const pending = runEngine({ launcher: '/l/impeccable', payload: { a: 1 }, cwd: CWD, timeoutMs: 1000, spawnFn });
    child.stdoutHandlers.data('{"hookSpecificOutput":{"additionalContext":"ctx"}}');
    child.handlers.close(0);
    await expect(pending).resolves.toBe('ctx');
    expect(spawnFn).toHaveBeenCalledWith('sh', ['/l/impeccable', 'hook'], expect.objectContaining({ cwd: CWD }));
    expect(JSON.parse(child.written[0])).toEqual({ a: 1 });
  });

  it('fails open on non-zero exit, spawn error and a missing sh', async () => {
    const nonZero = fakeChild();
    const first = runEngine({ launcher: 'l', payload: {}, cwd: CWD, timeoutMs: 1000, spawnFn: () => nonZero });
    nonZero.stdoutHandlers.data('plain text');
    nonZero.handlers.close(1);
    await expect(first).resolves.toBeUndefined();

    const errored = fakeChild();
    const second = runEngine({ launcher: 'l', payload: {}, cwd: CWD, timeoutMs: 1000, spawnFn: () => errored });
    errored.handlers.error(new Error('ENOENT'));
    await expect(second).resolves.toBeUndefined();

    const throwing = runEngine({
      launcher: 'l',
      payload: {},
      cwd: CWD,
      timeoutMs: 1000,
      spawnFn: () => {
        throw new Error('no sh');
      },
    });
    await expect(throwing).resolves.toBeUndefined();
  });

  it('kills the engine and yields nothing on timeout', async () => {
    const child = fakeChild();
    const result = await runEngine({ launcher: 'l', payload: {}, cwd: CWD, timeoutMs: 5, spawnFn: () => child });
    expect(result).toBeUndefined();
    expect(child.kill).toHaveBeenCalled();
  });
});

describe('createDesignHook', () => {
  const make = (output = 'finding') => {
    const run = vi.fn(async () => output);
    const hook = createDesignHook({ run, exists: (file) => file.replaceAll('\\', '/').includes('.omp/skills') });
    return { run, hook };
  };

  it('returns the engine context for an edited UI file with the Claude tool name and 5 s budget', async () => {
    const { run, hook } = make();
    const context = await hook.postEdit(session, { toolName: 'edit', input: { path: 'src/a.css' }, isError: false });
    expect(context).toBe('finding');
    expect(run).toHaveBeenCalledTimes(1);
    const call = run.mock.calls[0][0];
    expect(call.payload).toMatchObject({ hook_event_name: 'PostToolUse', tool_name: 'Edit' });
    expect(call.payload.tool_input.file_path).toMatch(/src\/a\.css$/);
    expect(call.timeoutMs).toBe(TIMEOUTS_MS.PostToolUse);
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
    const hook = createDesignHook({ run, exists: () => true });
    expect(await hook.postEdit(session, { toolName: 'write', input: { path: 'a.ts' } })).toBe('x');
  });

  it('gives nothing when the engine fails or the launcher is missing', async () => {
    const failing = createDesignHook({ run: async () => { throw new Error('boom'); }, exists: () => true });
    expect(await failing.postEdit(session, { toolName: 'edit', input: { path: 'a.css' } })).toBeUndefined();
    const missing = createDesignHook({ run: vi.fn(), exists: () => false });
    expect(await missing.postEdit(session, { toolName: 'edit', input: { path: 'a.css' } })).toBeUndefined();
    expect(await missing.stop(session)).toBeUndefined();
  });

  it('runs the Stop pass once per turn, only after a UI edit, and skips the continuation it caused', async () => {
    const { run, hook } = make('deep');
    expect(await hook.stop(session)).toBeUndefined();
    await hook.postEdit(session, { toolName: 'edit', input: { path: 'a.css' } });
    run.mockClear();
    expect(await hook.stop(session, { stopHookActive: true })).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
    expect(await hook.stop(session)).toBe('deep');
    expect(run.mock.calls[0][0].timeoutMs).toBe(TIMEOUTS_MS.Stop);
    expect(await hook.stop(session)).toBeUndefined();
  });

  it('keeps touched files per Session', async () => {
    const { hook } = make('deep');
    await hook.postEdit(session, { toolName: 'edit', input: { path: 'a.css' } });
    expect(await hook.stop({ ...session, sessionId: 's2' })).toBeUndefined();
    hook.forget('s1');
    expect(await hook.stop(session)).toBeUndefined();
  });

  it('hands the SessionStart context over exactly once', async () => {
    const { hook } = make('brief');
    await hook.sessionStart(session);
    expect(hook.takeStartContext('s1')).toBe('brief');
    expect(hook.takeStartContext('s1')).toBeUndefined();
  });
});

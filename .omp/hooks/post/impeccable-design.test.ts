import { describe, expect, it, vi } from 'vitest';
import type * as hookModule from '../../../scripts/impeccable-hook.mjs';

const engine = vi.hoisted(() => ({ run: vi.fn() }));

vi.mock('../../../scripts/impeccable-hook.mjs', async (importOriginal) => {
  const original = await importOriginal<typeof hookModule>();
  return {
    ...original,
    createDesignHook: () => original.createDesignHook({ run: engine.run, exists: () => true, resolveShell: () => '/bin/sh' }),
  };
});

import impeccableDesignHook from './impeccable-design';

type Handler = (event: unknown, ctx: unknown) => Promise<unknown> | unknown;

const load = () => {
  const handlers = new Map<string, Handler>();
  impeccableDesignHook({ on: (name: string, handler: Handler) => handlers.set(name, handler) } as never);
  return handlers;
};

const ctx = (kind = 'main') => ({
  cwd: 'C:/repo',
  agent: { kind },
  sessionManager: { getSessionId: () => 's1', getSessionFile: () => 'C:/s.jsonl' },
});

const brokenCtx = {
  cwd: 'C:/repo',
  agent: { kind: 'main' },
  sessionManager: {
    getSessionId: () => {
      throw new Error('session gone');
    },
  },
};

const editCss = { toolName: 'edit', input: { path: 'a.css' } };

describe('impeccable-design OMP hook', () => {
  it('registers only post-edit style events and never tool_call', () => {
    expect([...load().keys()].sort()).toEqual([
      'agent_start',
      'before_agent_start',
      'session_shutdown',
      'session_start',
      'session_stop',
      'tool_result',
    ]);
  });

  it('adds engine findings as additionalContext after a UI edit and nothing after a non-UI edit', async () => {
    engine.run.mockResolvedValue('fix the gradient');
    const toolResult = load().get('tool_result')!;
    expect(await toolResult({ toolName: 'edit', input: { path: 'a.css' }, isError: false }, ctx())).toEqual({
      additionalContext: 'fix the gradient',
    });
    expect(await toolResult({ toolName: 'edit', input: { path: 'a.rs' }, isError: false }, ctx())).toBeUndefined();
  });

  it('sends the Session transcript path and the engine budgets to the engine', async () => {
    engine.run.mockClear();
    engine.run.mockResolvedValue('x');
    await load().get('tool_result')!(editCss, ctx());
    expect(engine.run.mock.calls[0][0]).toMatchObject({
      timeoutMs: 5000,
      payload: { transcript_path: 'C:/s.jsonl', session_id: 's1' },
    });
  });

  it('gives no context when the engine fails', async () => {
    engine.run.mockRejectedValue(new Error('boom'));
    const handlers = load();
    expect(await handlers.get('tool_result')!({ toolName: 'write', input: { path: 'a.css' } }, ctx())).toBeUndefined();
    expect(await handlers.get('session_stop')!({}, ctx())).toBeUndefined();
  });

  it('ignores edits made by subagents, so they never trigger the Stop pass', async () => {
    engine.run.mockClear();
    engine.run.mockResolvedValue('finding');
    const handlers = load();
    expect(await handlers.get('tool_result')!(editCss, ctx('sub'))).toBeUndefined();
    expect(engine.run).not.toHaveBeenCalled();
    expect(await handlers.get('session_stop')!({}, ctx())).toBeUndefined();
  });

  it('delivers the SessionStart brief as a transcript message until the agent loop accepts it, for the main Session only', async () => {
    engine.run.mockResolvedValue('brief');
    const handlers = load();
    await handlers.get('session_start')!({}, ctx());
    const start = handlers.get('before_agent_start')!;
    const expected = { message: { customType: 'impeccable-design', content: 'brief', display: false, attribution: 'agent' } };

    // A retried or discarded attempt must see the brief again.
    expect(await start({ reason: 'prompt' }, ctx())).toEqual(expected);
    expect(await start({ reason: 'prompt' }, ctx())).toEqual(expected);

    expect(await start({ reason: 'revive' }, ctx())).toBeUndefined();
    expect(await start({ reason: 'prompt' }, ctx('sub'))).toBeUndefined();

    await handlers.get('agent_start')!({}, ctx('sub'));
    expect(await start({ reason: 'prompt' }, ctx())).toEqual(expected);
    await handlers.get('agent_start')!({}, ctx());
    expect(await start({ reason: 'prompt' }, ctx())).toBeUndefined();

    engine.run.mockClear();
    await handlers.get('session_start')!({}, ctx('sub'));
    expect(engine.run).not.toHaveBeenCalled();
  });

  it('asks the model to continue with the Stop findings once, after UI edits', async () => {
    engine.run.mockResolvedValue('deep findings');
    const handlers = load();
    const stop = handlers.get('session_stop')!;
    expect(await stop({}, ctx())).toBeUndefined();
    await handlers.get('tool_result')!(editCss, ctx());
    expect(await stop({}, ctx())).toEqual({ continue: true, additionalContext: 'deep findings' });
    expect(await stop({}, ctx())).toBeUndefined();
  });

  it('runs no Stop pass for a later turn after the continuation it caused', async () => {
    engine.run.mockClear();
    engine.run.mockResolvedValue('deep findings');
    const handlers = load();
    const stop = handlers.get('session_stop')!;
    await handlers.get('tool_result')!(editCss, ctx());
    await stop({}, ctx());
    await handlers.get('tool_result')!(editCss, ctx());
    expect(await stop({ stop_hook_active: true }, ctx())).toBeUndefined();
    engine.run.mockClear();
    expect(await stop({}, ctx())).toBeUndefined();
    expect(engine.run).not.toHaveBeenCalled();
  });

  it('forgets the Session on shutdown, so a later Stop has nothing to review', async () => {
    engine.run.mockResolvedValue('deep findings');
    const handlers = load();
    await handlers.get('tool_result')!(editCss, ctx());
    await handlers.get('session_shutdown')!({}, ctx());
    expect(await handlers.get('session_stop')!({}, ctx())).toBeUndefined();
  });

  it('never throws when the Session context itself is broken', async () => {
    const handlers = load();
    for (const name of ['session_start', 'before_agent_start', 'agent_start', 'tool_result', 'session_stop', 'session_shutdown']) {
      await expect(Promise.resolve(handlers.get(name)!({ toolName: 'edit', input: { path: 'a.css' } }, brokenCtx))).resolves.toBeUndefined();
    }
  });
});

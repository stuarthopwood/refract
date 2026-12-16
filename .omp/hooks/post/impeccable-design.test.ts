import { describe, expect, it, vi } from 'vitest';
import type * as hookModule from '../../../scripts/impeccable-hook.mjs';

const engine = vi.hoisted(() => ({ run: vi.fn() }));

vi.mock('../../../scripts/impeccable-hook.mjs', async (importOriginal) => {
  const original = await importOriginal<typeof hookModule>();
  return { ...original, createDesignHook: () => original.createDesignHook({ run: engine.run, exists: () => true }) };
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

describe('impeccable-design OMP hook', () => {
  it('registers only post-edit style events and never tool_call', () => {
    expect([...load().keys()].sort()).toEqual(['before_agent_start', 'session_shutdown', 'session_start', 'session_stop', 'tool_result']);
  });

  it('adds engine findings as additionalContext after a UI edit and nothing after a non-UI edit', async () => {
    engine.run.mockResolvedValue('fix the gradient');
    const handlers = load();
    const toolResult = handlers.get('tool_result')!;
    expect(await toolResult({ toolName: 'edit', input: { path: 'a.css' }, isError: false }, ctx())).toEqual({
      additionalContext: 'fix the gradient',
    });
    expect(await toolResult({ toolName: 'edit', input: { path: 'a.rs' }, isError: false }, ctx())).toBeUndefined();
  });

  it('gives no context when the engine fails', async () => {
    engine.run.mockRejectedValue(new Error('boom'));
    const result = await load().get('tool_result')!({ toolName: 'write', input: { path: 'a.css' } }, ctx());
    expect(result).toBeUndefined();
  });

  it('delivers the SessionStart brief once through the first prompt, for the main Session only', async () => {
    engine.run.mockResolvedValue('brief');
    const handlers = load();
    await handlers.get('session_start')!({}, ctx());
    const start = handlers.get('before_agent_start')!;
    expect(await start({ systemPrompt: ['base'], reason: 'prompt' }, ctx())).toEqual({ systemPrompt: ['base', 'brief'] });
    expect(await start({ systemPrompt: ['base'], reason: 'prompt' }, ctx())).toBeUndefined();

    engine.run.mockClear();
    await handlers.get('session_start')!({}, ctx('sub'));
    expect(engine.run).not.toHaveBeenCalled();
  });

  it('asks the model to continue with the Stop findings once, after UI edits', async () => {
    engine.run.mockResolvedValue('deep findings');
    const handlers = load();
    const stop = handlers.get('session_stop')!;
    expect(await stop({}, ctx())).toBeUndefined();
    await handlers.get('tool_result')!({ toolName: 'edit', input: { path: 'a.css' } }, ctx());
    expect(await stop({ stop_hook_active: true }, ctx())).toBeUndefined();
    expect(await stop({}, ctx())).toEqual({ continue: true, additionalContext: 'deep findings' });
    expect(await stop({}, ctx())).toBeUndefined();
  });
});

// Runs the Impeccable design hooks in OMP Sessions, mirroring the three Claude Code entries in .claude/settings.local.json:
// SessionStart -> session_start, PostToolUse (Edit|Write) -> tool_result, Stop -> session_stop. Logic lives in
// scripts/impeccable-hook.mjs. Hooks run unsandboxed; this one only spawns the committed Impeccable launcher.
// It never registers tool_call, so it cannot block an edit, and every failure yields no context.

import { createDesignHook } from '../../../scripts/impeccable-hook.mjs';

interface SessionContext {
  cwd: string;
  agent?: { kind?: string };
  sessionManager: { getSessionId(): string; getSessionFile?(): string | undefined };
}

interface ToolResultEvent {
  toolName: string;
  input?: unknown;
  isError?: boolean;
}

interface BeforeAgentStartEvent {
  systemPrompt: string[];
  reason?: string;
}

interface SessionStopEvent {
  stop_hook_active?: boolean;
}

type Handler<E> = (event: E, ctx: SessionContext) => unknown;

interface HookApi {
  on(event: 'session_start', handler: Handler<unknown>): void;
  on(event: 'before_agent_start', handler: Handler<BeforeAgentStartEvent>): void;
  on(event: 'tool_result', handler: Handler<ToolResultEvent>): void;
  on(event: 'session_stop', handler: Handler<SessionStopEvent>): void;
  on(event: 'session_shutdown', handler: Handler<unknown>): void;
}

const sessionOf = (ctx: SessionContext) => ({
  sessionId: ctx.sessionManager.getSessionId(),
  cwd: ctx.cwd,
  transcriptPath: ctx.sessionManager.getSessionFile?.() ?? '',
});

export default function impeccableDesignHook(pi: HookApi) {
  const hook = createDesignHook();

  pi.on('session_start', async (_event, ctx) => {
    // Factories are rebound to subagent sessions; the design brief is for the main Session only.
    if (ctx.agent?.kind === 'sub') return;
    try {
      await hook.sessionStart(sessionOf(ctx));
    } catch {
      // The design hook never breaks a session.
    }
  });

  // session_start cannot inject context, so the SessionStart text rides in on the first prompt.
  pi.on('before_agent_start', (event, ctx) => {
    try {
      if (ctx.agent?.kind === 'sub' || event.reason === 'revive') return undefined;
      const content = hook.takeStartContext(ctx.sessionManager.getSessionId());
      return content ? { systemPrompt: [...event.systemPrompt, content] } : undefined;
    } catch {
      return undefined;
    }
  });

  pi.on('tool_result', async (event, ctx) => {
    try {
      const additionalContext = await hook.postEdit(sessionOf(ctx), event);
      return additionalContext ? { additionalContext } : undefined;
    } catch {
      return undefined;
    }
  });

  pi.on('session_stop', async (event, ctx) => {
    try {
      const additionalContext = await hook.stop(sessionOf(ctx), { stopHookActive: event.stop_hook_active === true });
      return additionalContext ? { continue: true, additionalContext } : undefined;
    } catch {
      return undefined;
    }
  });

  pi.on('session_shutdown', (_event, ctx) => {
    try {
      hook.forget(ctx.sessionManager.getSessionId());
    } catch {
      // Nothing to clean up if the session is already gone.
    }
  });
}

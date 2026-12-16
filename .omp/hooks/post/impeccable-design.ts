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
  reason?: string;
}

interface SessionStopEvent {
  stop_hook_active?: boolean;
}

type Handler<E> = (event: E, ctx: SessionContext) => unknown;

interface HookApi {
  on(event: 'session_start', handler: Handler<unknown>): void;
  on(event: 'before_agent_start', handler: Handler<BeforeAgentStartEvent>): void;
  on(event: 'agent_start', handler: Handler<unknown>): void;
  on(event: 'tool_result', handler: Handler<ToolResultEvent>): void;
  on(event: 'session_stop', handler: Handler<SessionStopEvent>): void;
  on(event: 'session_shutdown', handler: Handler<unknown>): void;
}

const BRIEF_MESSAGE_TYPE = 'impeccable-design';

const sessionOf = (ctx: SessionContext) => ({
  sessionId: ctx.sessionManager.getSessionId(),
  cwd: ctx.cwd,
  transcriptPath: ctx.sessionManager.getSessionFile?.() ?? '',
});

// Factories are rebound to subagent sessions, which never fire session_stop: the design pass is main-Session only.
const isSubagent = (ctx: SessionContext) => ctx.agent?.kind === 'sub';

export default function impeccableDesignHook(pi: HookApi) {
  const hook = createDesignHook();

  pi.on('session_start', async (_event, ctx) => {
    if (isSubagent(ctx)) return;
    try {
      await hook.sessionStart(sessionOf(ctx));
    } catch {
      // The design hook never breaks a session.
    }
  });

  // session_start cannot inject context, so the brief rides in on the first prompt as a transcript message that
  // persists for the Session. It is only peeked here: OMP may prepare the same prompt again before accepting one.
  pi.on('before_agent_start', (event, ctx) => {
    try {
      if (isSubagent(ctx) || event.reason === 'revive') return undefined;
      const content = hook.peekStartContext(ctx.sessionManager.getSessionId());
      return content ? { message: { customType: BRIEF_MESSAGE_TYPE, content, display: false, attribution: 'agent' } } : undefined;
    } catch {
      return undefined;
    }
  });

  // The agent loop only starts for the accepted attempt, so the brief is delivered and can be dropped.
  pi.on('agent_start', (_event, ctx) => {
    try {
      if (!isSubagent(ctx)) hook.clearStartContext(ctx.sessionManager.getSessionId());
    } catch {
      // Nothing to clear if the session is already gone.
    }
  });

  pi.on('tool_result', async (event, ctx) => {
    try {
      if (isSubagent(ctx)) return undefined;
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

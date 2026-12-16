// Pure logic behind .omp/hooks/post/impeccable-design.ts. The hook file only wires OMP events to this module.
// Every failure path resolves to "no context": a design reminder must never block or break an OMP Session.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const UI_EXTENSIONS = new Set(['.tsx', '.jsx', '.html', '.vue', '.svelte', '.astro', '.css', '.scss', '.sass', '.less']);
// Plain scripts only count once the project has opted into Impeccable (same rule as the Claude hook).
const SCRIPT_EXTENSIONS = new Set(['.ts', '.js']);
const CONTEXT_MARKERS = ['PRODUCT.md', 'DESIGN.md', '.impeccable'];

export const LAUNCHER_CANDIDATES = [
  '.omp/skills/impeccable/scripts/impeccable',
  '.claude/skills/impeccable/scripts/impeccable',
];

/** Same budgets as the Claude Code hook entries in .claude/settings.local.json. */
export const TIMEOUTS_MS = { SessionStart: 5_000, PostToolUse: 5_000, Stop: 30_000 };

// OMP tool name -> the Claude Code tool name the engine's payload parser expects.
const CLAUDE_TOOL_NAMES = { edit: 'Edit', ast_edit: 'Edit', write: 'Write' };
const OUTPUT_LIMIT = 256 * 1024;

const toPosix = (file) => file.replaceAll('\\', '/');

/** True when the project has PRODUCT.md, DESIGN.md or an .impeccable folder at its root. */
export function projectHasDesignContext(cwd, exists = existsSync) {
  return CONTEXT_MARKERS.some((marker) => exists(path.join(cwd, marker)));
}

/** True when the engine reviews this file: a UI file always, a .ts/.js file only in a project with design context. */
export function isUiFile(file, hasDesignContext) {
  const extension = path.extname(file).toLowerCase();
  return UI_EXTENSIONS.has(extension) || (hasDesignContext && SCRIPT_EXTENSIONS.has(extension));
}

/** Claude Code tool name for an OMP file-editing tool, or undefined for every other tool. */
export function claudeToolName(toolName) {
  return Object.hasOwn(CLAUDE_TOOL_NAMES, toolName) ? CLAUDE_TOOL_NAMES[toolName] : undefined;
}

/** Concrete file paths named by an edit-tool input; skips globs and internal URLs such as local://. */
export function editedPaths(input) {
  if (!input || typeof input !== 'object') return [];
  const raw = [input.path, input.file_path, ...(Array.isArray(input.paths) ? input.paths : [])];
  const concrete = raw.filter((value) => typeof value === 'string' && value && !/[*?{}]|:\/\//.test(value));
  return [...new Set(concrete)];
}

/** First launcher found under `cwd`, as a forward-slash absolute path (sh on Windows cannot take backslashes). */
export function findLauncher(cwd, exists = existsSync) {
  for (const candidate of LAUNCHER_CANDIDATES) {
    const full = path.resolve(cwd, candidate);
    if (exists(full)) return toPosix(full);
  }
  return undefined;
}

/** The JSON document Claude Code pipes to a hook, which is the engine's only input contract. */
export function buildPayload(eventName, { sessionId, cwd, transcriptPath = '', filePath, toolName, stopHookActive = false }) {
  const base = { session_id: sessionId, transcript_path: transcriptPath, cwd: toPosix(cwd), hook_event_name: eventName };
  if (eventName === 'SessionStart') return { ...base, source: 'startup' };
  if (eventName === 'Stop') return { ...base, stop_hook_active: stopHookActive };
  const file = toPosix(filePath);
  return { ...base, tool_name: toolName, tool_input: { file_path: file }, tool_response: { filePath: file, success: true } };
}

/**
 * Text the engine wants the model to see: `hookSpecificOutput.additionalContext`, a blocking `reason`
 * (feedback to continue with, never a refusal), or plain text. Anything else means nothing to say.
 */
export function parseEngineOutput(stdout) {
  const text = typeof stdout === 'string' ? stdout.trim() : '';
  if (!text) return undefined;
  if (text[0] !== '{' && text[0] !== '[') return text;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const context = parsed?.hookSpecificOutput?.additionalContext;
  if (typeof context === 'string' && context.trim()) return context.trim();
  const reason = parsed?.decision === 'block' ? parsed.reason : undefined;
  return typeof reason === 'string' && reason.trim() ? reason.trim() : undefined;
}

/** Run the launcher with the payload on stdin. Resolves with the parsed context, or undefined on any failure. */
export function runEngine({ launcher, payload, cwd, timeoutMs, spawnFn = spawn }) {
  return new Promise((resolve) => {
    let settled = false;
    let output = '';
    let timer;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child;
    try {
      child = spawnFn('sh', [launcher, 'hook'], { cwd, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    } catch {
      finish(undefined);
      return;
    }
    timer = setTimeout(() => {
      child.kill();
      finish(undefined);
    }, timeoutMs);
    child.on('error', () => finish(undefined));
    child.stdout.on('data', (chunk) => {
      if (output.length < OUTPUT_LIMIT) output += chunk;
    });
    child.on('close', (code) => finish(code === 0 ? parseEngineOutput(output) : undefined));
    // A launcher that exits before reading stdin raises EPIPE; the close handler already settles the run.
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(payload));
  });
}

const joinContexts = (contexts) => {
  const present = contexts.filter(Boolean);
  return present.length ? present.join('\n\n') : undefined;
};

/** Stateful core of the hook: remembers touched UI files per Session so the Stop pass runs only when needed. */
export function createDesignHook({ run = runEngine, exists = existsSync } = {}) {
  const touched = new Map();
  const startContext = new Map();

  const call = async (eventName, session, extra) => {
    const launcher = findLauncher(session.cwd, exists);
    if (!launcher) return undefined;
    try {
      const payload = buildPayload(eventName, { ...session, ...extra });
      return await run({ launcher, payload, cwd: session.cwd, timeoutMs: TIMEOUTS_MS[eventName] });
    } catch {
      return undefined;
    }
  };

  return {
    /** Runs the SessionStart entry; its text waits for `takeStartContext` because session_start cannot inject context. */
    async sessionStart(session) {
      const context = await call('SessionStart', session);
      if (context) startContext.set(session.sessionId, context);
    },

    /** One-shot: the SessionStart text for this Session, then nothing. */
    takeStartContext(sessionId) {
      const context = startContext.get(sessionId);
      startContext.delete(sessionId);
      return context;
    },

    /** Per-edit scan for a successful OMP edit/write; returns the engine's findings for the edited UI files. */
    async postEdit(session, { toolName, input, isError }) {
      const claudeName = claudeToolName(toolName);
      if (!claudeName || isError) return undefined;
      const hasContext = projectHasDesignContext(session.cwd, exists);
      const files = editedPaths(input)
        .map((file) => path.resolve(session.cwd, file))
        .filter((file) => isUiFile(file, hasContext));
      if (files.length === 0) return undefined;
      const seen = touched.get(session.sessionId) ?? new Set();
      for (const file of files) seen.add(file);
      touched.set(session.sessionId, seen);
      const contexts = await Promise.all(files.map((filePath) => call('PostToolUse', session, { filePath, toolName: claudeName })));
      return joinContexts(contexts);
    },

    /** Deduplicated deep pass; skipped when no UI file was edited, and on the continuation the pass itself caused. */
    async stop(session, { stopHookActive = false } = {}) {
      if (stopHookActive || !touched.get(session.sessionId)?.size) return undefined;
      touched.delete(session.sessionId);
      return call('Stop', session, { stopHookActive });
    },

    /** Drops per-Session state once the Session is over. */
    forget(sessionId) {
      touched.delete(sessionId);
      startContext.delete(sessionId);
    },
  };
}

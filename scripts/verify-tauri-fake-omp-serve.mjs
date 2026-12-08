// Serve mode for the fake `omp`: a tape ending in `{"__serve__":"conversations"}` hands later commands to this responder.
// Files go in `<REFRACT_FAKE_OMP_SERVE_ROOT>/<cwd basename>/`; `serve-procs.jsonl` maps pid to dir. A `prompt` containing `HOLD`
// stays open until a `__serve_settle__` call or `abort_and_restore_queue`; a prompt sent while held answers `queued`.
// `REFRACT_FAKE_OMP_NEW_SESSION_REFUSALS` / `..._PROMPT_AFTER_NEW_REFUSALS` / `..._PROMPT_REFUSALS`: scratch files of N refusals.
// `REFRACT_FAKE_OMP_TREE_SEED` seeds get_tree/navigate_tree/fork/set_label; `..._TREE_REFUSALS`: N refusals; `..._TREE_CHUNK_BYTES`: N chunks get_tree.
// `STREAM_REPLY:<key>` in a prompt streams that reply of `fixtures/omp-frames/stream-replies.json` one chunk per `delayMs`.

import { mkdirSync, writeFileSync, appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createTree } from './verify-tauri-fake-omp-tree.mjs';
import { spawn } from 'node:child_process';

/** A child that outlives the turn like an agent's bash job; its pid goes to `REFRACT_FAKE_OMP_JOB_LOG` as `{ompPid,jobPid}`. */
function spawnJob(env, ompPid) {
  const job = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore', windowsHide: true });
  if (env.REFRACT_FAKE_OMP_JOB_LOG) appendFileSync(env.REFRACT_FAKE_OMP_JOB_LOG, `${JSON.stringify({ ompPid, jobPid: job.pid })}\n`);
}

const MODEL = { provider: 'example-provider', id: 'example-model-1', name: 'Example Model One' };

/** The five prewalk notices of OMP 19.4.1 (src/shared/prewalkNotice.ts) plus one text no parser knows. */
const PREWALK_NOTICES = {
  armed: `Prewalk: armed for ${MODEL.provider}/${MODEL.id} \u2014 will switch at the first edit/write once the todo list exists.`,
  direct: 'Auto-prewalk: direct (prewalk 0.21)',
  primary: 'Auto-prewalk: primary (prewalk 0.35)',
  'below-threshold': 'Auto-prewalk: prewalk 0.55 (below threshold)',
  suggested: 'Auto-prewalk: prewalk 0.82',
  unknown: 'Auto-prewalk: the router is warming up'
};

/** `2026-11-19T10:15:30.123Z` as omp names files: `:` and `.` become `-`. */
export const fileStamp = (ms) => new Date(ms).toISOString().replace(/[:.]/g, '-');

export const chunkLines = (text, part, chunkId) => {
  const bytes = Buffer.from(text, 'utf8');
  const count = Math.ceil(bytes.length / part);
  return Array.from({ length: count }, (_, index) =>
    JSON.stringify({ type: 'rpc_chunk', chunkId, index, count, byteLength: bytes.length, data: bytes.subarray(index * part, (index + 1) * part).toString('base64') })
  );
};

export function createServe({ emit, writeLine, substituteText, root, cwd, pid, env }) {
  const dir = path.join(root, path.basename(cwd));
  let prewalkArmed = false;
  mkdirSync(dir, { recursive: true });
  appendFileSync(path.join(root, 'serve-procs.jsonl'), `${JSON.stringify({ pid, cwd, dir })}\n`);
  let lastMs = 0;
  let counter = 0;
  let current = null;
  let messageCount = 0;
  let held = false;
  let turnId = null;

  const newPath = () => {
    lastMs = Math.max(Date.now(), lastMs + 1);
    counter += 1;
    return path.join(dir, `${fileStamp(lastMs)}_p${pid}c${counter}.jsonl`);
  };
  const newFile = () => {
    const file = newPath();
    writeFileSync(file, `${JSON.stringify({ type: 'title', title: `Conversation ${counter}` })}\n`);
    return file;
  };
  current = newFile();
  const tree = env.REFRACT_FAKE_OMP_TREE_SEED ? createTree({ seedPath: env.REFRACT_FAKE_OMP_TREE_SEED, file: current, cwd, newPath }) : null;

  const takeFrom = (file) => {
    if (!file || !existsSync(file)) return false;
    const left = Number(readFileSync(file, 'utf8').trim()) || 0;
    if (left <= 0) return false;
    writeFileSync(file, String(left - 1));
    return true;
  };
  const takeRefusal = () => takeFrom(env.REFRACT_FAKE_OMP_NEW_SESSION_REFUSALS);
  let refuseNextPrompt = false;

  const loadStreamReplies = () => JSON.parse(readFileSync(new URL('./fixtures/omp-frames/stream-replies.json', import.meta.url), 'utf8'));
  let streaming = null;

  const settle = (status) => {
    held = false;
    const streamed = streaming;
    streaming = null;
    if (streamed) {
      // An abort mid-stream still closes the message with what was sent so far, as omp does.
      clearTimeout(streamed.timer);
      const message = { role: 'assistant', content: [{ type: 'text', text: streamed.text }], timestamp: 0 };
      emit({ type: 'message_end', messageId: streamed.id, message });
      if (tree) tree.addMessage(message);
    } else if (status === 'completed') {
      emit({ type: 'message_start', messageId: `msg-a${messageCount}`, message: { role: 'assistant', content: [{ type: 'text', text: '' }], timestamp: 0 } });
      emit({ type: 'message_end', messageId: `msg-a${messageCount}`, message: { role: 'assistant', content: [{ type: 'text', text: 'Noted.' }], timestamp: 0 } });
      if (tree) tree.addMessage({ role: 'assistant', content: [{ type: 'text', text: 'Noted.' }], timestamp: 0 });
    }
    messageCount += 1;
    emit({ type: 'queue_update', steering: [], followUp: [], liveSteered: 0 });
    emit({ type: 'agent_end', messages: [], isTerminal: true, yielded: false });
    emit({ id: turnId, type: 'prompt_result', agentInvoked: true, status, sessionSettled: true });
    emit({ type: 'session_settled' });
  };

  /** The turn stays held while it streams, so a prompt sent meanwhile answers `queued` and an abort ends it. */
  const streamReply = (key) => {
    const spec = loadStreamReplies()[key];
    if (!spec) return false;
    held = true;
    const id = `msg-a${messageCount}`;
    const chunks = [...spec.chunks];
    streaming = { id, text: '', timer: null };
    emit({ type: 'message_start', messageId: id, message: { role: 'assistant', content: [{ type: 'text', text: '' }], timestamp: 0 } });
    const next = () => {
      if (!streaming || streaming.id !== id) return;
      if (chunks.length === 0) return settle('completed');
      streaming.text += chunks.shift();
      emit({ type: 'message_update', messageId: id, assistantMessageEvent: { type: 'text_delta', contentIndex: 0, partial: { role: 'assistant', content: [{ type: 'text', text: streaming.text }], timestamp: 0 } } });
      streaming.timer = setTimeout(next, spec.delayMs);
    };
    next();
    return true;
  };

  const handle = (cmd) => {
    const reply = (extra = {}) => emit({ id: cmd.id, type: 'response', command: cmd.type, success: true, ...extra });
    const refuse = (error, code) => emit({ id: cmd.id, type: 'response', command: cmd.type, success: false, error, ...(code ? { code } : {}) });
    const treeReply = (r) => (r.error ? refuse(r.error, r.code) : reply(r.data ? { data: r.data } : {}));
    if (tree && held && (cmd.type === 'navigate_tree' || cmd.type === 'fork')) {
      return refuse(`Cannot ${cmd.type === 'fork' ? 'fork' : 'navigate'} the session while session maintenance or user work is still running`, 'session_busy');
    }
    if (tree && (cmd.type === 'navigate_tree' || cmd.type === 'fork') && takeFrom(env.REFRACT_FAKE_OMP_TREE_REFUSALS)) return refuse('fixture refused the tree action');
    switch (cmd.type) {
      case 'negotiate_protocol':
        return reply({ data: { protocolVersion: 2 } });
      case 'set_ask_dialog': {
        reply({ data: { enabled: true } });
        // Opt-in `REFRACT_FAKE_OMP_SERVE_COMMANDS` is the builtin list omp reports after set_ask_dialog, as `name=sub|sub,...`; without it a slash command is refused as commands-unavailable.
        const entries = (env.REFRACT_FAKE_OMP_SERVE_COMMANDS ?? '').split(',').filter(Boolean);
        if (entries.length > 0) {
          const commands = entries.map((entry) => {
            const [name, subs = ''] = entry.split('=');
            return { name, description: `Fake ${name} command`, source: 'builtin', subcommands: subs.split('|').filter(Boolean).map((sub) => ({ name: sub, description: `Fake ${sub}` })) };
          });
          emit({ type: 'available_commands_update', commands });
        }
        return;
      }
      case 'get_state': {
        // A scratch file of tool names stands in for the MCP tools omp reports after its servers join; read per reply so a check changes it between launches.
        const dumpFile = env.REFRACT_FAKE_OMP_SERVE_DUMP_TOOLS_FILE;
        const dumpTools = dumpFile && existsSync(dumpFile) ? JSON.parse(readFileSync(dumpFile, 'utf8')) : undefined;
        return reply({ data: { sessionFile: current, sessionId: tree?.sessionId ?? `sess-1861-${pid}`, messageCount: tree ? tree.messages().length : messageCount, isSettled: !held, isStreaming: held, model: MODEL, thinkingLevel: 'medium', ...(dumpTools ? { dumpTools } : {}) } });
      }
      case 'get_messages_page':
      case 'get_messages':
        if (tree) return reply({ data: { messages: tree.messages(), totalMessages: tree.messages().length } });
        return reply({ data: { messages: [], totalMessages: 0 } });
      case 'get_tree': {
        if (!tree) return reply();
        const text = substituteText(tree.getTreeFrame(cmd.id));
        const part = Number(env.REFRACT_FAKE_OMP_TREE_CHUNK_BYTES) || 0;
        if (part > 0) for (const line of chunkLines(text, part, `tree-${cmd.id}`)) writeLine(line);
        else writeLine(text);
        return;
      }
      case 'navigate_tree':
        return tree ? treeReply(tree.navigate(cmd.entryId)) : reply();
      case 'fork': {
        if (!tree) return reply();
        const result = tree.fork(cmd.entryId);
        if (!result.error) current = tree.file;
        return treeReply(result);
      }
      case 'set_label':
        return tree ? treeReply(tree.setLabel(cmd.entryId, cmd.label)) : reply();
      case 'new_session':
        if (takeRefusal()) return refuse('fixture refused new_session');
        current = newFile();
        messageCount = 0;
        refuseNextPrompt = takeFrom(env.REFRACT_FAKE_OMP_PROMPT_AFTER_NEW_REFUSALS);
        return reply({ data: { cancelled: false } });
      case 'switch_session':
        if (typeof cmd.sessionPath !== 'string' || !existsSync(cmd.sessionPath)) return refuse('no such Conversation file');
        current = cmd.sessionPath;
        messageCount = 1;
        return reply({ data: { cancelled: false } });
      case 'prompt': {
        if (refuseNextPrompt) {
          refuseNextPrompt = false;
          return refuse('fixture refused the first prompt after new_session');
        }
        if (takeFrom(env.REFRACT_FAKE_OMP_PROMPT_REFUSALS)) return refuse('fixture refused the prompt');
        turnId = cmd.id;
        reply(held ? { queued: true } : {});
        const text = typeof cmd.message === 'string' ? cmd.message : '';
        const slashPrewalk = /^\/prewalk( off)?$/.exec(text.trim());
        if (slashPrewalk) {
          // omp answers the slash command with command_output and runs no agent turn (wording from fixtures/omp-frames/prewalk-695.jsonl).
          const wasArmed = prewalkArmed;
          prewalkArmed = !slashPrewalk[1];
          emit({ type: 'command_output', text: prewalkArmed ? 'Prewalk on: switching to example-model-1 at the next edit/write (todo-gated).' : wasArmed ? 'Prewalk off: staying on example-model-1.' : 'Prewalk already off' });
          emit({ id: turnId, type: 'prompt_result', agentInvoked: false, status: 'completed', sessionSettled: true });
          emit({ type: 'session_settled' });
          return;
        }
        emit({ type: 'agent_start' });
        const images = Array.isArray(cmd.images) ? cmd.images : [];
        const message = { role: 'user', content: [{ type: 'text', text }, ...images], timestamp: 0 };
        emit({ type: 'message_start', messageId: `msg-u${messageCount}`, message });
        emit({ type: 'message_end', messageId: `msg-u${messageCount}`, message });
        if (tree) tree.addMessage(message);
        else appendFileSync(current, `${JSON.stringify({ type: 'message', message })}\n`);
        messageCount += 1;
        // `PREWALK_NOTICE:<key>` in a prompt makes omp send that prewalk notice (#2563); `GOAL_ON` first makes a goal live.
        // Once armed, a `suggested` marker answers `armed` instead, as omp does after the Yes path's `/prewalk`.
        if (text.includes('GOAL_ON')) emit({ type: 'goal_updated', goal: { objective: 'Ship the prewalk check', status: 'active' } });
        const marker = /PREWALK_NOTICE:([a-z-]+)/.exec(text);
        if (marker) {
          const key = marker[1] === 'suggested' && prewalkArmed ? 'armed' : marker[1];
          if (PREWALK_NOTICES[key]) emit({ type: 'notice', level: 'info', source: 'prewalk', message: PREWALK_NOTICES[key] });
          if (key === 'armed') prewalkArmed = true;
        }
        // #2670: `CALLS:<n>` makes n extra model calls (assistant message_end frames) before the turn settles, so a check crosses the
        // threshold and the grace window without a model; `SPAWN_JOB` starts a child standing in for an agent's bash job.
        const callsMarker = /CALLS:(\d+)/.exec(text);
        for (let i = 0; callsMarker && i < Number(callsMarker[1]); i++) {
          emit({ type: 'message_end', messageId: `msg-c${messageCount}-${i}`, message: { role: 'assistant', content: [{ type: 'text', text: `Step ${i + 1}.` }], timestamp: 0 } });
        }
        if (text.includes('SPAWN_JOB')) spawnJob(env, pid);
        const stream = /STREAM_REPLY:([a-z0-9-]+)/.exec(text);
        if (stream && streamReply(stream[1])) return;
        if (text.includes('HOLD')) held = true;
        else settle('completed');
        return;
      }
      case 'abort_and_restore_queue':
      case 'abort':
        reply({ data: { steering: [], followUp: [] } });
        if (held) settle('aborted');
        return;
      default:
        return reply();
    }
  };

  return { handle, settleHeld: () => held && settle('completed'), dir };
}

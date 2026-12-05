// Serve mode for the fake `omp` (#1861): a tape ending in `{"__serve__":"conversations"}` hands later commands to this responder.
// Files go in `<REFRACT_FAKE_OMP_SERVE_ROOT>/<cwd basename>/`; `serve-procs.jsonl` maps pid to dir. A `prompt` containing `HOLD`
// stays open until a `__serve_settle__` call or `abort_and_restore_queue`; a prompt sent while held answers `queued` (#2013).
// `REFRACT_FAKE_OMP_NEW_SESSION_REFUSALS` / `..._PROMPT_AFTER_NEW_REFUSALS` / `..._PROMPT_REFUSALS`: scratch files of N refusals.
// `REFRACT_FAKE_OMP_TREE_SEED` (see fake-omp-tree.mjs) seeds a tree for get_tree/navigate_tree/fork/set_label (#696).
// `REFRACT_FAKE_OMP_TREE_REFUSALS`: scratch file of N refusals for navigate_tree/fork on an idle tree (#2536).

import { mkdirSync, writeFileSync, appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createTree } from './verify-tauri-fake-omp-tree.mjs';

const MODEL = { provider: 'example-provider', id: 'example-model-1', name: 'Example Model One' };

/** `2026-11-19T10:15:30.123Z` as omp names files: `:` and `.` become `-`. */
export const fileStamp = (ms) => new Date(ms).toISOString().replace(/[:.]/g, '-');

export function createServe({ emit, root, cwd, pid, env }) {
  const dir = path.join(root, path.basename(cwd));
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

  const settle = (status) => {
    held = false;
    if (status === 'completed') {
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
      case 'set_ask_dialog':
        return reply({ data: { enabled: true } });
      case 'get_state': {
        // A scratch file of tool names stands in for the MCP tools omp reports after its servers join (#2672); read per reply so a check changes it between launches.
        const dumpFile = env.REFRACT_FAKE_OMP_SERVE_DUMP_TOOLS_FILE;
        const dumpTools = dumpFile && existsSync(dumpFile) ? JSON.parse(readFileSync(dumpFile, 'utf8')) : undefined;
        return reply({ data: { sessionFile: current, sessionId: tree?.sessionId ?? `sess-1861-${pid}`, messageCount: tree ? tree.messages().length : messageCount, isSettled: !held, isStreaming: held, model: MODEL, thinkingLevel: 'medium', ...(dumpTools ? { dumpTools } : {}) } });
      }
      case 'get_messages_page':
      case 'get_messages':
        if (tree) return reply({ data: { messages: tree.messages(), totalMessages: tree.messages().length } });
        return reply({ data: { messages: [], totalMessages: 0 } });
      case 'get_tree':
        return tree ? reply({ data: tree.getTree() }) : reply();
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
        emit({ type: 'agent_start' });
        const message = { role: 'user', content: [{ type: 'text', text }], timestamp: 0 };
        emit({ type: 'message_start', messageId: `msg-u${messageCount}`, message });
        emit({ type: 'message_end', messageId: `msg-u${messageCount}`, message });
        if (tree) tree.addMessage(message);
        else appendFileSync(current, `${JSON.stringify({ type: 'message', message })}\n`);
        messageCount += 1;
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

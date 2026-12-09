import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messageText, textParts, checklistJsonArgs } from './verify-tauri-2644-request-text.mjs';
import { startMockModel } from './verify-tauri-2644-mock-model.mjs';

const ARGS = { action: 'create', requestId: 'live-2644-real', title: 'Auto run 2644 real', items: [{ text: 'Seed step', owner: 'agent', agentCompletable: true }] };

// The user message shape the installed omp sent (copied from a real mock-requests.jsonl, path anonymised): a reminder part, then the real text.
const REAL_USER_CONTENT = [
  { type: 'text', text: "<system-reminder>\nToday: 2026-12-09; current working directory: 'C:/scratch/2644-live/repo'. Do not repeat this information in your reply.\n</system-reminder>" },
  { type: 'text', text: `CHECKLIST_JSON:${JSON.stringify(ARGS)}` }
];
const REAL_TOOLS = ['read', 'bash', 'refract_ask', 'refract_checklist', 'refract_stop_session'];

test('messageText joins the text parts and never JSON-dumps the array', () => {
  const text = messageText(REAL_USER_CONTENT);
  assert.ok(text.startsWith('<system-reminder>'));
  assert.ok(text.endsWith(JSON.stringify(ARGS)));
  assert.ok(!text.includes('"type":"text"'));
});

test('a plain string is one part and a non-content value has none', () => {
  assert.deepEqual(textParts('hello'), ['hello']);
  assert.equal(messageText(null), '');
});

test('checklistJsonArgs takes the payload from the part that carries it, not from the reminder part', () => {
  assert.deepEqual(checklistJsonArgs(REAL_USER_CONTENT), ARGS);
  assert.deepEqual(checklistJsonArgs(`CHECKLIST_JSON:${JSON.stringify(ARGS)}`), ARGS);
  assert.equal(checklistJsonArgs(REAL_USER_CONTENT.slice(0, 1)), null);
});

const post = (port, content) =>
  fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content }], tools: REAL_TOOLS.map((name) => ({ type: 'function', function: { name } })) }) });

test('the mock model turns a real array-content CHECKLIST_JSON request into a refract_checklist tool call with those arguments', async () => {
  const mock = await startMockModel({ port: 0 });
  try {
    const body = await (await post(mock.server.address().port, REAL_USER_CONTENT)).text();
    const toolChunk = body.split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6))).find((c) => c.choices[0].delta.tool_calls?.[0]?.function?.name);
    assert.equal(toolChunk.choices[0].delta.tool_calls[0].function.name, 'refract_checklist');
    const argChunk = body.split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6))).find((c) => c.choices[0].delta.tool_calls?.[0]?.function?.arguments);
    assert.deepEqual(JSON.parse(argChunk.choices[0].delta.tool_calls[0].function.arguments), ARGS);
    assert.ok(mock.requests[0].users[0].includes('Seed step'));
  } finally {
    mock.server.closeAllConnections();
    mock.server.close();
  }
});

test('the mock model parks a HOLD request sent as content parts until release()', async () => {
  const mock = await startMockModel({ port: 0 });
  try {
    const pending = post(mock.server.address().port, [REAL_USER_CONTENT[0], { type: 'text', text: 'HOLD count slowly until told to stop' }]);
    for (let i = 0; i < 50 && mock.heldCount() < 1; i += 1) await new Promise((r) => setTimeout(r, 20));
    assert.equal(mock.heldCount(), 1);
    mock.release();
    assert.ok((await (await pending).text()).includes('Held turn finished.'));
  } finally {
    mock.server.closeAllConnections();
    mock.server.close();
  }
});

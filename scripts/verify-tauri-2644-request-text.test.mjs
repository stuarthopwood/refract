import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messageText, textParts, checklistJsonArgs, toolJsonCall } from './verify-tauri-2644-request-text.mjs';
import { startMockModel } from './verify-tauri-2644-mock-model.mjs';

const ARGS = { action: 'create', requestId: 'live-2644-real', title: 'Auto run 2644 real', items: [{ text: 'Seed step', owner: 'agent', agentCompletable: true }] };

// The user message shape the installed omp sent (copied from a real mock-requests.jsonl, path anonymised): a reminder part, then the real text.
const REAL_USER_CONTENT = [
  { type: 'text', text: "<system-reminder>\nToday: 2026-12-09; current working directory: 'C:/scratch/2644-live/repo'. Do not repeat this information in your reply.\n</system-reminder>" },
  { type: 'text', text: `CHECKLIST_JSON:${JSON.stringify(ARGS)}` }
];
const REAL_TOOLS = ['read', 'bash', 'refract_ask', 'refract_checklist', 'refract_stop_session'];

test('messageText drops the system-reminder part, joins the rest and never JSON-dumps the array', () => {
  const text = messageText(REAL_USER_CONTENT);
  assert.equal(text, `CHECKLIST_JSON:${JSON.stringify(ARGS)}`);
  assert.ok(!text.includes('system-reminder'));
  assert.ok(!text.includes('"type":"text"'));
});

const REMINDER_WITH_HOLD_AND_ENVELOPE = {
  type: 'text',
  text: '\n  <system-reminder>\nHOLD item="x" trigger="scheduled" CHECKLIST_JSON:{"action":"create"}\n</system-reminder>'
};

test('a reminder that contains HOLD, an envelope or the checklist marker is ignored, even with leading whitespace or as a bare string part', () => {
  const content = [REMINDER_WITH_HOLD_AND_ENVELOPE, { type: 'text', text: 'hello' }];
  assert.equal(messageText(content), 'hello');
  assert.equal(checklistJsonArgs(content), null);
  assert.deepEqual(textParts(['<system-reminder>HOLD</system-reminder>', 'real']), ['real']);
  assert.deepEqual(textParts('<system-reminder>HOLD</system-reminder>'), []);
});

test('a string part that starts with a reminder keeps the real text after it', () => {
  assert.deepEqual(textParts('<system-reminder>\nToday: x\n</system-reminder>\nCHECKLIST_JSON:{"a":1}'), ['CHECKLIST_JSON:{"a":1}']);
  assert.equal(messageText('<system-reminder>cwd</system-reminder>real question'), 'real question');
  assert.deepEqual(checklistJsonArgs('<system-reminder>cwd</system-reminder>\nCHECKLIST_JSON:{"a":1}'), { a: 1 });
});

test('a reminder in the middle of a part is removed with its HOLD or envelope, and the text around it stays', () => {
  const middle = 'before\n<system-reminder>HOLD <checklist-item item="x" trigger="scheduled"> CHECKLIST_JSON:{"b":2}</system-reminder>\nafter';
  const text = messageText([{ type: 'text', text: middle }]);
  assert.ok(text.startsWith('before') && text.endsWith('after'));
  assert.doesNotMatch(text, /HOLD|checklist-item|CHECKLIST_JSON|system-reminder/);
  assert.equal(checklistJsonArgs([{ type: 'text', text: middle }]), null);
  assert.deepEqual(textParts('a<system-reminder>1</system-reminder>b<system-reminder>2</system-reminder>c'), ['abc']);
});

test('an unclosed reminder is dropped to the end of its part rather than leaking its text', () => {
  assert.deepEqual(textParts('keep <system-reminder>HOLD forever'), ['keep']);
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

// Why: a mock that wrongly parks a reply must fail the test, not hang it.
const post = (port, content) =>
  fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', signal: AbortSignal.timeout(3000), body: JSON.stringify({ messages: [{ role: 'user', content }], tools: REAL_TOOLS.map((name) => ({ type: 'function', function: { name } })) }) });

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

test('the mock model turns a TOOL_JSON request into a call of that tool with those arguments, ahead of a HOLD in the same text', async () => {
  const mock = await startMockModel({ port: 0 });
  const call = { tool: 'task', args: { context: 'c', tasks: [{ task: 'HOLD child', solutionSpace: 's' }] } };
  const ask = (tools) => fetch(`http://127.0.0.1:${mock.server.address().port}/v1/chat/completions`, { method: 'POST', signal: AbortSignal.timeout(3000), body: JSON.stringify({ messages: [{ role: 'user', content: `TOOL_JSON:${JSON.stringify(call)}` }], tools: tools.map((name) => ({ type: 'function', function: { name } })) }) }).then((r) => r.text());
  try {
    const body = await ask(['read', 'task']);
    const chunks = body.split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)));
    assert.equal(chunks.find((c) => c.choices[0].delta.tool_calls?.[0]?.function?.name).choices[0].delta.tool_calls[0].function.name, 'task');
    assert.deepEqual(JSON.parse(chunks.find((c) => c.choices[0].delta.tool_calls?.[0]?.function?.arguments).choices[0].delta.tool_calls[0].function.arguments), call.args);
    assert.equal(mock.heldCount(), 0);
  } finally {
    mock.release();
    mock.server.closeAllConnections();
    mock.server.close();
  }
});

test('a HOLD that appears only in a reminder part does not park the mock, and the logged user text excludes the reminder', async () => {
  const mock = await startMockModel({ port: 0 });
  try {
    const body = await (await post(mock.server.address().port, [REMINDER_WITH_HOLD_AND_ENVELOPE, { type: 'text', text: 'hello' }])).text();
    assert.ok(body.includes('Acknowledged.'));
    assert.equal(mock.heldCount(), 0);
    assert.deepEqual(mock.requests[0].users, ['hello']);
    assert.equal(mock.requests[0].last, 'hello');
  } finally {
    mock.server.closeAllConnections();
    mock.server.close();
  }
});

test('toolJsonCall reads the call from the part that carries the marker and ignores a reminder that quotes it', () => {
  const call = { tool: 'task', args: { context: 'c', tasks: [{ task: 'HOLD', solutionSpace: 's' }] } };
  const content = [{ type: 'text', text: '<system-reminder>TOOL_JSON:{"tool":"wrong"}</system-reminder>' }, { type: 'text', text: `TOOL_JSON:${JSON.stringify(call)}` }];
  assert.deepEqual(toolJsonCall(content), call);
  assert.equal(toolJsonCall('plain text'), null);
});

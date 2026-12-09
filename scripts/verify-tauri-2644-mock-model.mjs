// In-process OpenAI-compatible mock model for the real-omp live check; no real model is ever called.
// A user message containing "CHECKLIST_JSON:<json>" makes the agent call the checklist host tool with that JSON as its
// arguments; one containing "HOLD" parks the reply (with SSE keep-alive comments) until `release()`. Every request is logged with its user-side texts.
import http from 'node:http';
import { appendFileSync } from 'node:fs';

const KEEP_ALIVE_MS = 5000;

const chunk = (delta, finish) => ({
  id: 'chatcmpl-mock',
  object: 'chat.completion.chunk',
  created: Math.floor(Date.now() / 1000),
  model: 'probe-model',
  choices: [{ index: 0, delta, finish_reason: finish ?? null }]
});

function sendChunks(res, chunks) {
  if (res.destroyed) return;
  if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

const textOf = (content) => (typeof content === 'string' ? content : JSON.stringify(content));
const say = (text) => [chunk({ role: 'assistant', content: text }), chunk({}, 'stop')];

function toolCall(callId, name, args) {
  const call = { index: 0, id: callId, type: 'function', function: { name, arguments: '' } };
  return [chunk({ role: 'assistant', content: null, tool_calls: [call] }), chunk({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }] }), chunk({}, 'tool_calls')];
}

/** Resolves once listening. `requests` is every request in order; `heldCount()` is how many replies are parked. */
export function startMockModel({ port, logFile }) {
  const requests = [];
  let held = 0;
  let gate = new Promise(() => {});
  let releaseGate = () => {};
  let calls = 0;
  const arm = () => (gate = new Promise((resolve) => (releaseGate = resolve)));
  arm();

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{"data":[]}');
      }
      let json = {};
      try {
        json = JSON.parse(body);
      } catch {
        // A malformed body gets the plain acknowledgement.
      }
      const messages = json.messages || [];
      const last = messages[messages.length - 1];
      const lastText = last ? textOf(last.content) : '';
      const users = messages.filter((m) => m.role === 'user').map((m) => textOf(m.content));
      const tools = (json.tools || []).map((t) => t.function?.name);
      const entry = { at: Date.now(), lastRole: last?.role, last: lastText.slice(0, 400), users, tools };
      requests.push(entry);
      if (logFile) appendFileSync(logFile, JSON.stringify(entry) + '\n');

      if (last?.role === 'user' && lastText.includes('HOLD')) {
        held += 1;
        // Why: omp aborts a model stream that stays silent for too long, which would end the held turn the steer check needs running.
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), KEEP_ALIVE_MS);
        res.on('close', () => clearInterval(keepAlive));
        await gate;
        clearInterval(keepAlive);
        held -= 1;
        return sendChunks(res, say('Held turn finished.'));
      }
      const marker = last?.role === 'user' ? lastText.indexOf('CHECKLIST_JSON:') : -1;
      if (marker >= 0) {
        const name = tools.find((t) => /checklist/i.test(t ?? ''));
        if (name) {
          calls += 1;
          return sendChunks(res, toolCall(`call_checklist_${calls}`, name, JSON.parse(lastText.slice(marker + 'CHECKLIST_JSON:'.length))));
        }
      }
      return sendChunks(res, say('Acknowledged.'));
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () =>
      resolve({
        server,
        requests,
        heldCount: () => held,
        release: () => {
          releaseGate();
          arm();
        }
      })
    );
  });
}

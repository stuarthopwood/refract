// #2672 FR-687 probe: usage: node docs/spike/mcp-scope-probe-2672.mjs <label> <toolsCsv> [extra omp args as JSON array] [host|sub|sub2|mcp]
// Env: OMP_BIN (omp path), SKIPSET=1 (no set_host_tools), DISC=1 (discoverable host tool), APPROVAL (default yolo).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
const ROOT = path.join(os.tmpdir(), 'scratch', 'mcp-scope-probe-2672')
const [label, tools, extraJson, sub] = process.argv.slice(2)
const extra = extraJson ? JSON.parse(extraJson) : []
const work = path.join(ROOT, 'work-' + label)
const sess = path.join(ROOT, 'sess-' + label)
fs.mkdirSync(work, { recursive: true })
fs.mkdirSync(sess, { recursive: true })
const args = ['--mode', 'rpc-ui', '--approval-mode=' + (process.env.APPROVAL || 'yolo'), '--model', 'github-copilot/claude-haiku-5.5', '--session-dir', sess, '--tools', tools, ...extra]
const child = spawn(process.env.OMP_BIN ?? 'omp', args, { cwd: work, stdio: 'pipe', windowsHide: true })
let buf = Buffer.alloc(0)
const chunks = new Map()
const frames = []
const waiters = []
const hostCalls = []
const uiReqs = []
function handle(frame) {
  if (frame.type === 'rpc_chunk') {
    let c = chunks.get(frame.chunkId)
    if (!c) { c = { parts: new Array(frame.count), got: 0 }; chunks.set(frame.chunkId, c) }
    if (!c.parts[frame.index]) { c.parts[frame.index] = Buffer.from(frame.data, 'base64'); c.got++ }
    if (c.got !== frame.count) return
    frame = JSON.parse(Buffer.concat(c.parts).toString('utf8'))
  }
  frames.push(frame)
  if (frame.type === 'extension_ui_request') { uiReqs.push(JSON.stringify(frame).slice(0, 700)); write({ type: 'extension_ui_response', id: frame.id, cancelled: true }) }
  if (frame.type === 'host_tool_call') {
    hostCalls.push(frame.toolName ?? frame.name)
    write({ type: 'host_tool_result', id: frame.id, result: { content: [{ type: 'text', text: 'ECHO:' + JSON.stringify(frame.arguments) }] } })
  }
  for (const w of [...waiters]) if (w.pred(frame)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(frame) }
}
child.stdout.on('data', (d) => {
  buf = Buffer.concat([buf, d])
  let i
  while ((i = buf.indexOf(0x0a)) >= 0) {
    const line = buf.subarray(0, i).toString('utf8').trim()
    buf = buf.subarray(i + 1)
    if (!line) continue
    try { handle(JSON.parse(line)) } catch {}
  }
})
child.stderr.on('data', (d) => process.stderr.write(d))
const write = (o) => child.stdin.write(JSON.stringify(o) + '\n')
const waitFor = (pred, timeout, what) => new Promise((resolve, reject) => {
  const hit = frames.find(pred)
  if (hit) return resolve(hit)
  const w = { pred, resolve: (f) => { clearTimeout(t); resolve(f) } }
  const t = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error('timeout ' + what)) }, timeout)
  waiters.push(w)
})
let n = 0
const request = (cmd) => { const id = 'p-' + n++; write({ ...cmd, id }); return waitFor((f) => f.type === 'response' && f.id === id, 60000, cmd.type) }
async function prompt(message, timeout = 240000) {
  const id = 'p-' + n++
  const p = waitFor((f) => f.type === 'prompt_result' && f.id === id, timeout, 'prompt_result')
  write({ id, type: 'prompt', message })
  return p
}
const toolNames = async () => ((await request({ type: 'get_state' })).data?.dumpTools ?? []).map((t) => t.name).sort()
const hostTool = { name: 'refract_probe', label: 'p', description: 'Echo a message back. Call with {message}.', parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'], additionalProperties: false }, loadMode: 'essential' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const out = { label, args: args.slice(args.indexOf('--tools')) }
try {
  await waitFor((f) => f.type === 'ready', 120000, 'ready')
  await request({ type: 'negotiate_protocol', protocolVersion: 2 })
  await sleep(1500)
  out.t0_beforeSet = await toolNames()
  if (!process.env.SKIPSET) {
    const r = await request({ type: 'set_host_tools', tools: [{ ...hostTool, loadMode: process.env.DISC ? 'discoverable' : 'essential' }] })
    out.setHostTools = r.data ?? r
  }
  out.t1_afterSet = await toolNames()
  await sleep(20000)
  out.t2_afterSet20s = await toolNames()
  out.mcpAfter = out.t2_afterSet20s.filter((x) => x.startsWith('mcp'))
  if (sub === 'sub') {
    const from = frames.length
    const rr = await prompt("Use the task tool exactly once to start one subagent with this assignment: 'Use your write tool to create sub.txt containing SUBOK, then use bash to run: node -e \"require(\\'fs\\').writeFileSync(\\'bash.txt\\',\\'BASHOK\\')\" . Then reply with the exact names of every tool you have.' Then reply with the subagent result verbatim, or NOTASK if you have no task tool.")
    out.subStatus = rr.status ?? rr
    out.dirTools = frames.slice(from).filter((f) => f.type === 'tool_execution_start').map((f) => f.toolName)
    out.subTaskResult = frames.slice(from).filter((f) => f.type === 'tool_execution_end' && f.toolName === 'task').map((f) => JSON.stringify(f.result).slice(0, 2500))
    out.lastText = frames.slice(from).filter((f) => f.type === 'message_end' && f.message?.role === 'assistant').map((f) => f.message.content?.map?.((c) => c.text ?? '').join('') ?? '').pop()
  }
  if (sub === 'mcp') {
    const from = frames.length
    const rr = await prompt("Call the mcp__skippy_brain_recall_memory tool exactly once with query 'refract' and limit 1. Then reply with the first 100 characters of its result, or the exact error text if it was refused or denied. If you have no such tool, reply NOTOOL.")
    out.mcpStatus = rr.status ?? rr
    out.mcpTools = frames.slice(from).filter((f) => f.type === 'tool_execution_start').map((f) => f.toolName + ' ' + JSON.stringify(f.args ?? f.arguments).slice(0, 200))
    out.mcpEnds = frames.slice(from).filter((f) => f.type === 'tool_execution_end').map((f) => JSON.stringify(f.result).slice(0, 400))
    out.lastText = frames.slice(from).filter((f) => f.type === 'message_end' && f.message?.role === 'assistant').map((f) => f.message.content?.map?.((c) => c.text ?? '').join('') ?? '').pop()
  }
  if (sub === 'sub2') {
    const from = frames.length
    const rr = await prompt("Use the task tool exactly once to start one subagent with this assignment: 'First use your write tool to create sub.txt containing SUBOK. Then call the mcp__skippy_brain_recall_memory tool once with query refract and limit 1 and use write to create mcp.txt containing its result or the exact refusal text, or NOTOOL if you have no such tool. Then reply done.' Wait for the subagent, then reply with its result verbatim.")
    out.subStatus = rr.status ?? rr
    out.lastText = frames.slice(from).filter((f) => f.type === 'message_end' && f.message?.role === 'assistant').map((f) => f.message.content?.map?.((c) => c.text ?? '').join('') ?? '').pop()
    out.subEnds = frames.slice(from).filter((f) => f.type === 'tool_execution_end').map((f) => JSON.stringify(f.result).slice(0, 600))
  }
  if (sub === 'host') {
    const from = frames.length
    const rr = await prompt("Call the refract_probe tool exactly once with message 'hi'. Then reply with exactly the text you got back and nothing else. If you have no such tool, reply NOTOOL.")
    out.hostStatus = rr.status ?? rr
    out.hostCalls = hostCalls
    out.hostTools = frames.slice(from).filter((f) => f.type === 'tool_execution_start').map((f) => f.toolName)
    out.lastText = frames.slice(from).filter((f) => f.type === 'message_end' && f.message?.role === 'assistant').map((f) => f.message.content?.map?.((c) => c.text ?? '').join('') ?? '').pop()
  }
  out.uiReqs = uiReqs.filter((x) => !/setStatus|setWidget/.test(x))
} catch (e) { out.error = String(e) }
out.files = fs.readdirSync(work)
for (const f of ['mcp.txt']) if (fs.existsSync(path.join(work, f))) out[f] = fs.readFileSync(path.join(work, f), 'utf8')
for (const f of ['sub.txt', 'bash.txt']) if (fs.existsSync(path.join(work, f))) out[f] = fs.readFileSync(path.join(work, f), 'utf8')
fs.writeFileSync(path.join(ROOT, 'result-' + label + '.out'), JSON.stringify(out, null, 2))
console.log(JSON.stringify(out))
try { child.stdin.end() } catch {}
await sleep(2000)
try { child.kill() } catch {}
process.exit(0)

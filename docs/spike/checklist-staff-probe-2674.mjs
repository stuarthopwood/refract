// #2674 T1780 probe: can a host tool call from a `task` subagent (Staff) be told apart from the parent's (Manager)?
// Usage: node docs/spike/checklist-staff-probe-2674.mjs [label]   Costs a few cheap model turns.
// Scratch cwd, --session-dir and the raw frame log live under os.tmpdir(), never the repo.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const ROOT = path.join(os.tmpdir(), 'scratch', 'Probe2674')
const label = process.argv[2] ?? 'run'
const work = path.join(ROOT, 'work-' + label)
const sess = path.join(ROOT, 'sess-' + label)
fs.mkdirSync(work, { recursive: true })
fs.mkdirSync(sess, { recursive: true })
const logPath = path.join(ROOT, 'frames-' + label + '.jsonl')
fs.writeFileSync(logPath, '')

const args = ['--mode', 'rpc-ui', '--approval-mode=yolo', '--model', 'github-copilot/claude-haiku-5.5', '--session-dir', sess, '--tools', 'read,grep,task,wait,todo']
const child = spawn('omp', args, { cwd: work, stdio: 'pipe', windowsHide: true })
let buf = Buffer.alloc(0)
const chunks = new Map()
const frames = []
const waiters = []
const hostFrames = []
function handle(frame) {
  if (frame.type === 'rpc_chunk') {
    let c = chunks.get(frame.chunkId)
    if (!c) { c = { parts: new Array(frame.count), got: 0 }; chunks.set(frame.chunkId, c) }
    if (!c.parts[frame.index]) { c.parts[frame.index] = Buffer.from(frame.data, 'base64'); c.got++ }
    if (c.got !== frame.count) return
    frame = JSON.parse(Buffer.concat(c.parts).toString('utf8'))
  }
  frames.push(frame)
  fs.appendFileSync(logPath, JSON.stringify(frame).slice(0, 6000) + '\n')
  if (frame.type === 'extension_ui_request') write({ type: 'extension_ui_response', id: frame.id, cancelled: true })
  if (frame.type === 'host_tool_call') {
    hostFrames.push({ atFrame: frames.length, frame })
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
const out = { label }
try {
  await waitFor((f) => f.type === 'ready', 120000, 'ready')
  await request({ type: 'negotiate_protocol', protocolVersion: 2 })
  await request({
    type: 'set_host_tools',
    tools: [{ name: 'refract_checklist', label: 'Checklist', description: 'Echo the op back. Call with {op}.', parameters: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'], additionalProperties: false }, loadMode: 'essential' }]
  })
  const r1 = await prompt("Call the refract_checklist tool exactly once with op 'parent'. Then reply with exactly the text you got back.")
  out.parentStatus = r1.status ?? r1
  out.hostAfterParent = hostFrames.length
  const from2 = frames.length
  const r2 = await prompt(
    "Use the task tool exactly once to start one subagent with this assignment: 'List the exact names of every tool you have. Then call the refract_checklist tool exactly once with op staff and report what it returned. If you have no refract_checklist tool, say NOTOOL.' Then reply with the subagent's result verbatim."
  )
  out.staffStatus = r2.status ?? r2
  out.hostFrames = hostFrames.map((h) => ({ atFrame: h.atFrame, keys: Object.keys(h.frame), frame: h.frame }))
  out.taskStarts = frames.slice(from2).filter((f) => f.type === 'tool_execution_start').map((f) => ({ toolName: f.toolName, toolCallId: f.toolCallId }))
  out.taskResult = frames.slice(from2).filter((f) => f.type === 'tool_execution_end' && f.toolName === 'task').map((f) => JSON.stringify(f.result).slice(0, 2500))
  out.frameTypes = [...new Set(frames.map((f) => f.type))]
} catch (e) {
  out.error = String(e)
  out.hostFrames = hostFrames.map((h) => ({ atFrame: h.atFrame, frame: h.frame }))
}
fs.writeFileSync(path.join(ROOT, 'result-' + label + '.json'), JSON.stringify(out, null, 2))
console.log(JSON.stringify(out, null, 2))
try { child.stdin.end() } catch {}
await new Promise((r) => setTimeout(r, 3000))
try { child.kill() } catch {}
process.exit(0)

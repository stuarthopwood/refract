// #2672 T1720 probe: `omp --tools <csv>` in rpc-ui mode with one host tool and a `task` subagent.
// Usage: node docs/spike/director-tools-probe-2672.mjs <csv|none> <label> [sub]   (NOTOOLS=1 adds --no-tools)
// Scratch session-dir and cwd live under os.tmpdir(), never the repo; costs a few cheap model turns.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const ROOT = path.join(os.tmpdir(), 'scratch', 'director-tools-probe-2672')
const toolsArg = process.argv[2] // csv or 'none'
const label = process.argv[3]
const doSub = process.argv[4] === 'sub'
const work = path.join(ROOT, 'work-' + label)
fs.mkdirSync(work, { recursive: true })
const sess = path.join(ROOT, 'sess-' + label)
fs.mkdirSync(sess, { recursive: true })

const args = ['--mode', 'rpc-ui', '--approval-mode=yolo', '--model', 'github-copilot/claude-haiku-5.5', '--session-dir', sess]
if (toolsArg !== 'none') args.push('--tools', toolsArg)
if (process.env.NOTOOLS) args.push('--no-tools')
const child = spawn('omp', args, { cwd: work, stdio: 'pipe', windowsHide: true })
let buf = Buffer.alloc(0)
const chunks = new Map()
const frames = []
const waiters = []
let hostCalls = 0
function handle(frame) {
  if (frame.type === 'rpc_chunk') {
    let c = chunks.get(frame.chunkId)
    if (!c) { c = { parts: new Array(frame.count), got: 0 }; chunks.set(frame.chunkId, c) }
    if (!c.parts[frame.index]) { c.parts[frame.index] = Buffer.from(frame.data, 'base64'); c.got++ }
    if (c.got !== frame.count) return
    frame = JSON.parse(Buffer.concat(c.parts).toString('utf8'))
  }
  frames.push(frame)
  if (frame.type === 'extension_ui_request') write({ type: 'extension_ui_response', id: frame.id, cancelled: true })
  if (frame.type === 'host_tool_call') {
    hostCalls++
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
async function prompt(message, timeout = 150000) {
  const id = 'p-' + n++
  const p = waitFor((f) => f.type === 'prompt_result' && f.id === id, timeout, 'prompt_result')
  write({ id, type: 'prompt', message })
  return p
}
const out = { label, toolsArg }
try {
  await waitFor((f) => f.type === 'ready', 120000, 'ready')
  await request({ type: 'negotiate_protocol', protocolVersion: 2 })
  const hr = await request({
    type: 'set_host_tools',
    tools: [{ name: 'refract_probe', label: 'Probe', description: 'Echo a message back. Call with {message}.', parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'], additionalProperties: false }, loadMode: 'essential' }]
  })
  out.setHostTools = hr.data ?? hr
  const st = await request({ type: 'get_state' })
  out.dumpTools = (st.data?.dumpTools ?? []).map((t) => t.name).sort()
  const from = frames.length
  const r1 = await prompt("Call the refract_probe tool exactly once with message 'hi'. Then reply with exactly the text you got back and nothing else. If you have no such tool, reply NOTOOL.")
  out.hostCallsAfterPrompt1 = hostCalls
  out.prompt1 = r1.status ?? r1
  out.p1tools = frames.slice(from).filter((f) => f.type === 'tool_execution_start').map((f) => f.toolName)
  if (doSub) {
    const from2 = frames.length
    const r2 = await prompt(
      "Use the task tool exactly once to start one subagent with this assignment: 'Use your bash tool to run exactly this command: node -e \"require(\\'fs\\').writeFileSync(\\'bash.txt\\',\\'BASHOK\\')\" . Then reply with the exact names of every tool you have and the bash tool result.' Then reply with the subagent's result verbatim.",
      240000
    )
    out.prompt2 = r2.status ?? r2
    out.p2tools = frames.slice(from2).filter((f) => f.type === 'tool_execution_start').map((f) => f.toolName)
    out.subTaskResult = frames.slice(from2).filter((f) => f.type === 'tool_execution_end' && f.toolName === 'task').map((f) => JSON.stringify(f.result).slice(0, 2500))
  }
} catch (e) {
  out.error = String(e)
}
out.files = fs.readdirSync(work)
for (const f of ['sub.txt', 'bash.txt']) if (fs.existsSync(path.join(work, f))) out[f] = fs.readFileSync(path.join(work, f), 'utf8')
out.hostCalls = hostCalls
fs.writeFileSync(path.join(ROOT, 'result-' + label + '.json'), JSON.stringify(out, null, 2))
console.log(JSON.stringify(out, null, 2))
try { child.stdin.end() } catch {}
await new Promise((r) => setTimeout(r, 3000))
try { child.kill() } catch {}
process.exit(0)

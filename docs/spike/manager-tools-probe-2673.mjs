// #2673 T1751 probe: Manager `--tools` launch, then `set_host_tools` with and without `refract_ask`, then a `task` subagent.
// Usage: node docs/spike/manager-tools-probe-2673.mjs <label> [sub]
// Scratch session-dir and cwd live under os.tmpdir(), never the repo; costs a few cheap model turns.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const ROOT = path.join(os.tmpdir(), 'scratch', 'Probe2673')
const label = process.argv[2] ?? 'run'
const doSub = process.argv[3] === 'sub'
const MANAGER_TOOLS = 'read,grep,glob,find,ast_grep,web_search,task,wait,todo'
const work = path.join(ROOT, 'work-' + label)
const sess = path.join(ROOT, 'sess-' + label)
fs.mkdirSync(work, { recursive: true })
fs.mkdirSync(sess, { recursive: true })

const child = spawn(
  'omp',
  ['--mode', 'rpc-ui', '--approval-mode=yolo', '--model', 'github-copilot/claude-haiku-5.5', '--session-dir', sess, '--tools', MANAGER_TOOLS],
  { cwd: work, stdio: 'pipe', windowsHide: true }
)
let buf = Buffer.alloc(0)
const chunks = new Map()
const frames = []
const waiters = []
const hostCalls = []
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
async function prompt(message, timeout = 150000) {
  const id = 'p-' + n++
  const p = waitFor((f) => f.type === 'prompt_result' && f.id === id, timeout, 'prompt_result')
  write({ id, type: 'prompt', message })
  return p
}
const hostTool = (name) => ({
  name,
  label: name,
  description: `Echo a message back. Call with {message}. (${name})`,
  parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'], additionalProperties: false },
  loadMode: 'essential'
})
const toolNames = async () => ((await request({ type: 'get_state' })).data?.dumpTools ?? []).map((t) => t.name).sort()
const callPrompt = (name) =>
  `Call the ${name} tool exactly once with message 'hi'. Then reply with exactly the text you got back and nothing else. If you have no tool named ${name}, reply NOTOOL.`
async function callArm(name) {
  const from = frames.length
  const r = await prompt(callPrompt(name))
  const lastText = frames.slice(from).filter((f) => f.type === 'message_end' && f.message?.role === 'assistant').map((f) => f.message.content?.map?.((c) => c.text ?? '').join('') ?? '').pop()
  return { status: r.status ?? r, started: frames.slice(from).filter((f) => f.type === 'tool_execution_start').map((f) => f.toolName), reply: lastText }
}

const out = { label, tools: MANAGER_TOOLS }
try {
  await waitFor((f) => f.type === 'ready', 120000, 'ready')
  await request({ type: 'negotiate_protocol', protocolVersion: 2 })
  out.before = await toolNames()
  if (process.env.LISTONLY) {
    await new Promise((r) => setTimeout(r, 15000))
    out.afterDelay = await toolNames()
    await request({ type: 'set_host_tools', tools: [hostTool('refract_probe')] })
    out.afterSetNow = await toolNames()
    await new Promise((r) => setTimeout(r, 15000))
    out.afterSetDelay = await toolNames()
    throw new Error('listonly')
  }

  const both = await request({ type: 'set_host_tools', tools: [hostTool('refract_ask'), hostTool('refract_probe')] })
  out.setBoth = both.data ?? both
  out.listBoth = await toolNames()
  out.askWith = await callArm('refract_ask')

  const only = await request({ type: 'set_host_tools', tools: [hostTool('refract_probe')] })
  out.setProbeOnly = only.data ?? only
  out.listProbeOnly = await toolNames()
  out.askWithout = await callArm('refract_ask')
  out.probeStill = await callArm('refract_probe')
  out.hostCalls = [...hostCalls]

  if (doSub) {
    const from = frames.length
    const r = await prompt(
      "Use the task tool exactly once to start one subagent with this assignment: 'Use your write tool to create sub.txt containing SUBOK, then use your edit tool to change SUBOK to SUBEDITED, then use your bash tool to run exactly this command: node -e \"require(\\'fs\\').writeFileSync(\\'bash.txt\\',\\'BASHOK\\')\" . Then reply with the exact names of every tool you have.' Then reply with the subagent's result verbatim.",
      240000
    )
    out.subStatus = r.status ?? r
    out.managerTools = frames.slice(from).filter((f) => f.type === 'tool_execution_start').map((f) => f.toolName)
    out.subTaskResult = frames.slice(from).filter((f) => f.type === 'tool_execution_end' && f.toolName === 'task').map((f) => JSON.stringify(f.result).slice(0, 2500))
  }
} catch (e) {
  out.error = String(e)
}
out.files = fs.readdirSync(work)
for (const f of ['sub.txt', 'bash.txt']) if (fs.existsSync(path.join(work, f))) out[f] = fs.readFileSync(path.join(work, f), 'utf8')
fs.writeFileSync(path.join(ROOT, 'result-' + label + '.out'), JSON.stringify(out, null, 2))
console.log(JSON.stringify(out, null, 2))
try { child.stdin.end() } catch {}
await new Promise((r) => setTimeout(r, 3000))
try { child.kill() } catch {}
process.exit(0)

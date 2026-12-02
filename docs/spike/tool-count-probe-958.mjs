// #958 probe: capture one real `tool_execution_start`/`tool_execution_end` pair per read-only or
// write tool (`grep`, `find`, `read`, `write`, plus a `glob`-style search) to learn which result
// shape a derived count can be read from. Scratch session-dir + scratch cwd (never real Sessions),
// default OMP profile, --approval-mode=yolo. Pattern copied from bash-error-probe-570.mjs.
// Usage: node docs/spike/tool-count-probe-958.mjs <out.json>
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const OMP = process.env.PINION_OMP || 'omp'
const OUT = process.argv[2]
const ROOT = path.join(os.tmpdir(), 'pinion-958-count-probe', new Date().toISOString().replace(/[:.]/g, '-'))
const repo = path.join(ROOT, 'repo')
fs.mkdirSync(path.join(repo, 'src', 'deep'), { recursive: true })
fs.mkdirSync(path.join(ROOT, 'session-dir'), { recursive: true })
const lines = (n, tag) => Array.from({ length: n }, (_, i) => `line ${i + 1} ${tag}`).join('\n') + '\n'
fs.writeFileSync(path.join(repo, 'src', 'a.ts'), lines(40, 'NEEDLE'))
fs.writeFileSync(path.join(repo, 'src', 'b.ts'), lines(5, 'hay') + 'one NEEDLE here\n')
fs.writeFileSync(path.join(repo, 'src', 'deep', 'c.ts'), 'NEEDLE a\nNEEDLE b\n')
fs.writeFileSync(path.join(repo, 'src', 'deep', 'd.md'), '# doc\n')
fs.writeFileSync(path.join(repo, 'notes.txt'), lines(120, 'note'))

class OmpProc {
  constructor() {
    this.frames = []
    this.waiters = []
    this.buf = Buffer.alloc(0)
    this.chunks = new Map()
    this.n = 0
    const args = ['--mode', 'rpc-ui', '--approval-mode=yolo', '--session-dir', path.join(ROOT, 'session-dir')]
    this.child = spawn(OMP, args, { cwd: repo, env: process.env, stdio: 'pipe', windowsHide: true })
    this.exitPromise = new Promise((resolve) => this.child.on('exit', (code) => resolve(code)))
    this.child.stdout.on('data', (d) => this.#onData(d))
    this.child.stderr.on('data', (d) => process.stderr.write(d))
  }
  #onData(d) {
    this.buf = Buffer.concat([this.buf, d])
    let i
    while ((i = this.buf.indexOf(0x0a)) >= 0) {
      const line = this.buf.subarray(0, i).toString('utf8').trim()
      this.buf = this.buf.subarray(i + 1)
      if (!line) continue
      try {
        this.#handle(JSON.parse(line))
      } catch {}
    }
  }
  #handle(frame) {
    if (frame.type === 'rpc_chunk') {
      let c = this.chunks.get(frame.chunkId)
      if (!c) {
        c = { parts: new Array(frame.count), got: 0 }
        this.chunks.set(frame.chunkId, c)
      }
      c.parts[frame.index] = c.parts[frame.index] ?? Buffer.from(frame.data, 'base64')
      c.got++
      if (c.got !== frame.count) return
      frame = JSON.parse(Buffer.concat(c.parts).toString('utf8'))
    }
    const idx = this.frames.length
    this.frames.push(frame)
    if (frame.type === 'extension_ui_request') this.write({ type: 'extension_ui_response', id: frame.id, cancelled: true })
    for (const w of [...this.waiters]) {
      if (idx >= w.from && w.pred(frame)) {
        this.waiters.splice(this.waiters.indexOf(w), 1)
        w.resolve(frame)
      }
    }
  }
  write(obj) {
    this.child.stdin.write(JSON.stringify(obj) + '\n')
  }
  waitFor(pred, { timeout = 60000, what } = {}) {
    const from = this.frames.length
    return new Promise((resolve, reject) => {
      const w = { pred, from, resolve }
      const t = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1)
        reject(new Error(`timeout waiting for ${what ?? '<frame>'}`))
      }, timeout)
      w.resolve = (f) => {
        clearTimeout(t)
        resolve(f)
      }
      this.waiters.push(w)
    })
  }
  async ready() {
    await this.waitFor((f) => f.type === 'ready', { timeout: 120000, what: 'ready' })
    await this.request({ type: 'negotiate_protocol', protocolVersion: 2 })
  }
  request(cmd) {
    const id = `p-${this.n++}`
    this.write({ ...cmd, id })
    return this.waitFor((f) => f.type === 'response' && f.id === id, { what: cmd.type })
  }
  async promptOnce(message) {
    const id = `p-${this.n++}`
    const result = this.waitFor((f) => f.type === 'prompt_result' && f.id === id, { timeout: 180000, what: 'prompt_result' })
    this.write({ id, type: 'prompt', message })
    return result
  }
}

const SCENARIOS = [
  ['grep-many', "Use the grep tool exactly once to search the pattern NEEDLE in the src directory. Then reply with exactly 'done' and nothing else."],
  ['grep-none', "Use the grep tool exactly once to search the pattern ZZZ_NO_SUCH_TEXT in the src directory. Then reply with exactly 'done' and nothing else."],
  ['find', "Use the find tool exactly once to list every .ts file under src. Then reply with exactly 'done' and nothing else."],
  ['glob', "Use the glob tool exactly once with the pattern src/**/*.ts. If you have no glob tool, make no tool call. Then reply with exactly 'done' and nothing else."],
  ['read-whole', "Use the read tool exactly once to read notes.txt in full. Then reply with exactly 'done' and nothing else."],
  ['read-range', "Use the read tool exactly once to read only lines 10 to 19 of notes.txt. Then reply with exactly 'done' and nothing else."],
  ['write-new', "Use the write tool exactly once to create out/new.txt with exactly three lines: a, b, c. Then reply with exactly 'done' and nothing else."],
  ['write-overwrite', "Use the write tool exactly once to overwrite out/new.txt with exactly two lines: x, y. Then reply with exactly 'done' and nothing else."]
]

;(async () => {
  const proc = new OmpProc()
  await proc.ready()
  const captured = []
  for (const [name, prompt] of SCENARIOS) {
    const from = proc.frames.length
    const r = await proc.promptOnce(prompt).catch((e) => ({ error: String(e) }))
    const tool = proc.frames.slice(from).filter((f) => f.type === 'tool_execution_start' || f.type === 'tool_execution_end')
    captured.push({ name, prompt, status: r.status ?? r.error, frames: tool })
    console.log(name, tool.length, 'tool frames')
  }
  fs.writeFileSync(OUT || path.join(ROOT, 'frames.json'), JSON.stringify(captured, null, 2))
  proc.child.stdin.end()
  await Promise.race([proc.exitPromise, new Promise((res) => setTimeout(res, 10000))])
  try {
    proc.child.kill()
  } catch {}
  console.log('scratch root (safe to delete):', ROOT)
})().catch((e) => {
  console.error('PROBE ERROR', e)
  process.exitCode = 1
})

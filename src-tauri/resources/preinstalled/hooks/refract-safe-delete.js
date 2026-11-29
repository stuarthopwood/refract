/*
 * Blocks a bash delete (rm, rmdir, del, Remove-Item, rimraf) that does not name an exact path:
 * an empty target, ".", "..", "~", a glob such as "*", a bare drive such as "C:", or a path built
 * from a variable or command substitution. The agent gets a reason and must retry with the file or
 * folder spelled out, so one wrong glob cannot wipe a worktree or a drive. Every other command runs
 * unchanged. This hook only reads the command text; it writes nothing and runs nothing.
 */

const DELETERS = new Set(['rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri', 'rimraf'])
const POWERSHELL_DELETERS = new Set(['remove-item', 'ri'])
const CMD_DELETERS = new Set(['rmdir', 'rd', 'del', 'erase'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'pwsh', 'powershell', 'cmd'])
const SHELL_COMMAND_FLAGS = new Set(['-c', '-lc', '/c', '-command'])
const RUNNERS = new Set(['npx', 'bunx', 'pnpx'])
const PACKAGE_MANAGERS = new Set(['pnpm', 'yarn', 'npm', 'bun'])
const PACKAGE_RUN_VERBS = new Set(['exec', 'dlx', 'x'])
const PREFIXES = new Set(['sudo', 'doas', 'command', 'exec', 'time', 'nohup', 'env', 'then', 'do', 'else', 'elif', '!', '{'])
const PATH_FLAGS = new Set(['-path', '-literalpath'])
const VALUE_FLAGS = new Set(['-include', '-exclude', '-filter', '-stream', '-erroraction', '-errorvariable', '-credential', '-outvariable'])
const DOT_SEGMENTS = /^(?:(?:\.{1,2}|~)[\\/]+)*(?:\.{1,2}|~)$/
const BARE_DRIVE = /^[A-Za-z]:[\\/]*$/
const MAX_SHELL_DEPTH = 3

function tokenize(command) {
  const statements = []
  const open = []
  let tokens = []
  let token = null
  let quote = ''

  const current = () => (token ??= { text: '', dynamic: false, wild: false })
  const add = (char, quoted) => {
    const t = current()
    t.text += char
    if (char === '*' || char === '?' || (char === '[' && !quoted)) t.wild = true
  }
  const endToken = () => {
    if (token) tokens.push(token)
    token = null
  }
  const endStatement = () => {
    endToken()
    if (tokens.length > 0) statements.push(tokens)
    tokens = []
  }
  const substitute = (closer) => {
    current().dynamic = true
    add('$', false)
    endStatement()
    open.push({ quote, closer })
    quote = ''
  }
  const close = (closer) => {
    endStatement()
    if (open.length > 0 && open[open.length - 1].closer === closer) quote = open.pop().quote
  }

  for (let i = 0; i < command.length; i++) {
    const c = command[i]
    const next = command[i + 1]
    if (quote === "'") {
      if (c === "'") quote = ''
      else add(c, true)
    } else if (quote === '"') {
      if (c === '"') quote = ''
      else if (c === '\\' && next === '"') {
        add('"', true)
        i++
      } else if (c === '$' && next === '(') {
        substitute(')')
        i++
      } else if (c === '`') substitute('`')
      else {
        if (c === '$') current().dynamic = true
        add(c, true)
      }
    } else if (c === "'" || c === '"') {
      current()
      quote = c
    } else if (c === '$' && next === '(') {
      substitute(')')
      i++
    } else if (c === '`') {
      if (open.length > 0 && open[open.length - 1].closer === '`') close('`')
      else substitute('`')
    } else if (c === ')') close(')')
    else if (c === ';' || c === '\n' || c === '|' || c === '&' || c === '(') endStatement()
    else if (c === ' ' || c === '\t' || c === '\r') endToken()
    else if (c === '\\' && (next === '\n' || next === '\r')) i++
    else {
      if (c === '$') current().dynamic = true
      add(c, false)
    }
  }
  endStatement()
  return statements
}

function baseName(text) {
  return text.replace(/^.*[\\/]/, '').toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '')
}

function skipFlags(tokens, from) {
  let i = from
  while (i < tokens.length && tokens[i].text.startsWith('-')) i++
  return i
}

function commandIndex(tokens) {
  let i = 0
  while (i < tokens.length) {
    const name = baseName(tokens[i].text)
    const verb = i + 1 < tokens.length ? baseName(tokens[i + 1].text) : ''
    if (/^[A-Za-z_]\w*=/.test(tokens[i].text)) i++
    else if (PREFIXES.has(name) || RUNNERS.has(name)) i = skipFlags(tokens, i + 1)
    else if (PACKAGE_MANAGERS.has(name) && PACKAGE_RUN_VERBS.has(verb)) i = skipFlags(tokens, i + 2)
    else break
  }
  return i
}

function isFlag(text, cmd, ended) {
  if (ended) return false
  if (text.length > 1 && text.startsWith('-')) return true
  return CMD_DELETERS.has(cmd) && /^\/[A-Za-z](?::.*)?$/.test(text)
}

function collectTargets(args, cmd) {
  const targets = []
  const powershell = POWERSHELL_DELETERS.has(cmd)
  let ended = false
  for (let i = 0; i < args.length; i++) {
    const text = args[i].text
    const lower = text.toLowerCase()
    const pathValue = powershell && !ended ? /^-(?:literalpath|path):(.*)$/.exec(lower) : null
    if (!ended && text === '--') ended = true
    else if (pathValue) targets.push({ ...args[i], text: text.slice(text.indexOf(':') + 1) })
    else if (powershell && !ended && PATH_FLAGS.has(lower)) {
      if (i + 1 < args.length) targets.push(args[i + 1])
      i++
    } else if (powershell && !ended && VALUE_FLAGS.has(lower)) i++
    else if (!isFlag(text, cmd, ended)) targets.push(args[i])
  }
  return targets
}

function isUnsafeTarget(target) {
  if (target.dynamic || target.wild) return true
  const trimmed = target.text.replace(/[\\/]+$/, '')
  return BARE_DRIVE.test(target.text) || trimmed === '' || DOT_SEGMENTS.test(trimmed)
}

function describeTarget(target) {
  if (target.dynamic) return `"${target.text}" (built from a variable or substitution)`
  if (target.text === '') return 'an empty path'
  return `"${target.text}"`
}

function blockReason(cmd, target) {
  const what = target ? `target ${describeTarget(target)}` : 'no target'
  return `refract-safe-delete blocked \`${cmd}\` with ${what}. Name the exact file or folder to delete, for example \`${cmd === 'rm' ? 'rm -rf build' : `${cmd} build`}\`.`
}

function checkStatement(tokens, depth) {
  const at = commandIndex(tokens)
  if (at >= tokens.length) return null
  const cmd = baseName(tokens[at].text)
  if (DELETERS.has(cmd)) {
    const targets = collectTargets(tokens.slice(at + 1), cmd)
    if (targets.length === 0) return blockReason(cmd, null)
    const unsafe = targets.find(isUnsafeTarget)
    return unsafe ? blockReason(cmd, unsafe) : null
  }
  if (SHELLS.has(cmd) && depth < MAX_SHELL_DEPTH) {
    for (let i = at + 1; i + 1 < tokens.length; i++) {
      if (SHELL_COMMAND_FLAGS.has(tokens[i].text.toLowerCase())) return findUnsafeDelete(tokens[i + 1].text, depth + 1)
    }
  }
  return null
}

function findUnsafeDelete(command, depth) {
  for (const tokens of tokenize(command)) {
    const reason = checkStatement(tokens, depth)
    if (reason) return reason
  }
  return null
}

export default function refractSafeDelete(pi) {
  pi.on('tool_call', (event) => {
    try {
      if (!event || event.toolName !== 'bash') return
      const command = event.input && event.input.command
      if (typeof command !== 'string') return
      const reason = findUnsafeDelete(command, 0)
      if (reason) return { block: true, reason }
    } catch {
      return
    }
  })
}

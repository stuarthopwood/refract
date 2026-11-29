/*
 * Blocks a bash delete (rm, rmdir, del, Remove-Item, rimraf) that does not name an exact path, such as ".", "..", "~", "*", a drive root or a variable, so one wrong glob cannot wipe a worktree or a drive. The agent gets a reason and retries with the path spelled out; every other command runs unchanged. Scope: literal delete commands and find -delete; this guards against accidents and is not a sandbox.
 */

const DELETERS = new Set(['rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri', 'rimraf'])
const POWERSHELL_DELETERS = new Set(['remove-item', 'ri'])
const CMD_DELETERS = new Set(['rmdir', 'rd', 'del', 'erase'])
const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'dash'])
const SHELLS = new Set([...POSIX_SHELLS, 'pwsh', 'powershell', 'cmd'])
const PACKAGE_MANAGERS = new Set(['pnpm', 'yarn', 'npm', 'bun'])
const PACKAGE_RUN_VERBS = new Set(['exec', 'dlx', 'x'])
const NO_VALUES = new Set()
const wrapper = (values = [], operands = 0) => ({ values: new Set(values), operands })
// Commands that run the next command; `values` are their flags that take a separate value, so the value is not read as the command.
const WRAPPERS = new Map([
  ['sudo', wrapper(['-u', '-g', '-C', '-h', '-p', '-r', '-t', '-U', '-D', '-R', '-T', '--user', '--group', '--chdir'])],
  ['doas', wrapper(['-u', '-C'])],
  ['env', wrapper(['-u', '-C', '-S', '--unset', '--chdir'])],
  ['timeout', wrapper(['-s', '-k', '--signal', '--kill-after'], 1)],
  ['nice', wrapper(['-n', '--adjustment'])],
  ['xargs', wrapper(['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a'])],
  ...['command', 'exec', 'time', 'nohup', 'npx', 'bunx', 'pnpx', 'if', 'while', 'until', 'then', 'do', 'else', 'elif', '!', '{'].map((name) => [name, wrapper()]),
])
const PATH_FLAGS = new Set(['-path', '-literalpath'])
const VALUE_FLAGS = new Set(['-include', '-exclude', '-filter', '-stream', '-erroraction', '-errorvariable', '-credential', '-outvariable'])
const FIND_FILTERS = new Set(['-name', '-iname', '-path', '-ipath', '-regex', '-iregex'])
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir'])
const DRIVE_PREFIX = /^[A-Za-z]:/
const HOME_LIKE = /^~[+-]?$/
const DOT_SEGMENT = /^\.{1,2}$/
const EXAMPLE = 'rm -r <path-to-folder>'
const MAX_SHELL_DEPTH = 3
// A backslash only escapes these; before anything else it is a Windows path separator and stays literal.
const ESCAPABLE = '"\'\\$`;&|()<>#'
const DQ_ESCAPABLE = '"\\$`'

const endsWord = (c) => c === undefined || ' \t\r\n;&|)'.includes(c)

// `windowsQuotes` reads a backslash-quote that ends a word as a path's trailing backslash plus the closing
// quote ("C:\"), which bash would call an escape. The caller checks both readings.
function tokenize(command, windowsQuotes) {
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
      else if (c === '\\' && (next === '\n' || next === '\r')) i++
      else if (c === '\\' && next === '"' && windowsQuotes && endsWord(command[i + 2])) add(c, true)
      else if (c === '\\' && next !== undefined && DQ_ESCAPABLE.includes(next)) {
        add(next, true)
        i++
      } else if (c === '$' && next === '(') {
        substitute(')')
        i++
      } else if (c === '`') substitute('`')
      else {
        if (c === '$') current().dynamic = true
        add(c, true)
      }
    } else if (c === '\\' && (next === '\n' || next === '\r')) i++
    else if (c === '\\' && next !== undefined && ESCAPABLE.includes(next)) {
      add(next, true)
      i++
    } else if (c === '#' && token === null) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++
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

function skipFlags(tokens, from, values) {
  let i = from
  while (i < tokens.length && tokens[i].text.startsWith('-')) i += values.has(tokens[i].text) ? 2 : 1
  return i
}

function commandIndex(tokens) {
  let i = 0
  let xargs = false
  while (i < tokens.length) {
    const text = tokens[i].text
    const name = baseName(text)
    const wraps = WRAPPERS.get(name)
    if (/^[A-Za-z_]\w*=/.test(text)) i++
    else if (wraps) {
      const flagsEnd = skipFlags(tokens, i + 1, wraps.values)
      // `command -v rm` only looks the name up; it never runs it.
      if (name === 'command' && tokens.slice(i + 1, flagsEnd).some((t) => /^-[a-z]*v/i.test(t.text))) return { at: tokens.length, xargs }
      xargs = xargs || name === 'xargs'
      i = flagsEnd + wraps.operands
    } else if (PACKAGE_MANAGERS.has(name) && i + 1 < tokens.length && PACKAGE_RUN_VERBS.has(baseName(tokens[i + 1].text))) i = skipFlags(tokens, i + 2, NO_VALUES)
    else break
  }
  return { at: i, xargs }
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
  // A comma list is several paths; each part keeps only the flags its own text justifies.
  const part = (t, text) => ({ text, dynamic: t.dynamic && text.includes('$'), wild: t.wild && /[*?[]/.test(text) })
  return powershell ? targets.flatMap((t) => (t.text.includes(',') ? t.text.split(',').map((text) => part(t, text)) : [t])) : targets
}

// Manual trim: a regex over a long run of slashes can backtrack.
function pointsAtFolderOrRoot(text) {
  const path = DRIVE_PREFIX.test(text) ? text.slice(2) : text
  let end = path.length
  while (end > 0 && (path[end - 1] === '/' || path[end - 1] === '\\')) end--
  if (end === 0) return true
  const last = path.slice(Math.max(path.lastIndexOf('/', end - 1), path.lastIndexOf('\\', end - 1)) + 1, end)
  return DOT_SEGMENT.test(last) || HOME_LIKE.test(path.slice(0, end))
}

function unsafeKind(target) {
  if (target.dynamic) return 'dynamic'
  if (target.wild) return 'glob'
  if (target.text === '') return 'empty'
  return pointsAtFolderOrRoot(target.text) ? 'unsafe' : null
}

function blockReason(cmd, kind, target) {
  const head = `Not run: \`${cmd}\``
  const next = `for example \`${EXAMPLE}\``
  const named = target ? `target "${target.text}"` : ''
  switch (kind) {
    case 'none':
      return `${head} has no target. Name the exact file or folder to delete, ${next}.`
    case 'empty':
      return `${head} target is an empty path. Name the exact file or folder to delete, ${next}.`
    case 'glob':
      return `${head} ${named} is a glob that can match more than intended. List each path explicitly, ${next}.`
    case 'dynamic':
      return `${head} ${named} (built from a variable or substitution). Resolve the value first (for example, echo it), then delete that literal path, ${next}.`
    case 'xargs':
      return `${head} under xargs: targets come from input. Resolve the paths first, then delete each literal path, ${next}.`
    case 'depth':
      return `${head} nests shell commands too deeply to check. Run the delete directly with the exact path, ${next}.`
    case 'find':
      return `${head} starts at ${target ? `"${target.text}"` : 'the working folder'} and deletes without a -name, -iname, -path or -regex filter. Start at the exact folder to clean, for example \`find <path-to-folder> -delete\`.`
    default:
      return `${head} ${named} points at the working folder, a parent, your home folder, or a drive root. Name the exact file or folder to delete, ${next}.`
  }
}

function checkDeleter(cmd, args, xargs) {
  const targets = collectTargets(args, cmd)
  if (xargs && (targets.length === 0 || targets.some((t) => t.text.includes('{}')))) return blockReason(cmd, 'xargs')
  if (targets.length === 0) return blockReason(cmd, 'none')
  for (const target of targets) {
    const kind = unsafeKind(target)
    if (kind) return blockReason(cmd, kind, target)
  }
  return null
}

function checkFind(args) {
  let i = 0
  while (i < args.length && ['-H', '-L', '-P'].includes(args[i].text)) i++
  const starts = []
  while (i < args.length && !/^[-!(]/.test(args[i].text)) starts.push(args[i++])
  const rest = args.slice(i)
  const deletes = rest.some((a, k) => a.text === '-delete' || (FIND_EXEC.has(a.text) && k + 1 < rest.length && DELETERS.has(baseName(rest[k + 1].text))))
  if (!deletes || rest.some((a) => FIND_FILTERS.has(a.text.toLowerCase()))) return null
  if (starts.length === 0) return blockReason('find', 'find')
  const unsafe = starts.find((s) => unsafeKind(s))
  return unsafe ? blockReason('find', 'find', unsafe) : null
}

function commandFlagAt(cmd, args) {
  const isCommandFlag = POSIX_SHELLS.has(cmd)
    ? (t) => /^-[a-z]*c[a-z]*$/i.test(t)
    : cmd === 'cmd'
      ? (t) => t === '/c' || t === '/k'
      : (t) => t === '-c' || t === '-command'
  return args.findIndex((a) => isCommandFlag(a.text.toLowerCase()))
}

function checkNested(cmd, text, depth) {
  return depth >= MAX_SHELL_DEPTH ? blockReason(cmd, 'depth') : findUnsafeDelete(text, depth + 1)
}

function checkShell(cmd, args, depth) {
  const at = commandFlagAt(cmd, args)
  if (at < 0 || at + 1 >= args.length) return null
  // bash takes one -c string; cmd and pwsh take the rest of the line, so an unquoted `cmd /c rd /s /q x` still parses.
  const text = POSIX_SHELLS.has(cmd) ? args[at + 1].text : args.slice(at + 1).map((a) => a.text).join(' ')
  return checkNested(cmd, text, depth)
}

function checkStatement(tokens, depth) {
  const { at, xargs } = commandIndex(tokens)
  if (at >= tokens.length) return null
  const cmd = baseName(tokens[at].text)
  const args = tokens.slice(at + 1)
  if (DELETERS.has(cmd)) return checkDeleter(cmd, args, xargs)
  if (cmd === 'find') return checkFind(args)
  if (cmd === 'eval' && args.length > 0) return checkNested(cmd, args.map((a) => a.text).join(' '), depth)
  if (SHELLS.has(cmd)) return checkShell(cmd, args, depth)
  return null
}

function findUnsafeDelete(command, depth) {
  const readings = command.includes('\\"') ? [false, true] : [false]
  for (const windowsQuotes of readings) {
    for (const tokens of tokenize(command, windowsQuotes)) {
      const reason = checkStatement(tokens, depth)
      if (reason) return reason
    }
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

/*
 * Blocks a bash delete (rm, rmdir, del, Remove-Item, rimraf) that does not name an exact path, such as ".", "..", "~", "*", a drive root or a variable, so one wrong glob cannot wipe a worktree or a drive. The agent gets a reason and retries with the path spelled out; every other command runs unchanged. Scope: literal delete commands and find -delete; it blocks a delete it cannot parse, and guards against accidents; it is not a sandbox.
 */

const DELETERS = new Set(['rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri', 'rimraf'])
const POWERSHELL_DELETERS = new Set(['remove-item', 'ri'])
const CMD_DELETERS = new Set(['rmdir', 'rd', 'del', 'erase'])
const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'dash'])
const SHELLS = new Set([...POSIX_SHELLS, 'pwsh', 'powershell', 'cmd'])
const PACKAGE_MANAGERS = new Set(['pnpm', 'yarn', 'npm', 'bun'])
const PACKAGE_RUN_VERBS = new Set(['exec', 'dlx', 'x'])
const PACKAGE_DIR_FLAGS = new Set(['-C', '--dir', '--prefix', '--cwd'])
const NO_VALUES = new Set()
const wrapper = (values = [], operands = 0) => ({ values: new Set(values), operands })
// Commands that run the next command; `values` are their flags that take a separate value, so the value is not read as the command.
const WRAPPERS = new Map([
  ['sudo', wrapper(['-u', '-g', '-C', '-h', '-p', '-r', '-t', '-U', '-D', '-R', '-T', '--user', '--group', '--chdir'])],
  ['doas', wrapper(['-u', '-C'])],
  ['env', wrapper(['-u', '-C', '-S', '--unset', '--chdir', '--split-string'])],
  ['timeout', wrapper(['-s', '-k', '--signal', '--kill-after'], 1)],
  ['nice', wrapper(['-n', '--adjustment'])],
  ['xargs', wrapper(['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a', '--max-procs', '--max-args', '--max-lines', '--max-chars', '--delimiter', '--eof', '--arg-file'])],
  ...['command', 'exec', 'time', 'nohup', 'npx', 'bunx', 'pnpx', 'if', 'while', 'until', 'then', 'do', 'else', 'elif', '!', '{'].map((name) => [name, wrapper()]),
])
const PATH_FLAGS = new Set(['-path', '-literalpath'])
const VALUE_FLAGS = new Set(['-include', '-exclude', '-filter', '-stream', '-erroraction', '-errorvariable', '-credential', '-outvariable'])
const FIND_FILTERS = new Set(['-name', '-iname', '-path', '-ipath', '-regex', '-iregex'])
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir'])
const FIND_NEGATIONS = new Set(['!', '-not'])
const DRIVE_PREFIX = /^[A-Za-z]:/
// `\\?\C:\` and `\\.\C:\` name the same drive; bash may have eaten one leading backslash.
const NT_PREFIX = /^[\\/]{1,2}[?.][\\/](?=[A-Za-z]:)/
const HOME_LIKE = /^~[\w.+-]*$/
const DOT_SEGMENT = /^\.{1,2}$/
const HEREDOC = /<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|(\\?)([^\s;&|<>()'"\\]+))/y
const CLUSTER = /^-[A-Za-z]{2,}$/
const DELETER_WORD = /(?<![\w.-])(?:rm|rmdir|rd|del|erase|remove-item|ri|rimraf)(?![\w-])|-delete/i
const EXAMPLE = 'rm -r <path-to-folder>'
const UNPARSEABLE = 'Not run: the command could not be parsed safely; split it into simpler commands.'
const MAX_SHELL_DEPTH = 3
// In bash a backslash only escapes these; before anything else it is a Windows path separator and stays literal.
const ESCAPABLE = '"\'\\$`;&|()<>#'
const DQ_ESCAPABLE = '"\\$`'

const endsWord = (c) => c === undefined || ' \t\r\n;&|)<>0123456789'.includes(c)

// Index of the `closer` that ends a `$(` or backtick span whose body starts at `from`, or -1 when it never closes.
function spanEnd(text, from, closer, escape) {
  let depth = 1
  for (let i = from; i < text.length; i++) {
    const c = text[i]
    if (c === escape) i++
    else if (closer === '`') {
      if (c === '`') return i
    } else if (c === "'") {
      i = text.indexOf("'", i + 1)
      if (i < 0) return -1
    } else if (c === '"') {
      i = quotedEnd(text, i + 1, escape)
      if (i < 0) return -1
    } else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return -1
}

function quotedEnd(text, from, escape) {
  for (let i = from; i < text.length; i++) {
    if (text[i] === escape) i++
    else if (text[i] === '"') return i
    else if (text[i] === '$' && text[i + 1] === '(') {
      i = spanEnd(text, i + 2, ')', escape)
      if (i < 0) return -1
    }
  }
  return -1
}

// `dialect` is posix, cmd or pwsh: cmd has no `#` comment, no single quote and no backslash escape; pwsh escapes with a backtick.
// `windowsQuotes` reads a backslash-quote that ends a word as a path's trailing backslash plus the closing
// quote ("C:\"), which bash would call an escape. The caller checks both readings.
// Returns the statements, the text of every `$(...)` or backtick span (scanned as commands of their own), and
// whether a quote, span or heredoc was left open.
function tokenize(command, dialect, windowsQuotes) {
  const posix = dialect === 'posix'
  const escape = posix ? '\\' : dialect === 'pwsh' ? '`' : ''
  const statements = []
  const subs = []
  const pending = []
  let tokens = []
  let token = null
  let quote = ''
  let unterminated = false

  const current = () => (token ??= { text: '', dynamic: false, wild: false, redir: false, brace: false })
  const add = (char, quoted) => {
    const t = current()
    const ntPrefix = char === '?' && /^[\\/]{1,2}$/.test(t.text)
    t.text += char
    if (char === '*' || (char === '?' && !ntPrefix) || (char === '[' && !quoted)) t.wild = true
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
  const unescapeTicks = (text, closer) => (closer === '`' ? text.replace(/\\`/g, '`') : text)
  // The span stays one word (its raw text, so a reason can name it) and is never a statement boundary.
  const span = (at, openLength, closer) => {
    const end = spanEnd(command, at + openLength, closer, escape)
    if (end < 0) unterminated = true
    const stop = end < 0 ? command.length : end
    const t = current()
    t.dynamic = true
    t.text += command.slice(at, stop + 1)
    subs.push(unescapeTicks(command.slice(at + openLength, stop), closer))
    return stop
  }
  // An unquoted heredoc body is data except for substitutions, which still run.
  const scanBody = (body) => {
    for (let k = 0; k < body.length; k++) {
      const dollar = body[k] === '$' && body[k + 1] === '('
      if (body[k] === '\\') k++
      else if (dollar || body[k] === '`') {
        const closer = dollar ? ')' : '`'
        const openLength = dollar ? 2 : 1
        const end = spanEnd(body, k + openLength, closer, '\\')
        if (end < 0) {
          unterminated = true
          return
        }
        subs.push(unescapeTicks(body.slice(k + openLength, end), closer))
        k = end
      }
    }
  }
  // Skips each pending heredoc body up to its terminator line; returns the index of the newline that ends it.
  const skipHeredocs = (newlineAt) => {
    let at = newlineAt + 1
    for (const doc of pending) {
      const bodyStart = at
      let bodyEnd = command.length
      let found = false
      while (!found && at < command.length) {
        let end = command.indexOf('\n', at)
        if (end < 0) end = command.length
        const line = command.slice(at, end).replace(/\r$/, '')
        found = (doc.strip ? line.replace(/^\t+/, '') : line) === doc.word
        if (found) bodyEnd = at
        at = end + 1
      }
      if (!found) unterminated = true
      if (!doc.quoted) scanBody(command.slice(bodyStart, bodyEnd))
    }
    pending.length = 0
    return Math.min(at - 1, command.length)
  }

  for (let i = 0; i < command.length; i++) {
    const c = command[i]
    const next = command[i + 1]
    if (quote === "'") {
      if (c === "'") quote = ''
      else add(c, true)
    } else if (quote === '"') {
      if (c === '"') quote = ''
      else if (posix && c === '\\' && (next === '\n' || next === '\r')) i++
      else if (posix && c === '\\' && next === '"' && windowsQuotes && endsWord(command[i + 2])) add(c, true)
      else if (c === escape && next !== undefined && DQ_ESCAPABLE.includes(next)) {
        add(next, true)
        i++
      } else if (c === '$' && next === '(' && dialect !== 'cmd') i = span(i, 2, ')')
      else if (c === '`' && posix) i = span(i, 1, '`')
      else {
        if (c === '$' && dialect !== 'cmd') current().dynamic = true
        add(c, true)
      }
    } else if (posix && c === '\\' && (next === '\n' || next === '\r')) i++
    else if (c === escape && next !== undefined && (!posix || ESCAPABLE.includes(next))) {
      add(next, true)
      i++
    } else if (c === '#' && token === null && dialect !== 'cmd') {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++
    } else if (c === '"' || (c === "'" && dialect !== 'cmd')) {
      current()
      quote = c
    } else if (c === '$' && next === '(' && dialect !== 'cmd') i = span(i, 2, ')')
    else if (c === '`' && posix) i = span(i, 1, '`')
    else if (posix && c === '<' && next === '<' && command[i + 2] !== '<' && command[i - 1] !== '<' && (HEREDOC.lastIndex = i) >= 0 && HEREDOC.test(command)) {
      const m = (HEREDOC.lastIndex = i, HEREDOC.exec(command))
      endToken()
      pending.push({ word: m[2] ?? m[3] ?? m[5], strip: m[1] === '-', quoted: m[4] !== '' || m[2] !== undefined || m[3] !== undefined })
      i += m[0].length - 1
    } else if (c === '<' || c === '>') {
      // A redirect never joins the word before it, except an fd number (`2>`).
      // Windows quotes: `"C:\"2>nul` is a path followed by the `2>` redirect, as cmd reads it.
      const fd = windowsQuotes && token && !token.redir ? /^(.+?\D)(\d+)$/.exec(token.text) : null
      if (fd) {
        token.text = fd[1]
        endToken()
        current().text = fd[2]
      }
      if (token && !token.redir && !/^\d+$/.test(token.text)) endToken()
      current().redir = true
      add(c, false)
    } else if (c === '&') {
      if (token && token.redir && /[<>]$/.test(token.text)) add(c, false)
      else if (next === '>') {
        endToken()
        current().redir = true
        add(c, false)
      } else endStatement()
    } else if (c === '|' && token && token.redir && /[<>]$/.test(token.text)) add(c, false)
    else if (c === ';' || c === '\n' || c === '|' || c === '(' || c === ')') {
      endStatement()
      if (c === '\n' && pending.length > 0) i = skipHeredocs(i)
    } else if (c === ' ' || c === '\t' || c === '\r') endToken()
    else {
      if (c === '$' && dialect !== 'cmd') current().dynamic = true
      if (c === '{') current().brace = true
      else if (c === ',' && posix && token && token.brace) token.wild = true
      add(c, false)
    }
  }
  if (quote || pending.length > 0) unterminated = true
  endStatement()
  return { statements, subs, unterminated }
}

function baseName(text) {
  return text.replace(/^.*[\\/]/, '').toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '')
}

// Drops unquoted redirects (`2>&1`, `&>file`, `> file`), so a leading one does not hide the command.
function withoutRedirects(tokens) {
  const kept = []
  for (let i = 0; i < tokens.length; i++) {
    if (!tokens[i].redir) kept.push(tokens[i])
    else if (/^[\d&]*[<>]+[&|]?$/.test(tokens[i].text)) i++
  }
  return kept
}

// A combined short cluster such as `-Eu` takes the value of its last flag.
function takesValue(text, values) {
  return values.has(text) || (CLUSTER.test(text) && values.has(`-${text.slice(-1)}`))
}

function skipFlags(tokens, from, values) {
  let i = from
  while (i < tokens.length && tokens[i].text.startsWith('-')) i += takesValue(tokens[i].text, values) ? 2 : 1
  return i
}

// The strings xargs substitutes its input for: `{}` unless `-I`/`-i`/`--replace` names another.
function replacements(flags) {
  const found = ['{}']
  flags.forEach((t, k) => {
    const m = /^(?:-[Ii]|--replace=?)(.*)$/.exec(t.text)
    const value = m && (m[1] || (t.text === '-I' ? flags[k + 1]?.text : ''))
    if (value) found.push(value)
  })
  return found
}

// The command string of `env -S`.
function splitString(flags) {
  for (let k = 0; k < flags.length; k++) {
    const m = /^(?:-S|--split-string=?)(.*)$/.exec(flags[k].text)
    if (m) return m[1] || flags[k + 1]?.text
  }
  return undefined
}

function commandIndex(tokens) {
  let i = 0
  let xargs = null
  let split
  while (i < tokens.length) {
    const text = tokens[i].text
    const name = baseName(text)
    const wraps = WRAPPERS.get(name)
    if (/^[A-Za-z_]\w*=/.test(text)) i++
    else if (wraps) {
      const flagsEnd = skipFlags(tokens, i + 1, wraps.values)
      const flags = tokens.slice(i + 1, flagsEnd)
      // `command -v rm` only looks the name up; it never runs it.
      if (name === 'command' && flags.some((t) => /^-[a-z]*v/i.test(t.text))) return { at: tokens.length, xargs }
      if (name === 'xargs') xargs = replacements(flags)
      if (name === 'env') split ??= splitString(flags)
      i = flagsEnd + wraps.operands
    } else if (PACKAGE_MANAGERS.has(name)) {
      const verb = skipFlags(tokens, i + 1, PACKAGE_DIR_FLAGS)
      if (verb >= tokens.length || !PACKAGE_RUN_VERBS.has(baseName(tokens[verb].text))) break
      i = skipFlags(tokens, verb + 1, NO_VALUES)
    } else break
  }
  return { at: i, xargs, split }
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
  // A comma list is several paths; each part keeps only the flags its own text justifies, and an empty part (`a, b`) is no path.
  const part = (t, text) => ({ text, dynamic: t.dynamic && text.includes('$'), wild: t.wild && /[*?[]/.test(text) })
  const listed = powershell ? targets.flatMap((t) => (t.text.includes(',') ? t.text.split(',').filter(Boolean).map((text) => part(t, text)) : [t])) : targets
  // cmd expands %VAR% (for example %CD%) to a path this hook cannot see.
  return CMD_DELETERS.has(cmd) ? listed.map((t) => (/%[^%]+%/.test(t.text) ? { ...t, dynamic: true } : t)) : listed
}

// Manual trim: a regex over a long run of slashes can backtrack.
function pointsAtFolderOrRoot(text) {
  const bare = text.replace(NT_PREFIX, '')
  const path = DRIVE_PREFIX.test(bare) ? bare.slice(2) : bare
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
      return `${head} starts at ${target ? `"${target.text}"` : 'the working folder'} and deletes without a -name, -iname, -path or -regex filter before the delete. Start at the exact folder to clean, for example \`find <path-to-folder> -delete\`.`
    default:
      return `${head} ${named} points at the working folder, a parent, your home folder, or a drive root. Name the exact file or folder to delete, ${next}.`
  }
}

// `xargs.direct` is true when the deleter is xargs' own command, so its input becomes extra targets.
function checkDeleter(cmd, args, xargs) {
  const targets = collectTargets(args, cmd)
  if (xargs && ((xargs.direct && targets.length === 0) || targets.some((t) => xargs.repl.some((r) => t.text.includes(r))))) return blockReason(cmd, 'xargs')
  if (targets.length === 0) return blockReason(cmd, 'none')
  for (const target of targets) {
    const kind = unsafeKind(target)
    if (kind) return blockReason(cmd, kind, target)
  }
  return null
}

const isFindDelete = (args, k) => args[k].text === '-delete' || (FIND_EXEC.has(args[k].text) && k + 1 < args.length && DELETERS.has(baseName(args[k + 1].text)))

function checkFind(args) {
  let i = 0
  while (i < args.length && ['-H', '-L', '-P'].includes(args[i].text)) i++
  const starts = []
  while (i < args.length && !/^[-!(]/.test(args[i].text)) starts.push(args[i++])
  const action = args.findIndex((_, k) => k >= i && isFindDelete(args, k))
  if (action < 0) return null
  // Only a plain filter before the action narrows it; `-o` or a negated group can still reach every file.
  let filtered = false
  let widened = false
  for (let k = i; k < action; k++) {
    const text = args[k].text.toLowerCase()
    const negated = k > 0 && FIND_NEGATIONS.has(args[k - 1].text)
    if (FIND_FILTERS.has(text) && !negated) filtered = true
    else if (text === '-o' || text === '-or' || (negated && text === '(')) widened = true
  }
  if (filtered && !widened) return null
  if (starts.length === 0) return blockReason('find', 'find')
  const unsafe = starts.find((s) => unsafeKind(s))
  return unsafe ? blockReason('find', 'find', unsafe) : null
}

function shellDialect(cmd) {
  return cmd === 'cmd' ? 'cmd' : POSIX_SHELLS.has(cmd) ? 'posix' : 'pwsh'
}

function commandFlagAt(cmd, args) {
  const isCommandFlag = POSIX_SHELLS.has(cmd)
    ? (t) => /^-[a-z]*c[a-z]*$/i.test(t)
    : cmd === 'cmd'
      ? (t) => t === '/c' || t === '/k'
      : (t) => t === '-c' || t === '-command'
  return args.findIndex((a) => isCommandFlag(a.text.toLowerCase()))
}

// Nested text inherits xargs only as input-derived targets: its own deleters are not xargs' command.
function checkNested(cmd, text, scope, dialect) {
  if (scope.depth >= MAX_SHELL_DEPTH) return blockReason(cmd, 'depth')
  const xargs = scope.xargs && { repl: scope.xargs.repl, direct: false }
  return findUnsafeDelete(text, { depth: scope.depth + 1, dialect, xargs })
}

function checkShell(cmd, args, scope) {
  const at = commandFlagAt(cmd, args)
  if (at < 0 || at + 1 >= args.length) return null
  // bash takes one -c string; cmd and pwsh take the rest of the line, so an unquoted `cmd /c rd /s /q x` still parses.
  const text = POSIX_SHELLS.has(cmd) ? args[at + 1].text : args.slice(at + 1).map((a) => a.text).join(' ')
  return checkNested(cmd, text, scope, shellDialect(cmd))
}

function checkStatement(rawTokens, scope) {
  const tokens = withoutRedirects(rawTokens)
  const { at, xargs, split } = commandIndex(tokens)
  const here = { ...scope, xargs: xargs ? { repl: xargs, direct: true } : scope.xargs }
  const splitReason = split === undefined ? null : checkNested('env', split, here, 'posix')
  if (splitReason || at >= tokens.length) return splitReason
  const cmd = baseName(tokens[at].text)
  const args = tokens.slice(at + 1)
  if (DELETERS.has(cmd)) return checkDeleter(cmd, args, here.xargs)
  if (cmd === 'find') return checkFind(args)
  if (cmd === 'eval' && args.length > 0) return checkNested(cmd, args.map((a) => a.text).join(' '), here, scope.dialect)
  if (SHELLS.has(cmd)) return checkShell(cmd, args, here)
  return null
}

function findUnsafeDelete(command, scope) {
  const readings = scope.dialect === 'posix' && command.includes('\\"') ? [false, true] : [false]
  let allBroken = true
  for (const windowsQuotes of readings) {
    const { statements, subs, unterminated } = tokenize(command, scope.dialect, windowsQuotes)
    allBroken = allBroken && unterminated
    for (const tokens of statements) {
      const reason = checkStatement(tokens, scope)
      if (reason) return reason
    }
    for (const inner of subs) {
      const reason = findUnsafeDelete(inner, scope)
      if (reason) return reason
    }
  }
  // Fail closed: text that never closes may hide a delete from the tokenizer.
  return allBroken && DELETER_WORD.test(command) ? UNPARSEABLE : null
}

export default function refractSafeDelete(pi) {
  pi.on('tool_call', (event) => {
    try {
      if (!event || event.toolName !== 'bash') return
      const command = event.input && event.input.command
      if (typeof command !== 'string') return
      const reason = findUnsafeDelete(command, { depth: 0, dialect: 'posix', xargs: null })
      if (reason) return { block: true, reason }
    } catch {
      return
    }
  })
}

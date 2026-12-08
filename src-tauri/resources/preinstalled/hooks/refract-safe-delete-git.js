// Follows refract-safe-delete.js in the one installed file (concat! in bundled.rs) and uses its bindings, so it
// must stay after it. The split keeps each source under the 600-line cap.
const GIT_SUBCOMMANDS = new Set(['clean', 'reset', 'checkout', 'restore', 'branch', 'worktree'])
const GIT_ENV = /^GIT_CONFIG_(?:COUNT|KEY_|PARAMETERS)/i
const GIT_FLAGS = new Set(['--no-optional-locks', '--no-pager', '-P', '-p', '--paginate', '--bare', '--literal-pathspecs', '--version', '--help', '--exec-path'])
const GIT_VALUE_FLAGS = new Set(['-C', '--git-dir', '--work-tree', '--namespace'])
const GIT_JOINED_VALUE = /^--(?:git-dir|work-tree|namespace|exec-path)=/
const GIT_CONFIG_ALIAS_KEYS = /^(?:alias\.|help\.autocorrect)/i
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir'])
const GLOB = /[*?[]/
// Closed lists: an option outside them blocks, because git's own table is larger than this hook can track.
const PATHSPEC_OPTIONS = {
  checkout: { short: 'qbBtm', valueShort: 'bB', long: ['quiet', 'orphan', 'track', 'no-track', 'detach', 'recurse-submodules', 'no-recurse-submodules', 'progress', 'no-progress', 'merge', 'ours', 'theirs', 'conflict'], valueLong: ['orphan', 'conflict'] },
  restore: { short: 'sSWqm', valueShort: 's', long: ['source', 'staged', 'worktree', 'quiet', 'ours', 'theirs', 'merge', 'conflict', 'ignore-unmerged', 'overlay', 'no-overlay', 'recurse-submodules', 'no-recurse-submodules', 'progress', 'no-progress'], valueLong: ['source', 'conflict'] },
}

// Git accepts an unambiguous prefix of a long option, so `--forc` is `--force`; returns the full name or null.
function longOption(text, names) {
  const name = text.split('=')[0]
  if (name.length < 3) return null
  if (names.includes(name.slice(2))) return name.slice(2)
  const hits = names.filter((n) => `--${n}`.startsWith(name))
  return hits.length === 1 ? hits[0] : null
}

function readOptions(a, opts) {
  const seen = new Set()
  const positionals = []
  for (let j = 0; j < a.length; j++) {
    const x = a[j].text
    if (x === '--') {
      positionals.push(...a.slice(j + 1))
      break
    }
    if (x.startsWith('--')) {
      const name = longOption(x, opts.long)
      if (!name) return null
      seen.add(name)
      if (opts.valueLong.includes(name) && !x.includes('=')) j++
    } else if (x.length > 1 && x.startsWith('-')) {
      for (let k = 1; k < x.length; k++) {
        if (!opts.short.includes(x[k])) return null
        seen.add(x[k])
        if (opts.valueShort.includes(x[k])) {
          if (k === x.length - 1) j++
          break
        }
      }
    } else positionals.push(a[j])
  }
  return { seen, positionals }
}

// A name git reads as one file, folder or ref: not a glob, magic, a variable, or a spelling of the whole tree.
// A backslash is a path separator to cmd and pwsh but dropped by bash, so a spelling that reads as `..` under either one counts.
const plainName = (t) => !t.dynamic && !t.wild && !GLOB.test(t.text) && !t.text.startsWith(':') && !pointsAtFolderOrRoot(t.text) && !(t.raw && pointsAtFolderOrRoot(t.raw))

function pathspecRule(name) {
  const label = `git ${name}`
  return (a) => {
    const read = readOptions(a, PATHSPEC_OPTIONS[name])
    if (!read) return label
    const { seen, positionals } = read
    // Only the index is touched without a worktree flag; a variable could still stand for one.
    if (name === 'restore' && (seen.has('S') || seen.has('staged')) && !seen.has('W') && !seen.has('worktree')) return positionals.some((t) => t.dynamic) ? label : null
    if (name === 'restore' && positionals.length === 0) return label
    return positionals.every(plainName) ? null : label
  }
}

const GIT_RULES = {
  checkout: pathspecRule('checkout'),
  restore: pathspecRule('restore'),
  clean(a) {
    let dry = false
    for (let j = 0; j < a.length; j++) {
      const x = a[j].text
      if (x === '--') break
      if (a[j].dynamic) return 'git clean'
      if (x === '--dry-run') dry = true
      else if (x === '--no-dry-run') dry = false
      else if (x.startsWith('--')) return 'git clean'
      else if (x.length > 1 && x.startsWith('-')) {
        for (let k = 1; k < x.length; k++) {
          if (x[k] === 'n') dry = true
          else if (x[k] === 'e') {
            if (k === x.length - 1) j++
            break
          }
        }
      }
    }
    return dry ? null : 'git clean'
  },
  reset(a) {
    const hit = a.map((t) => t.text.startsWith('--') && longOption(t.text, ['hard', 'merge', 'keep', 'soft', 'mixed'])).find((n) => n === 'hard' || n === 'merge')
    return hit ? `git reset --${hit}` : a.some((t) => t.dynamic || t.wild) ? 'git reset' : null
  },
  branch(a) {
    let del = false
    let force = false
    for (const x of a.map((t) => t.text)) {
      if (x === '--') break
      if (x.startsWith('--')) {
        const name = longOption(x, ['delete', 'force'])
        del ||= name === 'delete'
        force ||= name === 'force'
      } else if (x.startsWith('-')) {
        for (const c of x.slice(1)) {
          del ||= c === 'd' || c === 'D'
          force ||= c === 'f' || c === 'D'
        }
      }
    }
    return del && force ? 'git branch -D' : a.some((t) => t.dynamic) ? 'git branch' : null
  },
  worktree(a) {
    const action = a[0]
    const remove = action !== undefined && !action.dynamic && action.text !== '' && 'remove'.startsWith(action.text)
    if (remove) {
      for (const x of a.slice(1).map((t) => t.text)) {
        if (x === '--') break
        if (x.startsWith('--') ? longOption(x, ['force']) : x.startsWith('-') && x.includes('f')) return 'git worktree remove -f'
      }
    }
    return (remove || action?.dynamic) && a.some((t) => t.dynamic) ? 'git worktree' : null
  },
}

// Index of the subcommand after git's global options, or -1 when an option cannot be read.
function subcommandAt(a) {
  let i = 0
  while (a[i]?.text.startsWith('-')) {
    const x = a[i].text
    const key = x === '-c' ? a[i + 1] : null
    const staticKey = key && /^([A-Za-z0-9_.-]+)=/.exec(dropSlashes(key.text))
    if (a[i].dynamic || (x === '-c' && (!staticKey || GIT_CONFIG_ALIAS_KEYS.test(staticKey[1])))) return -1
    if (x === '-c' || GIT_VALUE_FLAGS.has(x)) i += 2
    else if (GIT_FLAGS.has(x) || GIT_JOINED_VALUE.test(x)) i++
    else return -1
  }
  return i
}

// Returns the discard command to name, '' when the command cannot be read, or null when it may run.
function gitLabel(a, appended) {
  const i = subcommandAt(a)
  if (i < 0) return ''
  const sub = a[i]
  if (!sub) return appended ? '' : null
  if (sub.dynamic || sub.wild) return ''
  if (!GIT_SUBCOMMANDS.has(sub.text)) return null
  return GIT_RULES[sub.text](a.slice(i + 1)) ?? (appended ? `git ${sub.text}` : null)
}

function gitBlock(label) {
  const what = label ? `\`${label}\` can discard uncommitted work or history` : 'this git command cannot be read safely (an unknown option, a variable, a config alias or appended input)'
  return `Not run: ${what}. Do not retry a variant: ask the user to approve that exact command, then run it as approved.`
}

const EVALS = new Set(['eval', 'iex', 'invoke-expression'])
const isCommand = (n) => DELETERS.has(n) || n === 'find' || n === 'git' || DASHED_GIT.test(n) || EVALS.has(n) || SHELLS.has(n)
const DISCARD_WORD = /\b(?:clean|reset|checkout|restore|worktree|branch)\b/i
const TRIGGER = new RegExp(`${DELETER_WORD.source}|\\bgit\\b|${DISCARD_WORD.source}`, 'i')
const IFS_WORD = /\$\{?IFS/
const GITISH = /git|clean|reset|checkout|restore|worktree|branch/i
const normalise = (text) => text.replace(/['"\\$`{}]/g, '')
// `${IFS}` and `$IFS$9` split a word at run time, so a variable also reads as a gap between the words around it.
const spaced = (text) => text.replace(/['"\\`]/g, '').replace(/\$\d/g, ' ').replace(/[${}]/g, ' ')
const readings = (text) => [normalise(text), spaced(text)]

// A word is read as written and with backslashes dropped (`s\udo`); the first reading that names a command wins.
function reading(text, isName) {
  const written = baseName(text)
  if (isName(written) || !text.includes('\\')) return written
  const dropped = baseName(dropSlashes(text))
  return isName(dropped) ? dropped : written
}

// Past a work or nesting limit, or on text that never closes, the hook cannot vouch for the command, so it blocks when that mentions git or a deleter.
function guard(text) {
  const forms = readings(text)
  if (!forms.some((f) => TRIGGER.test(f))) return null
  return forms.some((f) => /\bgit\b/i.test(f)) ? gitBlock('') : UNPARSEABLE
}

// A spent work or nesting budget means text went unread, so the verdict is a block whatever the text holds.
const exhausted = (text) => (readings(text).some((f) => /\bgit\b/i.test(f)) ? gitBlock('') : UNPARSEABLE)

// A command word the walker cannot name (a variable, glob or brace list, or a Windows path split at a space) is judged on its own text.
function opaqueCommand(tokens, at, scope) {
  const word = tokens[at]
  if (/^[A-Za-z]:[\\/]/.test(word.text)) {
    const k = tokens.findIndex((t, j) => j > at && /[\\/]/.test(t.text) && baseName(t.text) === 'git')
    if (k > at) return checkGit(tokens, k, scope)
  }
  if (!word.dynamic && !word.wild) return null
  // A word that opens with a substitution is judged through its own scan of that span.
  const forms = /^(?:\$\(|`)/.test(word.text) ? [''] : readings(word.text)
  const deleter = DELETER_WORD.exec(forms[0])
  if (deleter) {
    const name = deleter[0].toLowerCase()
    return blockReason(name === '-delete' ? 'find' : name, 'dynamic', word)
  }
  if (forms.some((f) => /\bgit\b/i.test(f) && DISCARD_WORD.test(f))) return gitBlock('')
  // `${IFS}` splits a word at run time, so a word that holds it can spell `git clean` out of parts no single reading shows.
  if (IFS_WORD.test(word.text) && [...forms, word.text].some((f) => GITISH.test(f))) return gitBlock('')
  const rest = tokens.slice(at + 1)
  return rest.some((t) => t.dynamic || GIT_SUBCOMMANDS.has(normalise(t.text))) ? gitBlock('') : null
}

// `git submodule foreach <string>` runs the string in a shell.
function checkForeach(a, scope) {
  const k = a.findIndex((t) => unslashed(t) === 'foreach')
  if (k < 0) return null
  let from = k + 1
  while (a[from]?.text.startsWith('-')) from++
  return from < a.length ? checkNested('sh', a.slice(from).map((t) => t.text).join(' '), scope, 'posix') : null
}

// `repl` always holds `{}` and -I adds its own token, so a single entry means xargs appends its input to the arguments.
function checkGit(tokens, at, scope) {
  const xargs = scope.xargs
  const repl = xargs ? xargs.repl : []
  const appended = Boolean(xargs && xargs.direct && repl.length === 1)
  const args = tokens.slice(at + 1).map((t) => (repl.some((r) => t.text.includes(r)) ? { ...t, dynamic: true } : t))
  const sub = args[subcommandAt(args)]
  if (sub && unslashed(sub) === 'submodule') {
    const reason = checkForeach(args, scope)
    if (reason) return reason
  }
  let label = tokens.slice(0, at).some((t) => GIT_ENV.test(unslashed(t))) ? '' : null
  if (label === null) label = gitLabel(args, appended)
  if (label === null && args.some((t) => t.text.includes('\\'))) label = gitLabel(args.map((t) => ({ ...t, text: unslashed(t), raw: t.text })), appended)
  return label === null ? null : gitBlock(label)
}

// `git-clean` is the binary behind `git clean`, so it is read as that command.
const DASHED_GIT = /^git-[a-z]+$/
function dashedGit(tokens, at, cmd) {
  if (cmd === 'git') return tokens
  return [...tokens.slice(0, at), { ...tokens[at], text: 'git' }, { ...tokens[at], text: cmd.slice(4), dynamic: false, wild: false }, ...tokens.slice(at + 1)]
}

// find runs the command after -exec as a statement of its own; a `{}` there is the replace token, and without one the files are appended.
// A deleter is left to checkFind.
function checkFindGit(args, scope) {
  for (let k = 0; k < args.length; k++) {
    if (!FIND_EXEC.has(unslashed(args[k]))) continue
    let end = k + 1
    while (end < args.length && !/^\\?[;+]$/.test(args[end].text)) end++
    const part = args.slice(k + 1, end)
    // Each level re-scans its tail, so every -exec is charged to the shared budget, deleter or not.
    if (scope.nest > MAX_NEST || (scope.work.left -= part.reduce((n, t) => n + t.text.length + 1, 0)) < 0) return exhausted(scope.work.raw)
    const { at } = commandIndex(part)
    if (at < part.length && DELETERS.has(reading(part[at].text, isCommand))) continue
    const reason = checkStatement(part, { ...scope, nest: scope.nest + 1, xargs: { repl: ['{}'], direct: !part.some((t) => t.text.includes('{}')) } })
    if (reason) return reason
  }
  return null
}

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const hooksDir = '../../../src-tauri/resources/preinstalled/hooks/'
const hookPath = fileURLToPath(new URL(`${hooksDir}refract-safe-delete.js`, import.meta.url))
const gitRulesPath = fileURLToPath(new URL(`${hooksDir}refract-safe-delete-git.js`, import.meta.url))
// The installed hook is the main file followed by the git rules, as bundled.rs concatenates them.
const installedSource = readFileSync(hookPath, 'utf8') + readFileSync(gitRulesPath, 'utf8')

type Block = { block: true; reason: string }
type Handler = (event: unknown) => Block | undefined
type Pi = { on: (name: string, handler: Handler) => void }

async function bindHook(): Promise<Map<string, Handler>> {
  // The hook ships as a bundled resource outside src, so it is loaded as the single installed file omp loads.
  const url = `data:text/javascript;base64,${Buffer.from(installedSource).toString('base64')}`
  const mod = (await import(/* @vite-ignore */ url)) as { default: (pi: Pi) => void }
  const bound = new Map<string, Handler>()
  mod.default({ on: (name, handler) => bound.set(name, handler) })
  return bound
}

const bash = (command: unknown): unknown => ({ toolName: 'bash', input: { command } })

// [command, text the reason must show for the target, command name the reason must name]
const BLOCKED: Array<[string, string, string]> = [
  ['rm -rf C:', 'target "C:"', 'rm'],
  ['rm -rf .', 'target "."', 'rm'],
  ['rm -rf ..', 'target ".."', 'rm'],
  ['rm -rf ~', 'target "~"', 'rm'],
  ['rm -rf *', 'target "*"', 'rm'],
  ['rm', 'no target', 'rm'],
  ['Remove-Item -Recurse -Force C:\\', 'target "C:\\"', 'remove-item'],
  ['Remove-Item -Path .', 'target "."', 'remove-item'],
  ['Remove-Item -LiteralPath:..', 'target ".."', 'remove-item'],
  ['npx rimraf .', 'target "."', 'rimraf'],
  ['echo hi && rm -rf *', 'target "*"', 'rm'],
  ['rm -rf dist/*', 'target "dist/*"', 'rm'],
  ['rm -rf C:/', 'target "C:/"', 'rm'],
  ['rm -rf ./', 'target "./"', 'rm'],
  ['rm -rf ../..', 'target "../.."', 'rm'],
  ['rm -rf /', 'target "/"', 'rm'],
  ["rm -rf '.'", 'target "."', 'rm'],
  ['rm -rf ""', 'an empty path', 'rm'],
  ['rm -rf -- *', 'target "*"', 'rm'],
  ['rm -rf build ..', 'target ".."', 'rm'],
  ['rm -rf $HOME', 'variable or substitution', 'rm'],
  ['rm -rf "$TARGET"', 'target "$TARGET"', 'rm'],
  ['rm -rf "$(pwd)"', 'variable or substitution', 'rm'],
  ['rm -rf `pwd`', 'variable or substitution', 'rm'],
  ['echo a; rm -rf .', 'target "."', 'rm'],
  ['false || rm -rf *', 'target "*"', 'rm'],
  ['cat list | rm -rf .', 'target "."', 'rm'],
  ['echo a\nrm -rf ..', 'target ".."', 'rm'],
  ['sudo rm -rf /', 'target "/"', 'rm'],
  ['bash -c "rm -rf *"', 'target "*"', 'rm'],
  ['(rm -rf .)', 'target "."', 'rm'],
  ['echo $(rm -rf *)', 'target "*"', 'rm'],
  ['del /s /q *.*', 'target "*.*"', 'del'],
  ['rd /s /q C:\\', 'target "C:\\"', 'rd'],
  // Double-quoted bare drive with a trailing backslash: bash reads \" as an escape, cmd and pwsh do not.
  ['Remove-Item -Recurse "C:\\"', 'target "C:\\"', 'remove-item'],
  ['rd /s /q "C:\\"', 'target "C:\\"', 'rd'],
  ['rm -rf "D:\\"', 'target "D:\\"', 'rm'],
  ['rm -rf "C:\\" && echo x', 'target "C:\\"', 'rm'],
  // A backslash or a comment must not desync the quote state and hide a later delete.
  ['echo \\"; rm -rf *', 'target "*"', 'rm'],
  ["# don't\nrm -rf *", 'target "*"', 'rm'],
  ["echo hi # it's\nrm -rf .", 'target "."', 'rm'],
  ['echo a\\;b; rm -rf .', 'target "."', 'rm'],
  // Wrapper commands whose flag values are not the command.
  ['sudo -u root rm -rf /', 'target "/"', 'rm'],
  ['sudo -g wheel -C 3 rm -rf .', 'target "."', 'rm'],
  ['env -u FOO rm -rf .', 'target "."', 'rm'],
  ['timeout 5 rm -rf .', 'target "."', 'rm'],
  ['timeout -s KILL 5 rm -rf *', 'target "*"', 'rm'],
  ['nice -n 5 rm -rf .', 'target "."', 'rm'],
  ['eval rm -rf *', 'target "*"', 'rm'],
  ['eval "rm -rf ."', 'target "."', 'rm'],
  ['find . -name x | xargs rm -rf', 'targets come from input', 'rm'],
  ['xargs -I{} rm -rf {}', 'targets come from input', 'rm'],
  ['FOO=1 rm -rf .', 'target "."', 'rm'],
  ['pnpm exec rimraf .', 'target "."', 'rimraf'],
  ['pnpm dlx rimraf *', 'target "*"', 'rimraf'],
  ['time rm -rf .', 'target "."', 'rm'],
  ['if x; then rm -rf *; fi', 'target "*"', 'rm'],
  ['for f in a; do rm -rf .; done', 'target "."', 'rm'],
  ['RM -rf .', 'target "."', 'rm'],
  ['rm.exe -rf .', 'target "."', 'rm'],
  ['rmdir .', 'target "."', 'rmdir'],
  // Shells that run a command string.
  ['sh -c "rm -rf *"', 'target "*"', 'rm'],
  ['bash -ec "rm -rf *"', 'target "*"', 'rm'],
  ["zsh -xc 'rm -rf .'", 'target "."', 'rm'],
  ['pwsh -Command "Remove-Item -Recurse *"', 'target "*"', 'remove-item'],
  ['pwsh -c Remove-Item -Recurse .', 'target "."', 'remove-item'],
  ['cmd /c rd /s /q *', 'target "*"', 'rd'],
  ['cmd /c "rd /s /q C:\\"', 'target "C:', 'rd'],
  ['cmd /k del *.*', 'target "*.*"', 'del'],
  // find -delete with an unsafe start path and no name filter.
  ['find . -delete', 'starts at "."', 'find'],
  ['find / -type f -delete', 'starts at "/"', 'find'],
  ['find -delete', 'working folder', 'find'],
  ['find . -exec rm -rf {} +', 'starts at "."', 'find'],
  ['find ~ -exec rmdir {} \\;', 'starts at "~"', 'find'],
  ['find $HOME -delete', 'starts at "$HOME"', 'find'],
  ['sudo find .. -delete', 'starts at ".."', 'find'],
  // Path forms.
  ['rm -rf x/..', 'target "x/.."', 'rm'],
  ['rm -rf /.', 'target "/."', 'rm'],
  ['rm -rf C:/.', 'target "C:/."', 'rm'],
  ['rm -rf C:\\..', 'target "C:\\.."', 'rm'],
  ['rm -rf C:.', 'target "C:."', 'rm'],
  ['rm -rf ~+', 'target "~+"', 'rm'],
  ['rm -rf ~-', 'target "~-"', 'rm'],
  ['rm -rf ~/', 'target "~/"', 'rm'],
  ['Remove-Item -Path a,.', 'target "."', 'remove-item'],
  ['Remove-Item build,*', 'target "*"', 'remove-item'],
  ['rm -rf a?', 'target "a?"', 'rm'],
  ['rm -rf a[1]', 'target "a[1]"', 'rm'],
  ['rm -rf dist\\*', 'target "dist\\*"', 'rm'],
  // A heredoc body is skipped without quote tracking, so an apostrophe in it cannot hide a later delete.
  ["cat <<EOF\nit's here\nEOF\nrm -rf *", 'target "*"', 'rm'],
  ["cat <<'EOF'\nit's here\nEOF\nrm -rf *", 'target "*"', 'rm'],
  ['cat <<-EOF\n\tdon"t\n\tEOF\nrm -rf *', 'target "*"', 'rm'],
  ['cat <<"EOF"\nit\'s\nEOF\nrm -rf .', 'target "."', 'rm'],
  ['cat <<EOF && rm -rf .\nbody\nEOF', 'target "."', 'rm'],
  ['cat <<EOF\n$(rm -rf *)\nEOF', 'target "*"', 'rm'],
  // A substitution is one word, never a statement boundary, and its text is scanned as a command.
  ['find $(pwd) -delete', 'starts at "$(pwd)"', 'find'],
  ['find `pwd` -delete', 'starts at "`pwd`"', 'find'],
  ['echo `rm -rf .`', 'target "."', 'rm'],
  ['echo "$(rm -rf *)"', 'target "*"', 'rm'],
  // A word-final backslash before a redirect or a digit still closes the path (Windows quotes).
  ['rd /s /q "C:\\">nul', 'target "C:\\"', 'rd'],
  ['rd /s /q "C:\\"2>nul', 'target "C:\\"', 'rd'],
  // Leading redirects do not hide the command, and `&` inside a redirect is not a statement boundary.
  ['2>&1 rm -rf .', 'target "."', 'rm'],
  ['&>/dev/null rm -rf .', 'target "."', 'rm'],
  ['>/dev/null rm -rf *', 'target "*"', 'rm'],
  // find: a filter counts only before the action, and a negated filter does not narrow it.
  ['find . -delete -name x', 'starts at "."', 'find'],
  ['find . ! -name x -delete', 'starts at "."', 'find'],
  ['find . -not -name x -delete', 'starts at "."', 'find'],
  // cmd expands %VAR%; cmd has no # comment and no single quote.
  ['rd /s /q %CD%', 'target "%CD%"', 'rd'],
  ['cmd /c "echo a # b & rd /s /q C:\\"', 'target "C:', 'rd'],
  ["cmd /c \"echo it's & rd /s /q C:\\\\\"", 'target "C:', 'rd'],
  // A backslash before a separator in cmd or pwsh text is a path separator, not an escape.
  ['cmd /c "rd /s /q C:\\& echo x"', 'target "C:', 'rd'],
  ['pwsh -c "Remove-Item -Recurse C:\\; echo x"', 'target "C:', 'remove-item'],
  // Wrapper flag values and input-derived targets.
  ['sudo -Eu root rm -rf /', 'target "/"', 'rm'],
  ['xargs --max-procs 4 rm -rf', 'targets come from input', 'rm'],
  ['xargs -P 4 rm -rf', 'targets come from input', 'rm'],
  ["env -S 'rm -rf .'", 'target "."', 'rm'],
  ['xargs -I% rm -rf %', 'targets come from input', 'rm'],
  ["xargs sh -c 'rm -rf {}'", 'targets come from input', 'rm'],
  // Expansions.
  ['rm -rf ~root', 'target "~root"', 'rm'],
  ['rm -rf {~,x}', 'target "{~,x}"', 'rm'],
  ['rm -rf C:{,}', 'target "C:{,}"', 'rm'],
  // NT-prefixed drive roots.
  ['rm -rf \\\\?\\C:\\', 'target', 'rm'],
  ['rm -rf "\\\\?\\C:\\"', 'target', 'rm'],
  ['Remove-Item -Recurse \\\\?\\C:\\', 'target', 'remove-item'],
  // A package manager's -C or --dir takes a value, so it is not the verb.
  ['pnpm -C x exec rimraf .', 'target "."', 'rimraf'],
  ['pnpm --dir x exec rimraf .', 'target "."', 'rimraf'],
  // A heredoc or here-string fed to a shell is a script; fed to `cat > file` it stays data.
  ["bash <<'EOF'\nrm -rf *\nEOF", 'target "*"', 'rm'],
  ['cat <<EOF | sh\nrm -rf .\nEOF', 'target "."', 'rm'],
  ["bash <<< 'rm -rf .'", 'target "."', 'rm'],
  ['bash <<<"rm -rf *"', 'target "*"', 'rm'],
  // MSYS, WSL and Cygwin spell a drive root without a colon.
  ['rm -rf /c', 'target "/c"', 'rm'],
  ['rm -rf /c/', 'target "/c/"', 'rm'],
  ['rm -rf /d/', 'target "/d/"', 'rm'],
  ['rm -rf /mnt/c', 'target "/mnt/c"', 'rm'],
  ['rm -rf /mnt/c/', 'target "/mnt/c/"', 'rm'],
  ['rm -rf /cygdrive/c', 'target "/cygdrive/c"', 'rm'],
  // find: every -o branch needs a filter, and an escaped bang negates.
  ['find . -name x -o -delete', 'starts at "."', 'find'],
  ['find . \\! -name x -delete', 'starts at "."', 'find'],
  // Package manager flags that take a value are skipped before the verb.
  ['pnpm --filter x exec rimraf .', 'target "."', 'rimraf'],
  ['pnpm -F x exec rimraf .', 'target "."', 'rimraf'],
  ['pnpm -w exec rimraf .', 'target "."', 'rimraf'],
  ['npm exec -w x rimraf .', 'target "."', 'rimraf'],
  ['yarn workspace x exec rimraf .', 'target "."', 'rimraf'],
  ["npx -c 'rimraf .'", 'target "."', 'rimraf'],
  // cmd: switches without spaces, and a command after an `if exist` condition.
  ['rd/s/q .', 'target "."', 'rd'],
  ['cmd /c "if exist x rd /s /q ."', 'target "."', 'rd'],
  ['cmd /c "if not exist x rd /s /q ."', 'target "."', 'rd'],
  // A backslash CR LF inside double quotes is a line continuation: the parts join to `..`.
  ['rm -rf ".\\\r\n."', 'target ".."', 'rm'],
]

const ALLOWED = [
  'rm -rf node_modules',
  'Remove-Item -Recurse .\\build',
  'rimraf dist',
  'echo rm -rf *',
  'rm -rf "my build folder"',
  "rm -rf 'my build/out dir'",
  'echo "a; rm -rf *"',
  'rm -rf C:/Users/me/proj/dist',
  'rm -f ./dist/app.log',
  'rm -rf build && rm -rf dist',
  'rm -rf build 2>&1',
  "rm -rf 'a$b'",
  'Remove-Item -Path "C:\\Program Files\\Tool\\cache" -Recurse',
  'Remove-Item -Recurse -Exclude *.keep dist',
  'ls -la | grep rm',
  'npx vitest run',
  'echo done',
  // Query and unrelated wrappers.
  'command -v rm',
  'command -V rm',
  'command -pv rm',
  'sudo -u root ls',
  'timeout 5 ls',
  'xargs echo',
  // Comments and escapes.
  'rm -rf build # old * cleanup',
  'echo a#b; rm -rf build',
  'echo "say \\"hi\\""; rm -rf build',
  "rm -rf \\'x\\'",
  // Shells with a safe command.
  'cmd /c rd /s /q build',
  'cmd /c del build\\a.txt',
  'bash -ec "rm -rf build"',
  'pwsh -c Remove-Item -Recurse build',
  'bash script.sh',
  // find with a name filter or a named start path, and find that deletes nothing.
  "find . -name '*.log' -delete",
  'find . -iname "*.tmp" -exec rm {} \\;',
  'find dist -delete',
  'find build -type f -exec rm {} +',
  'find . -type f',
  // Path forms that are not the folder or a root.
  'rm -rf "a[1].txt"',
  'rm -rf C:foo',
  'rm -rf build/.cache',
  'rm -rf ./~',
  'rm -rf x/~',
  'Remove-Item -Path a,b',
  'Remove-Item a.txt,b.txt -Force',
  'Remove-Item a, b',
  'cat <<EOF\nrm -rf *\nEOF',
  "cat <<'EOF'\nit's rm -rf .\nEOF\nrm -rf build",
  'cat <<-EOF\n\trm -rf *\n\tEOF\necho done',
  'rm -rf build &>/dev/null',
  'rm -rf build >&2',
  'echo $(pwd)',
  'find $(pwd)/dist -name x -delete',
  'rm -rf "{a,b}"',
  'echo "unclosed',
  'pnpm -C x exec vitest run',
  // The standard commit idiom: an apostrophe and a deleter word in a heredoc body are data.
  "git commit -m \"$(cat <<'EOF'\nfeat: hook that blocks rm. It doesn't run.\nEOF\n)\"",
  "gh pr create --body \"$(cat <<'EOF'\nfeat: hook that blocks rm. It doesn't run.\nEOF\n)\"",
  "git commit -m \"$(cat <<'EOF'\ndon't erase cache\nEOF\n)\"",
  'cat <<EOF > notes.sh\nrm -rf .\nEOF',
  "bash <<'EOF'\nls\nEOF",
  'rm -rf /c/Users/x/build',
  'rm --help',
  'rm --version',
  "find . \\( -name '*.pyc' -o -name '*.pyo' \\) -delete",
  "find . -path ./node_modules -prune -o -name '*.log' -delete",
  'pnpm --filter x exec vitest run',
  'rm -rf "ab\\\r\ncd"',
]

// Wraps a command in `bash -c '...'` the given number of times.
const nest = (command: string, levels: number): string =>
  levels === 0 ? command : nest(`bash -c '${command.replace(/'/g, "'\\''")}'`, levels - 1)

const EXAMPLE = '`rm -r <path-to-folder>`'
const UNPARSEABLE = 'Not run: the command could not be parsed safely; split it into simpler commands.'

describe('refract-safe-delete hook', () => {
  it('binds only tool_call', async () => {
    expect([...(await bindHook()).keys()]).toEqual(['tool_call'])
  })

  it.each(BLOCKED)('blocks %j', async (command, mention, name) => {
    const handler = (await bindHook()).get('tool_call')!
    const result = handler(bash(command))
    expect(result?.block).toBe(true)
    expect(result?.reason.startsWith('Not run: ')).toBe(true)
    expect(result?.reason).toContain(`\`${name}\``)
    expect(result?.reason).toContain(mention)
    expect(result?.reason).toContain('<path-to-folder>')
  })

  it.each(ALLOWED)('allows %j', async (command) => {
    const handler = (await bindHook()).get('tool_call')!
    expect(handler(bash(command))).toBeUndefined()
  })

  it.each([
    ['glob', 'rm -rf dist/*', 'is a glob that can match more than intended. List each path explicitly'],
    ['dynamic', 'rm -rf "$X"', 'Resolve the value first (for example, echo it), then delete that literal path'],
    ['folder or root', 'rm -rf ..', 'points at the working folder, a parent, your home folder, or a drive root'],
    ['no target', 'rm', 'Name the exact file or folder to delete'],
  ])('names the cause and the way forward for a %s', async (_kind, command, cause) => {
    const handler = (await bindHook()).get('tool_call')!
    const reason = handler(bash(command))?.reason
    expect(reason).toContain(cause)
    expect(reason).toContain(EXAMPLE)
  })

  // Fail closed when the text never closes and a delete word is in it; the tokenizer may have lost sight of the delete.
  it.each(['echo "oops; rm -rf build', "echo 'it; rm -rf build", 'cat <<EOF\nrm -rf build', 'echo $(rm -rf build', 'echo `rm -rf build', 'echo "x" "y; find . -delete'])(
    'blocks the unparseable %j',
    async (command) => {
      const handler = (await bindHook()).get('tool_call')!
      const result = handler(bash(command))
      expect(result?.block).toBe(true)
      expect(result?.reason).toBe('Not run: the command could not be parsed safely; split it into simpler commands.')
    },
  )

  it('blocks a shell nested past the depth cap and allows one within it', async () => {
    const handler = (await bindHook()).get('tool_call')!
    expect(handler(bash(nest('rm -rf build', 3)))).toBeUndefined()
    expect(handler(bash(nest('rm -rf *', 3)))?.reason).toContain('target "*"')
    const deep = handler(bash(nest('ls', 4)))
    expect(deep?.block).toBe(true)
    expect(deep?.reason).toContain('Not run: `bash` nests shell commands too deeply')
  })

  it('blocks a deleter hidden under 5000 nested substitutions, and fast', async () => {
    const handler = (await bindHook()).get('tool_call')!
    const started = performance.now()
    const result = handler(bash(`${'$('.repeat(5000)}rm -rf .${')'.repeat(5000)}`))
    expect(result?.reason).toBe(UNPARSEABLE)
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('blocks input over 100 KB only when it holds a deleter word', async () => {
    const handler = (await bindHook()).get('tool_call')!
    const filler = 'a'.repeat(100_001)
    expect(handler(bash(`echo ${filler}; rm -rf build`))?.reason).toBe(UNPARSEABLE)
    expect(handler(bash(`echo ${filler}`))).toBeUndefined()
  })

  it('blocks when the check itself throws and the command holds a deleter word', async () => {
    const handler = (await bindHook()).get('tool_call')!
    const flaky = (command: string): unknown => {
      let reads = 0
      return {
        toolName: 'bash',
        input: {
          get command(): string {
            if (reads++ === 0) throw new Error('boom')
            return command
          },
        },
      }
    }
    expect(handler(flaky('rm -rf build'))?.reason).toBe(UNPARSEABLE)
    expect(handler(flaky('ls'))).toBeUndefined()
  })

  it('ignores every tool but bash', async () => {
    const handler = (await bindHook()).get('tool_call')!
    expect(handler({ toolName: 'read', input: { command: 'rm -rf *' } })).toBeUndefined()
    expect(handler({ toolName: 'edit', input: { command: 'rm -rf .' } })).toBeUndefined()
  })

  it('returns nothing and does not throw on a malformed event', async () => {
    const handler = (await bindHook()).get('tool_call')!
    const throwing = {
      toolName: 'bash',
      get input(): never {
        throw new Error('boom')
      },
    }
    for (const event of [null, undefined, 'rm -rf *', {}, { toolName: 'bash' }, { toolName: 'bash', input: null }, bash(5), throwing]) {
      expect(() => handler(event)).not.toThrow()
      expect(handler(event)).toBeUndefined()
    }
  })
})

describe('refract-safe-delete source', () => {
  const source = installedSource

  it.each(['fetch', 'import', 'require', 'child_process', 'fs', 'setTimeout', 'setInterval', 'Deno', 'globalThis', 'WebSocket'])('never mentions %s', (word) => {
    expect(new RegExp(`\\b${word}\\b`).test(source)).toBe(false)
  })

  // The hook names the eval command as text it scans, so only a call or a dynamic-code constructor is forbidden.
  it.each([/\beval\s*\(/, /\bFunction\s*\(/, /\bBun\./])('never calls dynamic code or a runtime API: %s', (pattern) => {
    expect(source).not.toMatch(pattern)
  })

  it('never touches process', () => {
    expect(source).not.toMatch(/\bprocess\./)
  })

  it('opens with a header comment before the first statement', () => {
    const main = readFileSync(hookPath, 'utf8')
    expect(main.startsWith('/*')).toBe(true)
    expect(main.indexOf('*/')).toBeLessThan(main.indexOf('const '))
  })

  it('states its scope in the header, which becomes the Settings description', () => {
    const header = source.slice(0, source.indexOf('*/'))
    expect(header).toContain('find -delete')
    expect(header).toContain('not a sandbox')
    expect(header.length).toBeLessThan(600)
  })
})

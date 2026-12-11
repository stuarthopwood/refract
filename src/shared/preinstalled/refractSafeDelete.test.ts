import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const hooksDir = '../../../src-tauri/resources/preinstalled/hooks/'
const mainPath = fileURLToPath(new URL(`${hooksDir}refract-safe-delete.js`, import.meta.url))
const gitRulesPath = fileURLToPath(new URL(`${hooksDir}refract-safe-delete-git.js`, import.meta.url))
const readMain = (): string => readFileSync(mainPath, 'utf8')
const readGit = (): string => readFileSync(gitRulesPath, 'utf8')
// The installed hook is the main file followed by the git rules, in the order bundled.rs concatenates them.
const hookSource = (): string => readMain() + '\n' + readGit()

type Block = { block: true; reason: string }
type Handler = (event: unknown) => Block | undefined
type Pi = { on: (name: string, handler: Handler) => void }

async function bindHook(): Promise<Map<string, Handler>> {
  // The hook ships as a bundled resource outside src, so it is loaded as the single installed file omp loads.
  const url = `data:text/javascript;base64,${Buffer.from(hookSource()).toString('base64')}`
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
  ['find . \\-exec rm -rf . \\;', 'starts at "."', 'find'],
  ['rm -rf {\\},..}', 'target "{\\},..}"', 'rm'],
  ['rm -rf {a\\},..}', 'target "{a\\},..}"', 'rm'],
  ['rm -rf x{a\\},..}', 'target "x{a\\},..}"', 'rm'],
  ['rm -rf {\\{,..}', 'target "{\\{,..}"', 'rm'],
  ['rm -rf x{a\\{,..}', 'target "x{a\\{,..}"', 'rm'],
  ["rm -rf {a,'}',..}", 'target "{a,},..}"', 'rm'],
  ['rm -rf {a,"}",..}', 'target "{a,},..}"', 'rm'],
  ["rm -rf {a,'{',..}", 'target "{a,{,..}"', 'rm'],
  ['A+=1 rm -rf .', 'target "."', 'rm'],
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
  // A quoted star is still a wildcard to PowerShell, and a nested brace list must stay dynamic.
  ['rm -rf \'*\'', 'target "*"', 'rm'],
  ['rm -rf "*"', 'target "*"', 'rm'],
  ['cmd /c del "*"', 'target "*"', 'del'],
  ['pwsh -c "Remove-Item \'*\' -Recurse"', 'target "*"', 'remove-item'],
  ['powershell -c "Remove-Item \\"*\\""', 'target "*"', 'remove-item'],
  ['pwsh -c "Remove-Item -Path:\'*\'"', 'target "*"', 'remove-item'],
  ['rm -rf {{x},..}', 'target "{{x},..}"', 'rm'],
  ['rm -rf x{{a},..}', 'target "x{{a},..}"', 'rm'],
  ['rm -rf {a{b},.}', 'target "{a{b},.}"', 'rm'],
  // A backslash before a flag or inside an assignment is dropped by bash.
  ['find . \\-delete', 'starts at "."', 'find'],
  ['env A\\=1 rm -rf .', 'target "."', 'rm'],
  // A pwsh script block or a brace sequence must not hide the delete.
  ['pwsh -c "{ Remove-Item -Recurse * }"', 'target "*"', 'remove-item'],
  ['pwsh -c "{ echo a }; Remove-Item -Recurse ."', 'target "."', 'remove-item'],
  ['pwsh -c "if (1) { Remove-Item -Recurse . }"', 'target "."', 'remove-item'],
  ['rm -rf {a..b}', 'target "{a..b}"', 'rm'],
]

const ALLOWED = [
  'rm -rf node_modules',
  'rm -rf \\{a,b\\}',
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
  'rm -rf ./foo/{bar}',
  'rm -rf {a\\\\},b}',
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
  'pwsh -c "{ Remove-Item -Recurse build }"',
  'pwsh -c "{ echo a }; Remove-Item -Recurse build"',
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

  // Each -exec re-scans its tail, so only the shared work budget keeps a deep chain finite: past it the hook blocks on the verdict.
  it('blocks find -exec chains that spend the work budget and still runs a shallow one', async () => {
    const handler = (await bindHook()).get('tool_call')!
    const chain = (levels: number, tail: string) => `${'find . -exec '.repeat(levels)}${tail}`
    expect(handler(bash(chain(3, 'git status')))).toBeUndefined()
    for (const levels of [18, 22, 40]) {
      const result = handler(bash(chain(levels, 'git status')))
      expect(result?.block).toBe(true)
      expect(result?.reason).toContain(UNREADABLE_TEXT)
    }
    for (const levels of [3, 30]) {
      const result = handler(bash(chain(levels, 'git clean -fd')))
      expect(result?.block).toBe(true)
      expect(result?.reason).toContain(CLEAN)
    }
  }, 5000)

  // A budget or nesting cap that runs out leaves the walker unable to vouch for text it never reached, so the verdict is a block even with no git or deleter word in sight.
  const hidden = 'echo $(A=g;A=${A}it;B=cle;B=${B}an;$A $B -fd)'
  it.each([
    ['a 40-level find -exec chain', `${'find . -exec '.repeat(40)}echo x \\; ; ${hidden}`],
    ['a 40-level find -exec sh -c chain', `${'find . -exec '.repeat(40)}sh -c 'echo x' \\; ; ${hidden}`],
    ['a 45-deep substitution nest with 30 KB of padding', `${'$('.repeat(45)}echo ${'a'.repeat(30_000)}${')'.repeat(45)}`],
  ])('blocks unconditionally when the scan budget runs out in %s', async (_name, command) => {
    const result = (await bindHook()).get('tool_call')!(bash(command))
    expect(result?.block).toBe(true)
    expect(result?.reason).toBe(UNPARSEABLE)
  }, 5000)

  it('still allows a modest find -exec chain and substitution nest', async () => {
    const handler = (await bindHook()).get('tool_call')!
    expect(handler(bash(`${'find . -exec '.repeat(3)}git status`))).toBeUndefined()
    expect(handler(bash(`${'$(echo '.repeat(10)}x${')'.repeat(10)}`))).toBeUndefined()
  })

  // An unterminated -ok re-scans the whole tail at each one, so the scan is charged to the work budget even when the command is a deleter.
  it('blocks 90 KB of unterminated find -ok rm on the work budget', async () => {
    const command = `find . -name x${' -ok rm'.repeat(13_000)}`
    expect(command.length).toBeGreaterThan(90_000)
    expect(command.length).toBeLessThan(100_000)
    const result = (await bindHook()).get('tool_call')!(bash(command))
    expect(result?.block).toBe(true)
    expect(result?.reason).toBe(UNPARSEABLE)
  }, 10_000)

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

const APPROVAL = 'ask the user to approve that exact command'
const SPLIT_TEXT = 'split it into simpler commands'
const UNREADABLE_TEXT = 'this git command cannot be read safely'

// [command, text the reason must name, or null when the command word cannot be read]
type GitRow = [command: string, name: string | null]

async function verdict(command: string): Promise<Block | undefined> {
  return (await bindHook()).get('tool_call')!(bash(command))
}

function expectApprovalRoute(result: Block | undefined, name: string | null): void {
  expect(result?.block).toBe(true)
  expect(result?.reason.startsWith('Not run: ')).toBe(true)
  expect(result?.reason).toContain(APPROVAL)
  expect(result?.reason).not.toContain(SPLIT_TEXT)
  if (name !== null) expect(result?.reason).toContain(name)
  else expect(result?.reason).toContain(UNREADABLE_TEXT)
}

const CLEAN = 'git clean'
const RESET_HARD = 'git reset --hard'
const RESET_MERGE = 'git reset --merge'
const CHECKOUT = 'git checkout'
const RESTORE = 'git restore'
const BRANCH_D = 'git branch -D'
const WORKTREE_F = 'git worktree remove -f'

// Discard commands with cluster and abbreviation forms.
const GIT_BLOCKED: GitRow[] = [
  ['git clean -fd', CLEAN],
  ['git clean -f', CLEAN],
  ['git clean --force', CLEAN],
  ['git clean -xdf', CLEAN],
  ['git clean -fdx', CLEAN],
  ['git clean', CLEAN],
  ['git -c clean.requireForce=false clean', CLEAN],
  ['git clean -fen', CLEAN],
  ['git clean -f -e -n', CLEAN],
  ['git clean -fd --dry-run --no-dry-run', CLEAN],
  ['git clean --dry -f', CLEAN],
  ['git clean -f -n --no-dry', CLEAN],
  ['git clean -f --foo', CLEAN],
  ['git reset --hard', RESET_HARD],
  ['git reset --hard HEAD~1', RESET_HARD],
  ['git reset HEAD~1 --hard', RESET_HARD],
  ['git reset --hard=x', RESET_HARD],
  ['git reset --har', RESET_HARD],
  ['git reset --mer', RESET_MERGE],
  ['git reset --merge', RESET_MERGE],
  ['git reset --merge HEAD~1', RESET_MERGE],
  ['git reset $(echo --hard)', 'git reset'],
  ['git checkout .', CHECKOUT],
  ['git checkout ./', CHECKOUT],
  ['git checkout ..', CHECKOUT],
  ['git checkout -- .', CHECKOUT],
  ['git checkout -- ..\\', CHECKOUT],
  ['git checkout main -- .', CHECKOUT],
  ['git checkout HEAD -- .', CHECKOUT],
  ['git checkout HEAD .', CHECKOUT],
  ['git checkout main :/', CHECKOUT],
  ['git checkout :/', CHECKOUT],
  ["git checkout ':(top)'", CHECKOUT],
  ["git checkout '*'", CHECKOUT],
  ['git checkout $X', CHECKOUT],
  ['git checkout "$BR"', CHECKOUT],
  ['git checkout -f', CHECKOUT],
  ['git checkout -qf main', CHECKOUT],
  ['git checkout --forc main', CHECKOUT],
  ['git checkout --foo main', CHECKOUT],
  ['git checkout -p', CHECKOUT],
  ['git checkout -- src/..', CHECKOUT],
  ['git restore .', RESTORE],
  ['git restore .\\', RESTORE],
  ['git restore', RESTORE],
  ['git restore :/', RESTORE],
  ['git restore :(glob)x', RESTORE],
  ['git restore src/..', RESTORE],
  ['git restore src\\..', RESTORE],
  ['git restore sub/.', RESTORE],
  ['git restore sub/./', RESTORE],
  ['git restore src/$X', RESTORE],
  ['git restore -p', RESTORE],
  ['git restore --patch', RESTORE],
  ['git restore --staged -p .', RESTORE],
  ['git restore --source=HEAD~1 .', RESTORE],
  ['git restore --source=HEAD~1', RESTORE],
  ['git restore --worktree .', RESTORE],
  ['git restore -W .', RESTORE],
  ['git restore --staged --worktree .', RESTORE],
  ['git restore -S -W .', RESTORE],
  ['git restore -SW .', RESTORE],
  ['git restore -WS .', RESTORE],
  ['git restore --staged --w .', RESTORE],
  ['git restore --staged -x .', RESTORE],
  ["git restore 'src/*'", RESTORE],
  ['git restore --pathspec-from-file=list.txt', RESTORE],
  ['git worktree remove -f x', WORKTREE_F],
  ['git worktree remove --force x', WORKTREE_F],
  ['git worktree remove --forc x', WORKTREE_F],
  ['git worktree remove -ff x', WORKTREE_F],
  ['git worktree remove -qf x', WORKTREE_F],
  ['git worktree rem -f x', 'git worktree'],
  ['git worktree remove $X', 'git worktree'],
  ['git branch -D x', BRANCH_D],
  ['git branch -df x', BRANCH_D],
  ['git branch -fd x', BRANCH_D],
  ['git branch -Df x', BRANCH_D],
  ['git branch --delete --force x', BRANCH_D],
  ['git branch --delet --forc x', BRANCH_D],
  ['git branch -d -f x', BRANCH_D],
  ['git branch $F x', 'git branch'],
  // Global options are skipped, with their values, before the subcommand is read.
  ['git -C sub clean -fd', CLEAN],
  ['git -c core.x=1 reset --hard', RESET_HARD],
  ['git --git-dir=d --work-tree=w checkout .', CHECKOUT],
  ['git --git-dir d --work-tree w checkout .', CHECKOUT],
  ['git --namespace n --no-optional-locks --literal-pathspecs reset --hard', RESET_HARD],
  ['git --no-pager -P restore .', RESTORE],
  ['git -p reset --hard', RESET_HARD],
  ['git --paginate reset --hard', RESET_HARD],
  ['git --exec-path=p reset --hard', RESET_HARD],
  ['git --bare reset --hard', RESET_HARD],
  // Whole-tree spellings through checkout and restore.
  ['git checkout ~', CHECKOUT],
  ['git checkout C:/', CHECKOUT],
  ['git checkout /c', CHECKOUT],
  ['git checkout /mnt/c', CHECKOUT],
  ['git checkout -- /mnt/c', CHECKOUT],
  ['git restore ~', RESTORE],
  ['git restore C:/', RESTORE],
  ['git restore /c', RESTORE],
  ['git restore /mnt/c', RESTORE],
  ['git restore -- /c', RESTORE],
  // An unquoted brace list is a variable-like expansion; a short -s is not the staged-only -S.
  ['git checkout a{b,c}', CHECKOUT],
  ['git restore -s HEAD~1 .', RESTORE],
  ['git restore --staged $X', RESTORE],
  ['git reset src/*', 'git reset'],
  ["git reset 'src/*'", 'git reset'],
  ['git clean $X', CLEAN],
  ['git clean -- x', CLEAN],
  ['git worktree $A x', 'git worktree'],
  ['git submodule foreach --recursive \'git clean -fd\'', CLEAN],
  ['find . -exec git clean -fd +', CLEAN],
  ['find . -exec git clean -fd', CLEAN],
  ['find . -exec sudo git clean -fd \\;', CLEAN],
]

const GIT_ALLOWED = [
  'git clean -n',
  'git clean -fdn',
  'git clean -nd',
  'git clean --dry-run -fd',
  'git reset',
  'git reset --soft HEAD~1',
  'git reset --mixed',
  'git reset --keep x',
  'git reset src/a.ts',
  'git checkout',
  'git checkout -q',
  'git checkout main',
  'git checkout HEAD~1',
  'git checkout origin/main',
  'git checkout -',
  'git checkout @{-1}',
  'git checkout -b x',
  'git checkout -b "feature/$ID"',
  'git checkout -- a.ts',
  'git checkout -- src/a.ts',
  'git checkout -- src/',
  'git restore a.ts',
  'git restore src/a.ts',
  'git restore src',
  'git restore -W a.ts',
  'git restore -W src/a.ts',
  'git restore --worktree src/a.ts',
  'git restore --staged x',
  'git restore --staged .',
  'git restore -S .',
  'git branch -d x',
  "git branch --list 'feat/*'",
  'git checkout HEAD@{1}',
  'git -c user.name="$N" status',
  'git worktree remove x',
  'git worktree add ../wt-$N b',
  'git status',
  'git diff',
  'git log --oneline',
  'git commit -m "git clean -fd"',
  'echo "git reset --hard"',
  'echo git reset --hard',
  'cat <<EOF\ngit clean -fd\nEOF',
  'git push',
  '$G status',
  'git -C sub status',
  'git --version',
  'git --help',
  'xargs -I{} git restore a.ts',
  'echo x | xargs git status',
  'find . -exec git status \\;',
  'echo $IFS',
  'echo ${IFS}',
  'find . -exec find . -exec git status \\; \\;',
  'find . -exec git status {} \\;',
  'find . -exec echo {} \\;',
  'git commit -m "$MSG"',
  'echo ${HOME}',
  'git checkout -B "$X"',
  'git checkout --orphan "$X"',
  "git checkout 'a{b,c}'",
  'git restore -s "$REV" a.ts',
  'git restore --source "$REV" a.ts',
  'git restore -S -s "$REV" .',
  'git clean -n -- $X',
  'git submodule foreach',
  "git submodule foreach 'git status'",
  "git submodule foreach 'git clean -n'",
  'sudo git clean -n',
  "bash -c 'git checkout main'",
  'find . -exec git status {} +',
  'xargs -I@ git restore a.ts',
  'C:\\Program Files\\Tool\\tool.exe clean -fd',
  'git commit -m "fix {a,b}"',
  'git-clean -n',
  'git-lfs pull',
  'git -c us\\er.name=x status',
  'git branch {a\\\\},-D} x',
]

// Fail closed: the command word or an option cannot be read, so no command name can be shown.
const GIT_UNREADABLE: GitRow[] = [
  ["git -c alias.x='!rm -rf .' x", null],
  ['git -c ALIAS.x=y x', null],
  ['git -c help.autocorrect=1 x', null],
  ['GIT_CONFIG_COUNT=1 git status', null],
  ['GIT_CONFIG_KEY_0=alias.x git status', null],
  ['GIT_CONFIG_PARAMETERS=x git status', null],
  ['git --unknown-option status', null],
  ['git $SUB status', null],
  ['git $(echo reset) --hard', null],
  ['$G reset --hard', null],
  ['$G $S --hard', null],
  ['{git,clean,-fd}', null],
  ['{git,clean} -fd', null],
  ['g{i,}t clean -fd', null],
  ['gi*t clean -fd', null],
  ['C:\\Program Files\\Git\\cmd\\git.exe clean -fd', CLEAN],
  ['g\\it clean -fd', CLEAN],
  ['git $x "unclosed', null],
  ['git -c alias.x=y x "unclosed', null],
  ['git -c', null],
  ['git -c $K=v status', null],
  ['git -$X status', null],
  ['git c* -fd', null],
  ['git_config_count=1 git status', null],
  ['$(which git) clean -fd', null],
]

// Every token is read as written and with backslashes dropped, and brace tokens count as variables.
const BACKSLASH_AND_BRACE_FORMS: GitRow[] = [
  ['git c\\lean -fd', CLEAN],
  ['git re\\set --hard', 'git reset'],
  ['git check\\out .', CHECKOUT],
  ['git reset --ha\\rd', 'git reset'],
  ['s\\udo git clean -fd', CLEAN],
  ["b\\ash -c 'git clean -fd'", CLEAN],
  ['git branch {-D,x} y', 'git branch'],
  ['git branch {-D,-d} x', 'git branch'],
  ['git worktree {remove,x} -f p', 'git worktree'],
  ['git reset --har{d..d}', 'git reset'],
  ['git branch --delet{e..e} --forc{e..e} x', 'git branch'],
  ['git worktree remove --forc{e..e} x', 'git worktree'],
  ['git branch -$F x', 'git branch'],
  ['git branch -d$F x', 'git branch'],
  ['git branch {a\\},-D} x', 'git branch'],
  ['git branch {a\\},--force} -d x', 'git branch'],
  ['git worktree {a\\},remove} p', 'git worktree'],
  ['git reset {a\\},--hard}', 'git reset'],
  ['git branch {\\{,-D} x', 'git branch'],
  ["git branch {x,'}',-D} y", 'git branch'],
  ["git checkout -- {a,'}',.}", 'git checkout'],
]

// Nested braces, per-token backslashes, a dynamic -c key, cmd variables, an escaped env assignment and a dashed git binary.
const ESCAPES: GitRow[] = [
  ['git {{x},clean} -fd', null],
  ['git reset {{x},--hard}', 'git reset'],
  ['git branch {{x},-D} y', 'git branch'],
  ['git worktree remove {{x},-f} y', 'git worktree'],
  ['git checkout -- {{x},.}', CHECKOUT],
  ['git checkout {HEAD@{0},.}', CHECKOUT],
  ['git check\\out src\\..', CHECKOUT],
  ['git res\\tore .\\..', RESTORE],
  ['find . \\-exec git clean -fd \\;', CLEAN],
  ['git -c `echo alias.x`=\'!rm -rf .\' x', null],
  ["git -c {alias.x,color.ui}='!rm -rf .' x", null],
  ['cmd /c git restore %CD%', RESTORE],
  ['cmd /c git reset %F%', 'git reset'],
  ['cmd /c git %S%', null],
  ['cmd /c %G% clean -fd', null],
  ['env A\\=1 git clean -fd', CLEAN],
  ['GIT_CONFIG\\_COUNT=1 git status', null],
  ['git-clean -fd', CLEAN],
  ['g\\it-clean -fd', CLEAN],
  ['git-cl\\ean -fd', CLEAN],
  ['/mingw64/libexec/git-core/git-clean -fd', CLEAN],
  ['git-reset --hard', RESET_HARD],
  ['A+=1 git clean -fd', CLEAN],
  ['A[0]=1 git clean -fd', CLEAN],
  ['sudo git-clean -fd', CLEAN],
  ['find . -exec git-clean -fd \\;', CLEAN],
  ['find . -exec git-clean -fd {} +', CLEAN],
  ['find . -exec sudo git-reset --hard \\;', RESET_HARD],
  ['find . -ok git-clean -fd \\;', CLEAN],
  ['find . -execdir git-branch -D x \\;', BRANCH_D],
]

// A command word that is a variable or a quote trick, an IFS-split git, and find handing the command to a shell.
const DYNAMIC_FORMS: GitRow[] = [
  ["find . -exec $'git' clean -fd \\;", null],
  ["find . -exec $'git-clean' -fd \\;", null],
  ["find . -exec g$'i't clean -fd \\;", null],
  ['find . -exec ${X}git-clean -fd \\;', null],
  ['git${IFS}clean${IFS}-fd', null],
  ['git$IFS$9clean$IFS$9-fd', null],
  ['git${IFS}checkout${IFS}.', null],
  ['git${IFS}reset${IFS}--hard', null],
  ['git"clean"${IFS}-fd', null],
  ['git$IFS"clean"$IFS-fd', null],
  ['${G}${IFS}clean -fd', null],
  ['$G$IFS$9clean -fd', null],
  ['$(echo git)${IFS}clean -fd', null],
  ['find . -exec ${G}${IFS}clean -fd \\;', null],
  ['git$clean -fd', null],
  ["find . -exec sh -c 'git clean -fd' \\;", CLEAN],
  ["find . -exec bash -c 'git clean -fd' _ {} \\;", CLEAN],
  ["find . -exec env sh -c 'git clean -fd' \\;", CLEAN],
  ["find . -exec env -S 'git clean -fd' \\;", CLEAN],
  ['find . -exec eval git clean -fd \\;', CLEAN],
]

// Under xargs or find -exec without a replace token the input is appended.
const APPENDED_INPUT: GitRow[] = [
  ['git ls-files -m | xargs git checkout --', CHECKOUT],
  ['echo . | xargs git restore', RESTORE],
  ['echo . | xargs git restore a.ts', RESTORE],
  ['xargs -I{} git restore {}', RESTORE],
  ['echo --hard | xargs git reset', 'git reset'],
  ['echo -D | xargs git branch x', 'git branch'],
  ['echo -f | xargs git worktree remove x', 'git worktree'],
  ['find . -exec git clean -fd \\;', CLEAN],
  ['find . -exec git reset \\;', 'git reset'],
  ['echo "clean -fd" | xargs git', null],
  ["printf 'reset\\n--hard\\n' | xargs git", null],
  ['echo clean -fd | xargs git -C .', null],
  ['echo clean -fd | xargs env git', null],
  ['find . -exec git \\;', null],
]

// One discard per command the spec lists, then placed behind every wrapper the walker unwraps.
const DISCARDS: GitRow[] = [
  ['git clean -fd', CLEAN],
  ['git reset --hard', RESET_HARD],
  ['git checkout .', CHECKOUT],
  ['git branch -D x', BRANCH_D],
  ['git worktree remove -f x', WORKTREE_F],
]

const WRAPPERS: Array<[string, (command: string) => string]> = [
  ['sudo', (c) => `sudo ${c}`],
  ['env', (c) => `env X=1 ${c}`],
  ['an assignment prefix', (c) => `X=1 ${c}`],
  ['timeout', (c) => `timeout 5 ${c}`],
  ['command', (c) => `command ${c}`],
  ['nohup', (c) => `nohup ${c}`],
  ['exec -a x', (c) => `exec -a x ${c}`],
  ['xargs', (c) => `echo x | xargs ${c}`],
  ['&&', (c) => `echo a && ${c}`],
  [';', (c) => `echo a; ${c}`],
  ['a pipe', (c) => `echo a | ${c}`],
  ['git -C', (c) => c.replace(/^git /, 'git -C sub ')],
  ['git -c', (c) => c.replace(/^git /, 'git -c core.x=1 ')],
  ['bash -c', (c) => `bash -c '${c}'`],
  ['sh -c', (c) => `sh -c '${c}'`],
  ['pwsh -Command', (c) => `pwsh -Command "${c}"`],
  ['pwsh braces', (c) => `pwsh -Command "{ ${c} }"`],
  ['iex', (c) => `iex "${c}"`],
  ['Invoke-Expression', (c) => `Invoke-Expression "${c}"`],
  ['cmd /c', (c) => `cmd /c ${c}`],
  ['eval', (c) => `eval ${c}`],
  ['eval quoted', (c) => `eval "${c}"`],
  ['git submodule foreach', (c) => `git submodule foreach '${c}'`],
  ['find -exec', (c) => `find . -exec ${c} {} \\;`],
  ['find -execdir', (c) => `find . -execdir ${c} {} \\;`],
  ['find -ok', (c) => `find . -ok ${c} {} \\;`],
  ['find -okdir', (c) => `find . -okdir ${c} {} \\;`],
  ['find -name -exec', (c) => `find . -name x.ts -exec ${c} {} \\;`],
  ['a $() span', (c) => `echo $(${c})`],
  ['a backtick span', (c) => `echo \`${c}\``],
  ['a heredoc fed to bash', (c) => `bash <<'EOF'\n${c}\nEOF`],
  ['three nested shells', (c) => nest(c, 3)],
]

const BACKSLASH_WRAPPERS: Array<[string, (command: string) => string]> = [
  ['nothing', (c) => c],
  ['sudo', (c) => `sudo ${c}`],
  ['bash -c', (c) => `bash -c '${c.replace(/'/g, "'\\''")}'`],
  ['xargs', (c) => `echo x | xargs ${c}`],
]

// [command, name the reason must show, target the reason must show]
const DELETERS: Array<[string, string, string | null]> = [
  ['r\\m -rf .', 'rm', 'target "."'],
  ['{rm,-rf,.}', 'rm', null],
  ['{-delete,x} .', 'find', null],
  ['exec -a x rm -rf /x', 'rm', 'target "/x"'],
  ['iex "rm -rf ."', 'rm', 'target "."'],
  ['Invoke-Expression "rm -rf ."', 'rm', 'target "."'],
]

describe('refract-safe-delete git rules', () => {
  it.each(GIT_BLOCKED)('blocks %j with the approval route', async (command, name) => {
    expectApprovalRoute(await verdict(command), name)
  })

  it.each(GIT_ALLOWED)('allows %j', async (command) => {
    expect(await verdict(command)).toBeUndefined()
  })

  it.each(GIT_UNREADABLE)('fails closed on %j with the approval route', async (command, name) => {
    expectApprovalRoute(await verdict(command), name)
  })

  it.each(BACKSLASH_AND_BRACE_FORMS)('blocks the backslash or brace form %j', async (command, name) => {
    expectApprovalRoute(await verdict(command), name)
  })

  it.each(ESCAPES)('blocks %j with the approval route', async (command, name) => {
    expectApprovalRoute(await verdict(command), name)
  })

  it.each(DYNAMIC_FORMS)('blocks %j with the approval route', async (command, name) => {
    expectApprovalRoute(await verdict(command), name)
  })

  it.each(BACKSLASH_AND_BRACE_FORMS.flatMap(([c, name]) => BACKSLASH_WRAPPERS.map(([w, wrap]) => [w, wrap(c), name] as const)))(
    'blocks the backslash or brace form behind %s: %j',
    async (_wrapper, command, name) => {
      expectApprovalRoute(await verdict(command), name)
    },
  )

  it.each(APPENDED_INPUT)('blocks %j because the appended input can be an option or a pathspec', async (command, name) => {
    expectApprovalRoute(await verdict(command), name)
  })

  it.each(DISCARDS.flatMap(([c, name]) => WRAPPERS.map(([w, wrap]) => [w, wrap(c), name] as const)))(
    'blocks a discard behind %s: %j',
    async (_wrapper, command, name) => {
      expectApprovalRoute(await verdict(command), name)
    },
  )

  it.each(DELETERS)('blocks the deleter %j', async (command, name, target) => {
    const result = await verdict(command)
    expect(result?.block).toBe(true)
    expect(result?.reason.startsWith('Not run: ')).toBe(true)
    expect(result?.reason).toContain(`\`${name}\``)
    if (target !== null) expect(result?.reason).toContain(target)
  })

  it('blocks a git discard when the check itself throws, and still lets plain text through', async () => {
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
    expectApprovalRoute(handler(flaky('git clean -fd')) as Block | undefined, null)
    expectApprovalRoute(handler(flaky('git reset --hard')) as Block | undefined, null)
    expect(handler(flaky('ls'))).toBeUndefined()
  })

  it('blocks input over 100 KB that holds a git discard word and lets the same size of plain text run', async () => {
    const filler = 'a'.repeat(100_001)
    expectApprovalRoute(await verdict(`echo ${filler}; git clean -fd`), null)
    expectApprovalRoute(await verdict(`echo ${filler}; gi''t clean -fd`), null)
    expect(await verdict(`echo ${filler}`)).toBeUndefined()
  })

  it('installs the main file, a newline, then the git rules file, in that order', () => {
    const bundled = readFileSync(fileURLToPath(new URL('../../../src-tauri/src/preinstalled/bundled.rs', import.meta.url)), 'utf8')
    expect(bundled).toMatch(/include_str!\("[^"]*\/refract-safe-delete\.js"\),\s*"\\n",\s*include_str!\("[^"]*\/refract-safe-delete-git\.js"\)/)
  })

  it('names the approval route for oversized text that mentions git and the parse failure for text that does not', async () => {
    const filler = 'a'.repeat(100_001)
    expectApprovalRoute(await verdict(`echo ${filler}; git status`), null)
    expect((await verdict(`echo ${filler}; reset`))?.reason).toBe(UNPARSEABLE)
  })
})

describe.each([
  ['the installed hook', hookSource],
  ['the main file', readMain],
  ['the git rules file', readGit],
])('refract-safe-delete source: %s', (_name, load) => {
  it.each(['fetch', 'import', 'require', 'child_process', 'fs', 'setTimeout', 'setInterval', 'Deno', 'globalThis', 'WebSocket'])('never mentions %s', (word) => {
    expect(new RegExp(`\\b${word}\\b`).test(load())).toBe(false)
  })

  // The hook names the eval command as text it scans, so only a call or a dynamic-code constructor is forbidden.
  it.each([/\beval\s*\(/, /\bFunction\s*\(/, /\bBun\./])('never calls dynamic code or a runtime API: %s', (pattern) => {
    expect(load()).not.toMatch(pattern)
  })

  it('never touches process', () => {
    expect(load()).not.toMatch(/\bprocess\./)
  })
})

describe('refract-safe-delete installed header', () => {
  it('opens with a header comment before the first statement', () => {
    const source = hookSource()
    expect(source.startsWith('/*')).toBe(true)
    expect(source.indexOf('*/')).toBeLessThan(source.indexOf('const '))
  })

  it('states its scope in the header, which becomes the Settings description', () => {
    const source = hookSource()
    const header = source.slice(0, source.indexOf('*/'))
    expect(header).toContain('find -delete')
    expect(header).toContain('not a sandbox')
    expect(header.length).toBeLessThan(600)
  })

  it('keeps the git rules file free of a leading block comment, so the header stays first and unique', () => {
    expect(readGit().trimStart().startsWith('/*')).toBe(false)
    expect(hookSource().split('/*').length - 1).toBe(readMain().split('/*').length - 1)
  })

  // check:file-size and check:comment-density do not scan src-tauri/resources.
  it.each([
    ['the main file', readMain],
    ['the git rules file', readGit],
  ])('keeps %s within 600 lines and its comment blocks within 6 lines', (_name, read) => {
    const source = read()
    expect(source.split('\n').length).toBeLessThanOrEqual(600)
    const longestLineRun = Math.max(0, ...source.split(/^(?!\s*\/\/)/m).map((run) => (run.match(/^\s*\/\//gm) ?? []).length))
    expect(longestLineRun).toBeLessThanOrEqual(6)
    for (const block of source.match(/\/\*[\s\S]*?\*\//g) ?? []) expect(block.split('\n').length).toBeLessThanOrEqual(6)
  })
})

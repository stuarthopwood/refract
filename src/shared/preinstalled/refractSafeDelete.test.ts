import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const hookPath = fileURLToPath(new URL('../../../src-tauri/resources/preinstalled/hooks/refract-safe-delete.js', import.meta.url))

type Block = { block: true; reason: string }
type Handler = (event: unknown) => Block | undefined
type Pi = { on: (name: string, handler: Handler) => void }

async function bindHook(): Promise<Map<string, Handler>> {
  // The hook ships as a bundled resource outside src, so it is loaded by path, as omp loads it.
  const mod = (await import(/* @vite-ignore */ hookPath)) as { default: (pi: Pi) => void }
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
  ['rm -rf "$TARGET"', 'variable or substitution', 'rm'],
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
]

// Wraps a command in `bash -c '...'` the given number of times.
const nest = (command: string, levels: number): string =>
  levels === 0 ? command : nest(`bash -c '${command.replace(/'/g, "'\\''")}'`, levels - 1)

const EXAMPLE = '`rm -r <path-to-folder>`'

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

  it('blocks a shell nested past the depth cap and allows one within it', async () => {
    const handler = (await bindHook()).get('tool_call')!
    expect(handler(bash(nest('rm -rf build', 3)))).toBeUndefined()
    expect(handler(bash(nest('rm -rf *', 3)))?.reason).toContain('target "*"')
    const deep = handler(bash(nest('ls', 4)))
    expect(deep?.block).toBe(true)
    expect(deep?.reason).toContain('Not run: `bash` nests shell commands too deeply')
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
  const source = readFileSync(hookPath, 'utf8')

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
    expect(source.startsWith('/*')).toBe(true)
    expect(source.indexOf('*/')).toBeLessThan(source.indexOf('const '))
  })

  it('states its scope in the header, which becomes the Settings description', () => {
    const header = source.slice(0, source.indexOf('*/'))
    expect(header).toContain('find -delete')
    expect(header).toContain('not a sandbox')
    expect(header.length).toBeLessThan(600)
  })
})

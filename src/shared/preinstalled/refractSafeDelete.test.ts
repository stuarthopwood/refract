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

const BLOCKED: Array<[string, string]> = [
  ['rm -rf C:', 'target "C:"'],
  ['rm -rf .', 'target "."'],
  ['rm -rf ..', 'target ".."'],
  ['rm -rf ~', 'target "~"'],
  ['rm -rf *', 'target "*"'],
  ['rm', 'no target'],
  ['Remove-Item -Recurse -Force C:\\', 'target "C:\\"'],
  ['Remove-Item -Path .', 'target "."'],
  ['Remove-Item -LiteralPath:..', 'target ".."'],
  ['npx rimraf .', '`rimraf`'],
  ['echo hi && rm -rf *', 'target "*"'],
  ['rm -rf dist/*', 'target "dist/*"'],
  ['rm -rf C:/', 'target "C:/"'],
  ['rm -rf ./', 'target "./"'],
  ['rm -rf ../..', 'target "../.."'],
  ['rm -rf /', 'target "/"'],
  ["rm -rf '.'", 'target "."'],
  ['rm -rf ""', 'an empty path'],
  ['rm -rf -- *', 'target "*"'],
  ['rm -rf build ..', 'target ".."'],
  ['rm -rf $HOME', 'variable or substitution'],
  ['rm -rf "$TARGET"', 'variable or substitution'],
  ['rm -rf "$(pwd)"', 'variable or substitution'],
  ['rm -rf `pwd`', 'variable or substitution'],
  ['echo a; rm -rf .', 'target "."'],
  ['false || rm -rf *', 'target "*"'],
  ['cat list | rm -rf .', 'target "."'],
  ['echo a\nrm -rf ..', 'target ".."'],
  ['sudo rm -rf /', 'target "/"'],
  ['bash -c "rm -rf *"', 'target "*"'],
  ['(rm -rf .)', 'target "."'],
  ['echo $(rm -rf *)', 'target "*"'],
  ['del /s /q *.*', '`del`'],
  ['rd /s /q C:\\', 'target "C:\\"'],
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
]

describe('refract-safe-delete hook', () => {
  it('binds only tool_call', async () => {
    expect([...(await bindHook()).keys()]).toEqual(['tool_call'])
  })

  it.each(BLOCKED)('blocks %j', async (command, mention) => {
    const handler = (await bindHook()).get('tool_call')!
    const result = handler(bash(command))
    expect(result?.block).toBe(true)
    expect(result?.reason).toContain('refract-safe-delete')
    expect(result?.reason).toContain('Name the exact file or folder')
    expect(result?.reason).toContain(mention)
  })

  it.each(ALLOWED)('allows %j', async (command) => {
    const handler = (await bindHook()).get('tool_call')!
    expect(handler(bash(command))).toBeUndefined()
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

  it.each(['fetch', 'import', 'require', 'child_process', 'fs', 'setTimeout', 'setInterval', 'eval'])('never mentions %s', (word) => {
    expect(new RegExp(`\\b${word}\\b`).test(source)).toBe(false)
  })

  it('never touches process', () => {
    expect(source).not.toMatch(/\bprocess\./)
  })

  it('opens with a header comment before the first statement', () => {
    expect(source.startsWith('/*')).toBe(true)
    expect(source.indexOf('*/')).toBeLessThan(source.indexOf('const '))
  })
})

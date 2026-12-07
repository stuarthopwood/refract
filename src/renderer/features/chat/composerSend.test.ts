import { describe, expect, it, vi, type Mock } from 'vitest'
import { composerFor, registerComposer, sendFromComposer, type ComposerHandle } from './composerSend'

function handle(): ComposerHandle & { send: Mock } {
  return { send: vi.fn(async () => {}), selection: () => ({ start: 0, end: 0 }), restoreCaret: vi.fn() }
}

describe('Given the composer send registry', () => {
  it('When a composer is mounted, Then sendFromComposer runs its send with the override text', async () => {
    const composer = handle()
    const dispose = registerComposer('s1', composer)
    expect(await sendFromComposer('s1', 'hello')).toBe(true)
    expect(composer.send).toHaveBeenCalledWith('hello')
    dispose()
  })

  it('When no composer is mounted, Then it reports false and sends nothing', async () => {
    expect(await sendFromComposer('absent')).toBe(false)
  })

  it('When an older registration is disposed after a newer one, Then the newer one stays', () => {
    const older = handle()
    const newer = handle()
    const disposeOlder = registerComposer('s2', older)
    const disposeNewer = registerComposer('s2', newer)
    disposeOlder()
    expect(composerFor('s2')).toBe(newer)
    disposeNewer()
    expect(composerFor('s2')).toBeUndefined()
  })
})

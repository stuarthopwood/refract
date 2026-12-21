import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import type { AvatarApi, AvatarManifestView, AvatarStateEvent } from '../../../shared/ipc-avatar'
import type { Result } from '../../../shared/ipc'
import { createCharacterStateSource, fetchManifest, useCharacterState } from './useCharacterState'
import type { CharacterState } from './useCharacterState'
import { validManifest } from './manifest.fixture.spec'
import { renderHook, resetHookHost } from './hookHost.test-utils'

// No jsdom: the hook runs through the shared host, which keeps state between renders and runs effects inline.
// vi.mock factories are hoisted above static imports, so the host can only be reached by a dynamic import here.
vi.mock('react', async () => (await import('./hookHost.test-utils')).reactHooks)

const SESSION = 'personal-1'

const ok = <T>(value: T): Result<T> => ({ ok: true, value })

function event(over: Partial<AvatarStateEvent> = {}): AvatarStateEvent {
  return { agentId: SESSION, emotion: 'working', restEmotion: 'working', frameKey: 'working', seq: 1, ...over }
}

class FakeBridge {
  handler: ((e: AvatarStateEvent) => void) | null = null
  unsubscribed = 0
  manifest: Promise<Result<AvatarManifestView>> = Promise.resolve(ok(validManifest()))
  state: Promise<Result<AvatarStateEvent | null>> = Promise.resolve(ok(null))
  calls: string[] = []

  api: AvatarApi = {
    getCharacters: () => Promise.resolve(ok({ defaultCharacterId: 'bot-1', characters: [{ id: 'bot-1', name: 'Bolt', shortName: 'Bolt', source: 'bundled' as const }], rejected: [] })),
    getFrame: () => Promise.resolve(ok({ dataUrl: 'data:image/png;base64,AAAA' })),
    showCharactersFolder: () => Promise.resolve(ok(null)),
    importPack: () => Promise.resolve(ok(null)),
    getManifest: () => {
      this.calls.push('getManifest')
      return this.manifest
    },
    getState: (id) => {
      this.calls.push(`getState:${id}`)
      return this.state
    },
    userActive: () => Promise.resolve(ok(null)),
    onState: (handler) => {
      this.calls.push('onState')
      this.handler = handler
      return () => {
        this.unsubscribed++
        this.handler = null
      }
    }
  }

  emit(e: AvatarStateEvent): void {
    this.handler?.(e)
  }
}

// The web tsconfig lib predates Promise.withResolvers, so the executor form is the only one that type-checks.
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

function start(bridge: FakeBridge, characterId?: string): { states: Array<CharacterState | null>; stop: () => void; refreshManifest: (id: string | undefined) => void } {
  const states: Array<CharacterState | null> = []
  const source = createCharacterStateSource(bridge.api, SESSION, characterId, (s) => states.push(s))
  return { states, stop: source.stop, refreshManifest: source.refreshManifest }
}

const manifestReads = (bridge: FakeBridge): number => bridge.calls.filter((call) => call === 'getManifest').length

describe('createCharacterStateSource', () => {
  let warn: MockInstance<typeof console.warn>
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => warn.mockRestore())

  it('Given no snapshot yet, When the manifest validates, Then the idle character shows', async () => {
    const bridge = new FakeBridge()
    const { states } = start(bridge)
    await settle()
    expect(states.at(-1)).toMatchObject({ emotion: 'idle', restEmotion: 'idle', frameKey: 'idle' })
  })

  it('Given a stored snapshot, When the character loads (a reload), Then it starts from getState', async () => {
    const bridge = new FakeBridge()
    bridge.state = Promise.resolve(ok(event({ emotion: 'thinking', restEmotion: 'thinking', frameKey: 'thinking', seq: 7 })))
    const { states } = start(bridge)
    await settle()
    expect(bridge.calls).toContain(`getState:${SESSION}`)
    expect(states.at(-1)).toMatchObject({ emotion: 'thinking', frameKey: 'thinking' })
  })

  it('Given events in order, When they arrive, Then each replaces the last', async () => {
    const bridge = new FakeBridge()
    const { states } = start(bridge)
    await settle()
    bridge.emit(event({ seq: 1, emotion: 'listening', restEmotion: 'listening', frameKey: 'idle' }))
    bridge.emit(event({ seq: 2, emotion: 'working', restEmotion: 'working', frameKey: 'working' }))
    expect(states.map((s) => s?.emotion).slice(-2)).toEqual(['listening', 'working'])
  })

  it('Given a snapshot from getState older than an event already seen, When it resolves late, Then it does not win', async () => {
    const bridge = new FakeBridge()
    const pending = deferred<Result<AvatarStateEvent | null>>()
    bridge.state = pending.promise
    const { states } = start(bridge)
    await settle()
    bridge.emit(event({ seq: 5, emotion: 'concerned', restEmotion: 'concerned', frameKey: 'concerned' }))
    pending.resolve(ok(event({ seq: 4, emotion: 'idle', restEmotion: 'idle', frameKey: 'idle' })))
    await settle()
    expect(states.at(-1)?.emotion).toBe('concerned')
  })

  it.each([
    ['a repeated seq', 3],
    ['an older seq', 2],
    ['a zero seq', 0],
    ['a fractional seq', 3.5]
  ])('Given %s after seq 3, When it arrives, Then it is dropped', async (_name, seq) => {
    const bridge = new FakeBridge()
    const { states } = start(bridge)
    await settle()
    bridge.emit(event({ seq: 3, emotion: 'working' }))
    const count = states.length
    bridge.emit(event({ seq, emotion: 'sleepy', restEmotion: 'sleepy', frameKey: 'idle' }))
    expect(states).toHaveLength(count)
    expect(states.at(-1)?.emotion).toBe('working')
  })

  it('Given an event for another agent, When it arrives, Then it is ignored and does not move the seq', async () => {
    const bridge = new FakeBridge()
    const { states } = start(bridge)
    await settle()
    const count = states.length
    bridge.emit(event({ agentId: 'someone-else', seq: 99 }))
    expect(states).toHaveLength(count)
    bridge.emit(event({ seq: 1 }))
    expect(states.at(-1)?.emotion).toBe('working')
  })

  it.each([
    ['an unknown emotion', { emotion: 'furious' }],
    ['an unknown rest emotion', { restEmotion: 'happy' }],
    ['an unknown frame key', { frameKey: 'angry' }],
    ['an inherited property name', { emotion: 'constructor' }]
  ])('Given %s, When it arrives, Then it is dropped and logged without its body', async (_name, bad) => {
    const bridge = new FakeBridge()
    const { states } = start(bridge)
    await settle()
    const count = states.length
    bridge.emit({ ...event({ seq: 2, reason: 'SECRET-PROMPT-TEXT' }), ...bad } as AvatarStateEvent)
    expect(states).toHaveLength(count)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET-PROMPT-TEXT')
    // The rejected event did not burn its seq, so a valid event with the same seq is accepted.
    bridge.emit(event({ seq: 2 }))
    expect(states.at(-1)?.emotion).toBe('working')
  })

  it.each([
    ['an invalid manifest', () => Promise.resolve(ok({ ...validManifest(), schemaVersion: '9' } as unknown as AvatarManifestView))],
    ['a failed request', () => Promise.resolve({ ok: false, error: { code: 'unsupported', message: 'no' } } as unknown as Result<AvatarManifestView>)],
    ['a thrown request', () => Promise.reject(new Error('boom'))]
  ])('Given %s, When state events arrive, Then the state stays null', async (_name, manifest) => {
    const bridge = new FakeBridge()
    bridge.manifest = manifest()
    const { states } = start(bridge)
    await settle()
    bridge.emit(event())
    expect(states.every((s) => s === null)).toBe(true)
    expect(warn).toHaveBeenCalled()
  })

  it('Given an events burst before the manifest, When the manifest validates, Then the latest event shows', async () => {
    const bridge = new FakeBridge()
    const pending = deferred<Result<AvatarManifestView>>()
    bridge.manifest = pending.promise
    const { states } = start(bridge)
    bridge.emit(event({ seq: 1 }))
    expect(states.every((s) => s === null)).toBe(true)
    pending.resolve(ok(validManifest()))
    await settle()
    expect(states.at(-1)).toMatchObject({ emotion: 'working', manifest: { id: 'bot-1' } })
  })

  it('Given a stored pack that has vanished, When the manifest is read, Then the default character the backend resolved to is the one shown', async () => {
    const bridge = new FakeBridge()
    bridge.manifest = Promise.resolve(ok(validManifest({ id: 'bot-1', source: 'bundled' })))
    const { states } = start(bridge, 'rivet-9')
    await settle()
    expect(states.at(-1)?.manifest).toMatchObject({ id: 'bot-1', source: 'bundled' })
    expect(manifestReads(bridge)).toBe(1)
  })

  it('Given a picked user pack, When the manifest is read, Then its own manifest is shown', async () => {
    const bridge = new FakeBridge()
    bridge.manifest = Promise.resolve(ok(validManifest({ id: 'rivet-9', name: 'Rivet the Robot', shortName: 'Rivet', source: 'user' })))
    const { states } = start(bridge, 'rivet-9')
    await settle()
    expect(states.at(-1)?.manifest).toMatchObject({ id: 'rivet-9', source: 'user' })
  })

  it('Given a running source, When it stops, Then it unsubscribes and later results publish nothing', async () => {
    const bridge = new FakeBridge()
    const { states, stop } = start(bridge)
    stop()
    await settle()
    expect(bridge.unsubscribed).toBe(1)
    expect(states).toEqual([])
  })

  it('Given the character was swapped, When a state event arrives, Then the new character stays drawn', async () => {
    const bridge = new FakeBridge()
    const { states, refreshManifest } = start(bridge, 'bot-1')
    await settle()
    bridge.manifest = Promise.resolve(ok({ ...validManifest(), id: 'girl-1' }))
    refreshManifest('girl-1')
    await settle()
    expect(states.at(-1)?.manifest.id).toBe('girl-1')
    bridge.emit(event({ seq: 1 }))
    expect(states.at(-1)).toMatchObject({ emotion: 'working', manifest: { id: 'girl-1' } })
  })

  it('Given two swaps in a row, When the first answer arrives last, Then the latest pick wins', async () => {
    const bridge = new FakeBridge()
    const { states, refreshManifest } = start(bridge, 'bot-1')
    await settle()
    const first = deferred<Result<AvatarManifestView>>()
    bridge.manifest = first.promise
    refreshManifest('girl-1')
    bridge.manifest = Promise.resolve(ok({ ...validManifest(), id: 'holo-1' }))
    refreshManifest('holo-1')
    await settle()
    first.resolve(ok({ ...validManifest(), id: 'girl-1' }))
    await settle()
    expect(states.at(-1)?.manifest.id).toBe('holo-1')
  })

  it('Given a swap away and back while the first read is in flight, When that read lands, Then the pick shown is the one wanted', async () => {
    const bridge = new FakeBridge()
    const { states, refreshManifest } = start(bridge, 'bot-1')
    await settle()
    const outdated = deferred<Result<AvatarManifestView>>()
    bridge.manifest = outdated.promise
    refreshManifest('girl-1')
    refreshManifest('bot-1')
    outdated.resolve(ok({ ...validManifest(), id: 'girl-1' }))
    await settle()
    expect(states.at(-1)?.manifest.id).toBe('bot-1')
  })

  it('Given a swap whose manifest cannot be read, When it settles, Then the current character stays', async () => {
    const bridge = new FakeBridge()
    const { states, refreshManifest } = start(bridge, 'bot-1')
    await settle()
    bridge.manifest = Promise.reject(new Error('boom'))
    refreshManifest('girl-1')
    await settle()
    expect(states.at(-1)?.manifest.id).toBe('bot-1')
  })

  it('Given a swap that failed, When a state event arrives, Then it carries the last good manifest', async () => {
    const bridge = new FakeBridge()
    const { states, refreshManifest } = start(bridge, 'bot-1')
    await settle()
    bridge.manifest = Promise.reject(new Error('boom'))
    refreshManifest('girl-1')
    await settle()
    bridge.emit(event({ seq: 2 }))
    expect(states.at(-1)).toMatchObject({ emotion: 'working', manifest: { id: 'bot-1' } })
  })

  it('Given a swap still loading, When state events arrive, Then no second manifest read starts', async () => {
    const bridge = new FakeBridge()
    const { refreshManifest } = start(bridge, 'bot-1')
    await settle()
    const pending = deferred<Result<AvatarManifestView>>()
    bridge.manifest = pending.promise
    refreshManifest('girl-1')
    bridge.emit(event({ seq: 1 }))
    bridge.emit(event({ seq: 2 }))
    expect(manifestReads(bridge)).toBe(2)
  })

  it('Given the pick the manifest was read for, When it is requested again, Then nothing is read', async () => {
    const bridge = new FakeBridge()
    const { refreshManifest } = start(bridge, 'bot-1')
    await settle()
    refreshManifest('bot-1')
    expect(manifestReads(bridge)).toBe(1)
  })
})

describe('useCharacterState', () => {
  const props: { sessionId: string | null; characterId: string | undefined } = { sessionId: SESSION, characterId: 'bot-1' }
  const show = (): CharacterState | null => renderHook(() => useCharacterState(props.sessionId, props.characterId))
  let bridge: FakeBridge

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    bridge = new FakeBridge()
    props.sessionId = SESSION
    props.characterId = 'bot-1'
    vi.stubGlobal('window', { refract: { avatar: bridge.api } })
  })
  afterEach(() => {
    resetHookHost()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('Given a pick change whose manifest read failed, When the next state event arrives, Then the read is retried and the new character shows', async () => {
    show()
    await settle()
    bridge.manifest = Promise.reject(new Error('boom'))
    props.characterId = 'girl-1'
    show()
    await settle()
    expect(show()?.manifest.id).toBe('bot-1')
    bridge.manifest = Promise.resolve(ok({ ...validManifest(), id: 'girl-1' }))
    bridge.emit(event({ seq: 1 }))
    await settle()
    expect(show()).toMatchObject({ emotion: 'working', manifest: { id: 'girl-1' } })
    expect(manifestReads(bridge)).toBe(3)
  })

  it('Given the pick changes in the same pass as the Session, When it renders, Then the manifest is read once, for the new pick', async () => {
    show()
    await settle()
    bridge.manifest = Promise.resolve(ok({ ...validManifest(), id: 'girl-1' }))
    props.sessionId = 'personal-2'
    props.characterId = 'girl-1'
    show()
    await settle()
    expect(manifestReads(bridge)).toBe(2)
    expect(show()?.manifest.id).toBe('girl-1')
  })
})

describe('fetchManifest', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined))
  afterEach(() => vi.restoreAllMocks())

  it('Given the selected character changed, When the manifest is fetched again, Then the new character comes back', async () => {
    const bridge = new FakeBridge()
    bridge.manifest = Promise.resolve(ok({ ...validManifest(), id: 'girl-1' }))
    expect(await fetchManifest(bridge.api)).toMatchObject({ id: 'girl-1' })
  })

  it.each([
    ['a failed request', () => Promise.resolve({ ok: false, error: { code: 'unsupported', message: 'no' } } as unknown as Result<AvatarManifestView>)],
    ['a thrown request', () => Promise.reject(new Error('boom'))],
    ['an invalid manifest', () => Promise.resolve(ok({ ...validManifest(), frames: {} } as unknown as AvatarManifestView))]
  ])('Given %s, When fetched, Then it is null and logged', async (_name, manifest) => {
    const bridge = new FakeBridge()
    bridge.manifest = manifest()
    expect(await fetchManifest(bridge.api)).toBeNull()
    expect(console.warn).toHaveBeenCalled()
  })
})

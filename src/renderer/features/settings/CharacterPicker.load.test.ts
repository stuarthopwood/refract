// No jsdom and no renderer: `useState` and `useEffect` are replaced by a small slot store so the container runs
// as a plain function. `render` is one pass that reads the slots in call order and runs the effects whose
// dependencies changed, as React does after a commit; `unmount` runs every cleanup.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const stand = vi.hoisted(() => {
  type Deps = readonly unknown[]
  type Effect = { deps?: Deps; cleanup?: void | (() => void) }
  const state = { slots: [] as unknown[], cursor: 0, pending: [] as (() => void)[], effects: [] as Effect[] }
  const same = (a: Deps | undefined, b: Deps) => a !== undefined && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))
  const slot = <T>(init: () => T): T => {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = init()
    return state.slots[index] as T
  }
  return {
    state,
    useRef: <T>(initial: T) => slot(() => ({ current: initial })),
    useState: <T>(initial: T) => {
      const cell = slot(() => ({ value: initial }))
      return [cell.value, (next: T | ((previous: T) => T)) => void (cell.value = typeof next === 'function' ? (next as (previous: T) => T)(cell.value) : next)] as const
    },
    useEffect: (effect: () => void | (() => void), deps: Deps) => {
      const memo = slot((): Effect => {
        const created: Effect = {}
        state.effects.push(created)
        return created
      })
      if (same(memo.deps, deps)) return
      state.pending.push(() => {
        if (typeof memo.cleanup === 'function') memo.cleanup()
        memo.deps = deps
        memo.cleanup = effect()
      })
    }
  }
})

vi.mock('react', async (importOriginal) => ({ ...(await importOriginal<typeof import('react')>()), useState: stand.useState, useEffect: stand.useEffect, useRef: stand.useRef }))
const loadCharacterFrameUrl = vi.hoisted(() => vi.fn(async (id: string) => `/frames/${id}/idle.png`))
vi.mock('../character/characterAssets', () => ({ loadCharacterFrameUrl }))
const forgetUserCharacterImages = vi.hoisted(() => vi.fn())
vi.mock('../character/frameImages', () => ({ forgetUserCharacterImages }))
vi.mock('@/state', () => ({
  useSettingsStore: vi.fn((select: (state: unknown) => unknown) => select({ settings: {}, setPersonalAgentCharacterId: vi.fn() }))
}))

import type { ReactElement, RefObject } from 'react'
import type { Mock } from 'vitest'
import { CharacterPicker } from './CharacterPicker'
import type { CharacterPickerRowProps } from './CharacterPicker'

const CATALOGUE = {
  defaultCharacterId: 'bot-1',
  characters: [
    { id: 'bot-1', name: 'Bolt the Bot', shortName: 'Bolt', source: 'bundled' },
    { id: 'bot-2', name: 'Cog the Bot', shortName: 'Cog', source: 'bundled' }
  ],
  rejected: []
}
const getCharacters = vi.fn()
const addEventListener = vi.fn()
const removeEventListener = vi.fn()

function render(): CharacterPickerRowProps {
  stand.state.cursor = 0
  const view = CharacterPicker() as ReactElement<CharacterPickerRowProps>
  for (const run of stand.state.pending.splice(0)) run()
  return view.props
}

function unmount(): void {
  for (const effect of stand.state.effects) if (typeof effect.cleanup === 'function') effect.cleanup()
}

/** Lets the in-flight load's promise chain land. */
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  stand.state.slots.length = 0
  stand.state.pending.length = 0
  stand.state.effects.length = 0
  getCharacters.mockReset()
  loadCharacterFrameUrl.mockClear()
  forgetUserCharacterImages.mockClear()
  addEventListener.mockClear()
  removeEventListener.mockClear()
  vi.stubGlobal('window', { refract: { avatar: { getCharacters } }, addEventListener, removeEventListener })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('CharacterPicker container', () => {
  it('Given the catalogue is loading, When the picker renders, Then it shows the placeholder row', () => {
    getCharacters.mockReturnValue(new Promise(() => undefined))
    expect(render()).toMatchObject({ loading: true })
  })

  it('Given the view closes while the catalogue is in flight, When it resolves, Then no frame is fetched and nothing is shown', async () => {
    let resolve!: (value: unknown) => void
    // The tsconfig lib predates Promise.withResolvers.
    getCharacters.mockReturnValue(new Promise((done) => (resolve = done)))
    render()
    unmount()
    resolve({ ok: true, value: CATALOGUE })
    await settle()
    expect(loadCharacterFrameUrl).not.toHaveBeenCalled()
    expect(render().loading).toBe(true)
  })

  it('Given the load failed, When Retry is pressed, Then the load runs again and the tiles replace the failure note', async () => {
    getCharacters.mockResolvedValueOnce({ ok: false, error: { code: 'internal' } }).mockResolvedValueOnce({ ok: true, value: CATALOGUE })
    render()
    await settle()
    const failed = render()
    expect(failed.loadFailed).toBe(true)
    expect(failed.retrying).toBeFalsy()
    expect(failed.failedAgain).toBeFalsy()

    failed.onRetry!()
    const retrying = render()
    expect(getCharacters).toHaveBeenCalledTimes(2)
    expect(retrying).toMatchObject({ loadFailed: true, retrying: true })

    await settle()
    const loaded = render()
    expect(loaded.loadFailed).toBeFalsy()
    expect(loaded.characters.map((character) => character.id)).toEqual(['bot-1', 'bot-2'])
  })

  it('Given a retry that fails again, When it settles, Then Retry is available again', async () => {
    getCharacters.mockResolvedValue({ ok: false, error: { code: 'internal' } })
    render()
    await settle()
    render().onRetry!()
    render()
    await settle()
    expect(render()).toMatchObject({ loadFailed: true, retrying: false, failedAgain: true })
  })

  describe('focus after a Retry-driven load', () => {
    interface FakeTile {
      getAttribute(name: string): string | null
      focus: Mock
    }
    const tile = (checked: boolean): FakeTile => ({ getAttribute: (name) => (name === 'aria-checked' ? String(checked) : null), focus: vi.fn() })
    const mountGroup = (props: CharacterPickerRowProps, tiles: FakeTile[]) => {
      // The harness has no DOM: the ref is a plain object, so a fake group stands in for the mounted element.
      const ref = props.groupRef as RefObject<unknown>
      ref.current = { querySelectorAll: () => tiles }
    }

    it('Given Retry succeeds, When the tiles replace the failure row, Then focus moves to the checked tile', async () => {
      getCharacters.mockResolvedValueOnce({ ok: false, error: { code: 'internal' } }).mockResolvedValueOnce({ ok: true, value: CATALOGUE })
      render()
      await settle()
      const failed = render()
      const [first, second] = [tile(false), tile(true)]
      mountGroup(failed, [first, second])
      failed.onRetry!()
      render()
      await settle()
      render()
      expect(second.focus).toHaveBeenCalledOnce()
      expect(first.focus).not.toHaveBeenCalled()
      render()
      expect(second.focus).toHaveBeenCalledOnce()
    })

    it('Given Retry succeeds and no tile is checked, When the tiles mount, Then the first tile takes focus', async () => {
      getCharacters.mockResolvedValueOnce({ ok: false, error: { code: 'internal' } }).mockResolvedValueOnce({ ok: true, value: CATALOGUE })
      render()
      await settle()
      const failed = render()
      const [first, second] = [tile(false), tile(false)]
      mountGroup(failed, [first, second])
      failed.onRetry!()
      render()
      await settle()
      render()
      expect(first.focus).toHaveBeenCalledOnce()
      expect(second.focus).not.toHaveBeenCalled()
    })

    it('Given the first load succeeds, When the tiles mount, Then focus is left where it was', async () => {
      getCharacters.mockResolvedValue({ ok: true, value: CATALOGUE })
      const loading = render()
      const checked = tile(true)
      mountGroup(loading, [checked])
      await settle()
      render()
      expect(checked.focus).not.toHaveBeenCalled()
    })
  })

  describe('rescan when the window regains focus', () => {
    const USER_PACK = { id: 'mine-1', name: 'Mine', shortName: 'Mine', source: 'user' }
    const rescan = () => (addEventListener.mock.calls.find(([type]) => type === 'focus')![1] as () => void)()

    it('Given the tiles are shown, When the window regains focus and a pack appeared, Then the tiles update without the placeholder and stale pack images are dropped', async () => {
      getCharacters.mockResolvedValueOnce({ ok: true, value: CATALOGUE }).mockResolvedValueOnce({ ok: true, value: { ...CATALOGUE, characters: [...CATALOGUE.characters, USER_PACK] } })
      render()
      await settle()
      expect(render().characters).toHaveLength(2)

      rescan()
      expect(render().loading).toBeFalsy()
      await settle()
      const after = render()
      expect(after.characters.map((character) => character.id)).toEqual(['bot-1', 'bot-2', 'mine-1'])
      expect(after.frameUrls['mine-1']).toBe('/frames/mine-1/idle.png')
      expect(forgetUserCharacterImages).toHaveBeenCalledWith(['mine-1'])
    })

    it('Given the tiles are shown, When a rescan fails, Then the old tiles stay', async () => {
      getCharacters.mockResolvedValueOnce({ ok: true, value: CATALOGUE }).mockResolvedValueOnce({ ok: false, error: { code: 'internal' } })
      render()
      await settle()
      render()
      rescan()
      await settle()
      const after = render()
      expect(after.loadFailed).toBeFalsy()
      expect(after.characters.map((character) => character.id)).toEqual(['bot-1', 'bot-2'])
      expect(forgetUserCharacterImages).not.toHaveBeenCalled()
    })

    it('Given the catalogue has not loaded, When the window regains focus, Then nothing is read again', () => {
      getCharacters.mockReturnValue(new Promise(() => undefined))
      render()
      rescan()
      expect(getCharacters).toHaveBeenCalledOnce()
    })

    it('Given the view closes, Then the focus listener is removed with the one that was added', () => {
      getCharacters.mockReturnValue(new Promise(() => undefined))
      render()
      unmount()
      const added = addEventListener.mock.calls.find(([type]) => type === 'focus')![1]
      expect(removeEventListener).toHaveBeenCalledWith('focus', added)
    })
  })
})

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
const showCharactersFolder = vi.fn()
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
  showCharactersFolder.mockReset()
  loadCharacterFrameUrl.mockClear()
  forgetUserCharacterImages.mockClear()
  addEventListener.mockClear()
  removeEventListener.mockClear()
  vi.stubGlobal('window', { refract: { avatar: { getCharacters, showCharactersFolder } }, addEventListener, removeEventListener })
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

  describe('Show characters folder', () => {
    const loadedRow = async () => {
      getCharacters.mockResolvedValue({ ok: true, value: CATALOGUE })
      render()
      await settle()
      return render()
    }

    it('Given the bridge reports a failure, When the folder button is pressed, Then the message shows and the button stops being busy', async () => {
      showCharactersFolder.mockResolvedValue({ ok: false, error: { code: 'internal', message: 'no file manager' } })
      const row = await loadedRow()
      row.onShowFolder()
      expect(render()).toMatchObject({ showingFolder: true, folderError: undefined })
      await settle()
      expect(render()).toMatchObject({ showingFolder: false, folderError: 'no file manager' })
    })

    it('Given an earlier failure, When the button is pressed again, Then the old error clears at once and a success leaves none', async () => {
      showCharactersFolder.mockResolvedValueOnce({ ok: false, error: { code: 'internal', message: 'no file manager' } }).mockResolvedValueOnce({ ok: true, value: null })
      const row = await loadedRow()
      row.onShowFolder()
      await settle()
      const failed = render()
      expect(failed.folderError).toBe('no file manager')
      failed.onShowFolder()
      expect(render()).toMatchObject({ showingFolder: true, folderError: undefined })
      await settle()
      expect(render()).toMatchObject({ showingFolder: false, folderError: undefined })
    })

    it('Given a folder error, When a tile is picked, Then the error clears', async () => {
      showCharactersFolder.mockResolvedValue({ ok: false, error: { code: 'internal', message: 'no file manager' } })
      const row = await loadedRow()
      row.onShowFolder()
      await settle()
      const failed = render()
      expect(failed.folderError).toBe('no file manager')
      failed.onSelect('bot-2')
      expect(render().folderError).toBeUndefined()
    })
  })

  describe('rescan when the window regains focus', () => {
    const USER_PACK = { id: 'mine-1', name: 'Mine', shortName: 'Mine', source: 'user' }
    const OTHER_PACK = { id: 'mine-2', name: 'Other', shortName: 'Other', source: 'user' }
    const withPacks = (...packs: object[]) => ({ ok: true, value: { ...CATALOGUE, characters: [...CATALOGUE.characters, ...packs] } })
    const rescan = () => (addEventListener.mock.calls.find(([type]) => type === 'focus')![1] as () => void)()

    it('Given the tiles are shown, When the window regains focus and a pack appeared, Then the tiles update without the placeholder and only the new pack is fetched', async () => {
      getCharacters.mockResolvedValueOnce({ ok: true, value: CATALOGUE }).mockResolvedValueOnce(withPacks(USER_PACK))
      render()
      await settle()
      expect(render().characters).toHaveLength(2)
      loadCharacterFrameUrl.mockClear()

      rescan()
      expect(render().loading).toBeFalsy()
      await settle()
      const after = render()
      expect(after.characters.map((character) => character.id)).toEqual(['bot-1', 'bot-2', 'mine-1'])
      expect(after.frameUrls['mine-1']).toBe('/frames/mine-1/idle.png')
      expect(loadCharacterFrameUrl.mock.calls.map(([id]) => id)).toEqual(['mine-1'])
      expect(forgetUserCharacterImages).not.toHaveBeenCalled()
    })

    it('Given a pack is shown, When the window regains focus and the pack is unchanged, Then its image is neither fetched nor dropped', async () => {
      getCharacters.mockResolvedValue(withPacks(USER_PACK))
      render()
      await settle()
      render()
      loadCharacterFrameUrl.mockClear()
      rescan()
      await settle()
      expect(render().frameUrls['mine-1']).toBe('/frames/mine-1/idle.png')
      expect(loadCharacterFrameUrl).not.toHaveBeenCalled()
      expect(forgetUserCharacterImages).not.toHaveBeenCalled()
    })

    it('Given a pack is shown, When it vanishes on a rescan, Then only its cached images are dropped', async () => {
      getCharacters.mockResolvedValueOnce(withPacks(USER_PACK, OTHER_PACK)).mockResolvedValueOnce(withPacks(OTHER_PACK))
      render()
      await settle()
      render()
      rescan()
      await settle()
      expect(render().characters.map((character) => character.id)).toEqual(['bot-1', 'bot-2', 'mine-2'])
      expect(forgetUserCharacterImages).toHaveBeenCalledExactlyOnceWith(['mine-1'])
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

    it('Given a folder error, When a rescan succeeds, Then the error clears, and a failed rescan keeps it', async () => {
      getCharacters.mockResolvedValueOnce({ ok: true, value: CATALOGUE }).mockResolvedValueOnce({ ok: false, error: { code: 'internal' } }).mockResolvedValueOnce({ ok: true, value: CATALOGUE })
      showCharactersFolder.mockResolvedValue({ ok: false, error: { code: 'internal', message: 'no file manager' } })
      render()
      await settle()
      render().onShowFolder()
      await settle()
      expect(render().folderError).toBe('no file manager')

      rescan()
      await settle()
      expect(render().folderError).toBe('no file manager')
      rescan()
      await settle()
      expect(render().folderError).toBeUndefined()
    })

    it('Given the catalogue has not loaded, When the window regains focus, Then nothing is read again', () => {
      getCharacters.mockReturnValue(new Promise(() => undefined))
      render()
      rescan()
      expect(getCharacters).toHaveBeenCalledOnce()
    })

    it('Given a rescan is in flight, When the window regains focus again, Then the first result is dropped and the second is shown', async () => {
      const resolvers: ((value: unknown) => void)[] = []
      getCharacters.mockResolvedValueOnce({ ok: true, value: CATALOGUE }).mockImplementation(() => new Promise((done) => resolvers.push(done)))
      render()
      await settle()
      render()
      loadCharacterFrameUrl.mockClear()
      rescan()
      rescan()
      resolvers[0]!(withPacks(USER_PACK))
      await settle()
      expect(render().characters).toHaveLength(2)
      expect(loadCharacterFrameUrl).not.toHaveBeenCalled()
      resolvers[1]!(withPacks(OTHER_PACK))
      await settle()
      expect(render().characters.map((character) => character.id)).toEqual(['bot-1', 'bot-2', 'mine-2'])
      expect(loadCharacterFrameUrl.mock.calls.map(([id]) => id)).toEqual(['mine-2'])
    })

    it('Given a rescan is in flight, When the view closes, Then its result is dropped and no frame is fetched', async () => {
      let resolve!: (value: unknown) => void
      getCharacters.mockResolvedValueOnce({ ok: true, value: CATALOGUE }).mockImplementation(() => new Promise((done) => (resolve = done)))
      render()
      await settle()
      render()
      loadCharacterFrameUrl.mockClear()
      rescan()
      unmount()
      resolve(withPacks(USER_PACK))
      await settle()
      expect(loadCharacterFrameUrl).not.toHaveBeenCalled()
      expect(render().characters).toHaveLength(2)
    })

    describe('focus when a tile vanishes', () => {
      interface FakeTile {
        getAttribute(name: string): string | null
        focus: Mock
      }
      const tile = (value: string, checked: boolean): FakeTile => ({ getAttribute: (name) => (name === 'value' ? value : name === 'aria-checked' ? String(checked) : null), focus: vi.fn() })
      const mountGroup = (props: CharacterPickerRowProps, focused: FakeTile | null, tiles: FakeTile[]) => {
        const ref = props.groupRef as RefObject<unknown>
        ref.current = { querySelector: () => focused, querySelectorAll: () => tiles }
      }

      it('Given the focused tile is a pack that vanished, When the rescan lands, Then focus moves to the checked tile', async () => {
        getCharacters.mockResolvedValueOnce(withPacks(USER_PACK)).mockResolvedValueOnce({ ok: true, value: CATALOGUE })
        render()
        await settle()
        const shown = render()
        const checked = tile('bot-1', true)
        mountGroup(shown, tile('mine-1', false), [checked])
        rescan()
        await settle()
        render()
        expect(checked.focus).toHaveBeenCalledOnce()
      })

      it('Given the focused tile is still listed, When the rescan lands, Then focus is left alone', async () => {
        getCharacters.mockResolvedValue(withPacks(USER_PACK))
        render()
        await settle()
        const shown = render()
        const checked = tile('bot-1', true)
        mountGroup(shown, tile('mine-1', false), [checked])
        rescan()
        await settle()
        render()
        expect(checked.focus).not.toHaveBeenCalled()
      })

      it('Given focus is outside the tiles, When a pack vanishes on the rescan, Then focus is left alone', async () => {
        getCharacters.mockResolvedValueOnce(withPacks(USER_PACK)).mockResolvedValueOnce({ ok: true, value: CATALOGUE })
        render()
        await settle()
        const shown = render()
        const checked = tile('bot-1', true)
        mountGroup(shown, null, [checked])
        rescan()
        await settle()
        render()
        expect(checked.focus).not.toHaveBeenCalled()
      })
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

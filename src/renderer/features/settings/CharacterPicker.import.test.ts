// The Add avatar tile in the grid, the import error in the footer, and the container's import flow. As in
// CharacterPicker.load.test.ts, no renderer: hooks are a small slot store and the container runs as a plain function.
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
vi.mock('../character/frameImages', () => ({ forgetUserCharacterImages: vi.fn() }))
const store = vi.hoisted(() => ({ storedId: undefined as string | undefined }))
const setPersonalAgentCharacterId = vi.hoisted(() => vi.fn(async (_id: string): Promise<void> => undefined))
vi.mock('@/state', () => {
  const useSettingsStore = Object.assign(
    vi.fn((select: (state: unknown) => unknown) => select({ settings: {}, setPersonalAgentCharacterId })),
    { getState: () => ({ settings: { personalAgentCharacterId: store.storedId } }) }
  )
  return { useSettingsStore }
})

import { createElement, isValidElement } from 'react'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import manifest from '../../../../src-tauri/resources/character/manifest.json'
import { CharacterPicker, CharacterPickerRow, revealAddedTile } from './CharacterPicker'
import type { CharacterPickerRowProps } from './CharacterPicker'
import { CHARACTER_PACK_LIMITS } from '../../../shared/character-pack-limits'
import { CharacterPickerFooter } from './CharacterPickerFooter'

const BUNDLED = manifest.characters.map(({ id, name, shortName }) => ({ id, name, shortName, source: 'bundled' as const }))
const PIXEL_PACK = { id: 'mine-1', name: 'Mine the Magnificent', shortName: 'Mine', source: 'user' as const }
const catalogue = (characters: readonly object[]) => ({ ok: true, value: { defaultCharacterId: 'bot-1', characters, rejected: [] } })

function rowProps(overrides: Partial<CharacterPickerRowProps> = {}): CharacterPickerRowProps {
  return {
    characters: BUNDLED,
    defaultCharacterId: 'bot-1',
    storedId: undefined,
    frameUrls: {},
    disabled: false,
    onImport: vi.fn(),
    onShowFolder: vi.fn(),
    onSelect: vi.fn(),
    ...overrides
  }
}

const html = (overrides: Partial<CharacterPickerRowProps> = {}) => renderToStaticMarkup(createElement(CharacterPickerRow, rowProps(overrides)))
const addTileTag = (markup: string) => markup.match(/<button[^>]*aria-haspopup="menu"[^>]*>/)?.[0]
const IMPORT_ERROR_ID = 'personal-agent-character-import-error'

describe('CharacterPickerRow Add avatar tile', () => {
  it('Given loaded characters, When rendered, Then the Add avatar tile is the next grid cell after the last radio', () => {
    const markup = html()
    expect(markup.indexOf('Add avatar')).toBeGreaterThan(markup.lastIndexOf('role="radio"'))
    expect(markup.match(/Add avatar/g)).toHaveLength(1)
  })

  it('Given loaded characters, When rendered, Then one grid holds the radios as `contents` cells beside the tile', () => {
    const markup = html()
    expect(markup.match(/grid grid-cols-3 gap-2 @xl:grid-cols-6/g)).toHaveLength(1)
    expect(markup.match(/<div[^>]*role="radiogroup"[^>]*>/)?.[0]).toContain('contents')
  })

  it('Given the catalogue failed to load, When rendered, Then there is no Add avatar tile', () => {
    expect(html({ loadFailed: true, characters: [] })).not.toContain('Add avatar')
  })

  it('Given the catalogue is loading, When rendered, Then seven placeholders hold the cells and there is no Add avatar tile', () => {
    const markup = html({ loading: true, characters: [] })
    expect(markup.match(/data-testid="character-picker-placeholder"/g)).toHaveLength(7)
    expect(markup).not.toContain('Add avatar')
  })

  it('Given no placement is on, When rendered, Then the radios are off but the Add avatar tile stays enabled', () => {
    const markup = html({ disabled: true })
    expect(addTileTag(markup)).toBeDefined()
    expect(addTileTag(markup)).not.toMatch(/\sdisabled(=|\s|>)/)
    expect(markup.match(/<button[^>]*role="radio"[^>]*>/)?.[0]).toMatch(/\sdisabled(=|\s|>)/)
  })

  it('Given an import is running, When rendered, Then the tile reads "Adding…" and is disabled', () => {
    const markup = html({ importing: true })
    expect(markup).toContain('Adding…')
    // A loading Button is aria-disabled rather than natively disabled.
    expect(addTileTag(markup)).toMatch(/\saria-disabled="true"|\sdisabled(=|\s|>)/)
  })

  it('Given an import error, When rendered, Then the tile is described by the footer note until the error clears', () => {
    expect(addTileTag(html({ importError: "Couldn't add x: y" }))).toContain(`aria-describedby="${IMPORT_ERROR_ID}"`)
    expect(addTileTag(html())).not.toContain('aria-describedby')
  })

  it('Given an import error, When rendered, Then the footer receives it separately from the folder error', () => {
    const footer = findFooter(createElementTree(rowProps({ importError: 'import failed', folderError: 'folder failed' })))!
    expect(footer.props).toMatchObject({ importError: 'import failed', folderError: 'folder failed' })
  })

  it('Given "Added Pixel", When rendered, Then the existing status region announces it', () => {
    expect(html({ announcement: 'Added Pixel' })).toMatch(/<span id="personal-agent-character-status" role="status"[^>]*>Added Pixel<\/span>/)
  })
})

function createElementTree(props: CharacterPickerRowProps): ReactElement {
  return CharacterPickerRow(props) as ReactElement
}

function findFooter(node: unknown): ReactElement<React.ComponentProps<typeof CharacterPickerFooter>> | undefined {
  if (!isValidElement(node)) return undefined
  if (node.type === CharacterPickerFooter) return node as ReactElement<React.ComponentProps<typeof CharacterPickerFooter>>
  const children = (node.props as { children?: unknown }).children
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findFooter(child)
    if (found) return found
  }
  return undefined
}

describe('CharacterPickerFooter import error', () => {
  const footer = (overrides: Partial<React.ComponentProps<typeof CharacterPickerFooter>> = {}) =>
    renderToStaticMarkup(createElement(CharacterPickerFooter, { rejected: [{ folder: 'bad', file: 'idle.png', reason: 'missing' }], onShowFolder: vi.fn(), ...overrides }))

  it('Given an import error, When rendered, Then one compact error status with the id follows the buttons and precedes the rejected list', () => {
    const markup = footer({ importError: "Couldn't add x: y" })
    const note = markup.match(new RegExp(`<[^>]*id="${IMPORT_ERROR_ID}"[^>]*>`))?.[0]
    expect(note).toBeDefined()
    expect(markup.match(/Couldn&#x27;t add x: y/g)).toHaveLength(1)
    expect(markup.indexOf(IMPORT_ERROR_ID)).toBeGreaterThan(markup.indexOf('How to make a character pack'))
    expect(markup.indexOf(IMPORT_ERROR_ID)).toBeLessThan(markup.indexOf('1 character pack could not load'))
  })

  it('Given no import error, When rendered, Then there is no import status', () => {
    expect(footer()).not.toContain(IMPORT_ERROR_ID)
  })

  it('Given the catalogue is loading, When rendered, Then the import error waits with the other status rows', () => {
    expect(footer({ importError: 'late', loading: true })).not.toContain(IMPORT_ERROR_ID)
  })

  it('Given both errors, When rendered, Then each keeps its own row', () => {
    const markup = footer({ importError: 'import failed', folderError: 'folder failed' })
    expect(markup).toContain('import failed')
    expect(markup).toContain('Could not open the characters folder: folder failed')
  })
})

describe('revealAddedTile', () => {
  function reveal(activeElement: unknown, containsActive = false) {
    const scrollIntoView = vi.fn()
    const focus = vi.fn()
    const body = { tag: 'body' }
    vi.stubGlobal('document', { body, activeElement: activeElement === 'body' ? body : activeElement })
    const group = { querySelector: vi.fn((selector: string) => (selector === '[role="radio"][aria-checked="true"]' ? { scrollIntoView } : null)) }
    const grid = { contains: vi.fn(() => containsActive), querySelector: vi.fn((selector: string) => (selector === '[aria-haspopup="menu"]' ? { focus } : null)) }
    revealAddedTile(grid as unknown as ParentNode & Node, group as unknown as ParentNode)
    return { scrollIntoView, focus }
  }

  afterEach(() => vi.unstubAllGlobals())

  it('Given focus is on the page body, When called, Then the checked tile scrolls nearest and the Add avatar tile takes focus without scrolling', () => {
    const { scrollIntoView, focus } = reveal('body')
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' })
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
  })

  it('Given focus is inside the picker grid, When called, Then the Add avatar tile takes focus', () => {
    expect(reveal({ tag: 'tile' }, true).focus).toHaveBeenCalledOnce()
  })

  it('Given focus moved elsewhere during the import, When called, Then focus is not stolen but the tile still scrolls into view', () => {
    const { scrollIntoView, focus } = reveal({ tag: 'other-input' }, false)
    expect(scrollIntoView).toHaveBeenCalledOnce()
    expect(focus).not.toHaveBeenCalled()
  })
})

const getCharacters = vi.fn()
const importPack = vi.fn()
const showCharactersFolder = vi.fn()
const addEventListener = vi.fn()
const removeEventListener = vi.fn()

function render(): CharacterPickerRowProps {
  stand.state.cursor = 0
  const view = CharacterPicker() as ReactElement<CharacterPickerRowProps>
  for (const run of stand.state.pending.splice(0)) run()
  return view.props
}

const settle = async () => {
  for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(0)
}
const fireFocus = () => (addEventListener.mock.calls.find(([name]) => name === 'focus')![1] as () => void)()

/** Renders the loaded picker with the bundled catalogue. */
async function loadedPicker(): Promise<CharacterPickerRowProps> {
  getCharacters.mockResolvedValueOnce(catalogue(BUNDLED))
  render()
  await settle()
  return render()
}

const reveals = { count: 0 }
beforeEach(() => {
  vi.useFakeTimers()
  stand.state.slots.length = 0
  stand.state.pending.length = 0
  stand.state.effects.length = 0
  for (const mock of [getCharacters, importPack, showCharactersFolder, addEventListener, removeEventListener, setPersonalAgentCharacterId]) mock.mockClear()
  store.storedId = undefined
  setPersonalAgentCharacterId.mockImplementation(async (id: string) => void (store.storedId = id))
  getCharacters.mockReset()
  importPack.mockReset()
  vi.stubGlobal('window', { refract: { avatar: { getCharacters, importPack, showCharactersFolder } }, addEventListener, removeEventListener, setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args) })
  // revealAddedTile reads the active element first, so a read counts one reveal.
  reveals.count = 0
  vi.stubGlobal('document', {
    body: {},
    get activeElement() {
      reveals.count++
      return null
    }
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('CharacterPicker import flow', () => {
  it('Given a picked folder, When the import succeeds, Then the catalogue reloads, the new pack is chosen and "Added <short name>" is announced', async () => {
    const view = await loadedPicker()
    importPack.mockResolvedValue({ ok: true, value: PIXEL_PACK })
    getCharacters.mockResolvedValueOnce(catalogue([...BUNDLED, PIXEL_PACK]))
    view.onImport('folder')
    expect(importPack).toHaveBeenCalledExactlyOnceWith('folder')
    expect(render().importing).toBe(true)
    await settle()
    const after = render()
    expect(getCharacters).toHaveBeenCalledTimes(2)
    expect(after.characters.map((character) => character.id)).toContain('mine-1')
    expect(setPersonalAgentCharacterId).toHaveBeenCalledExactlyOnceWith('mine-1')
    expect(after).toMatchObject({ importing: false, announcement: 'Added Mine' })
    expect(after.importError).toBeUndefined()
  })

  it('Given a successful import, When it runs, Then the order is import, reload, choose, and the announcement waits for the choice', async () => {
    const view = await loadedPicker()
    const order: string[] = []
    importPack.mockImplementation(async () => (order.push('importPack'), { ok: true, value: PIXEL_PACK }))
    getCharacters.mockImplementationOnce(async () => (order.push('getCharacters'), catalogue([...BUNDLED, PIXEL_PACK])))
    setPersonalAgentCharacterId.mockImplementationOnce(async () => {
      order.push(`select (announcement "${render().announcement}")`)
    })
    view.onImport('folder')
    await settle()
    expect(order).toEqual(['importPack', 'getCharacters', 'select (announcement "Adding avatar…")'])
    expect(render().announcement).toBe('Added Mine')
  })

  it('Given a long short name, When the import succeeds, Then the announcement caps it like the error copy', async () => {
    const view = await loadedPicker()
    const longPack = { ...PIXEL_PACK, shortName: 'x'.repeat(CHARACTER_PACK_LIMITS.idMaxChars + 20) }
    importPack.mockResolvedValue({ ok: true, value: longPack })
    getCharacters.mockResolvedValueOnce(catalogue([...BUNDLED, longPack]))
    view.onImport('folder')
    await settle()
    expect(render().announcement).toBe(`Added ${'x'.repeat(CHARACTER_PACK_LIMITS.idMaxChars)}…`)
  })

  it('Given the reload fails, When the import succeeds, Then nothing is chosen or announced and the error says the pack was added but the list could not refresh', async () => {
    const view = await loadedPicker()
    importPack.mockResolvedValue({ ok: true, value: PIXEL_PACK })
    getCharacters.mockResolvedValueOnce({ ok: false, error: { code: 'internal', message: 'down' } })
    view.onImport('folder')
    await settle()
    const after = render()
    expect(setPersonalAgentCharacterId).not.toHaveBeenCalled()
    expect(after).toMatchObject({ importing: false, announcement: '' })
    expect(after.importError).toBe("Added Mine, but the list couldn't refresh. Reopen Settings.")
  })

  it('Given an import is running, When it is in flight, Then the status region reads "Adding avatar…" and it clears when the import is cancelled', async () => {
    const view = await loadedPicker()
    let finish!: (value: unknown) => void
    importPack.mockReturnValue(new Promise((done) => (finish = done)))
    view.onImport('folder')
    expect(render().announcement).toBe('Adding avatar…')
    finish({ ok: true, value: null })
    await settle()
    expect(render().announcement).toBe('')
  })

  it('Given an import is running, When it succeeds, Then "Added <short name>" replaces the busy text', async () => {
    const view = await loadedPicker()
    importPack.mockResolvedValue({ ok: true, value: PIXEL_PACK })
    getCharacters.mockResolvedValueOnce(catalogue([...BUNDLED, PIXEL_PACK]))
    view.onImport('folder')
    expect(render().announcement).toBe('Adding avatar…')
    await settle()
    expect(render().announcement).toBe('Added Mine')
  })

  it('Given an import is running, When it fails, Then the busy text is cleared', async () => {
    const view = await loadedPicker()
    importPack.mockResolvedValue({ ok: false, error: { code: 'character-import-not-a-pack', message: 'x' } })
    view.onImport('folder')
    await settle()
    expect(render().announcement).toBe('')
  })

  it('Given the new pack is chosen, When the import succeeds, Then the picker reveals its tile', async () => {
    const view = await loadedPicker()
    importPack.mockResolvedValue({ ok: true, value: PIXEL_PACK })
    getCharacters.mockResolvedValueOnce(catalogue([...BUNDLED, PIXEL_PACK]))
    view.onImport('folder')
    await settle()
    render()
    expect(reveals.count).toBe(1)
  })

  it('Given the store did not take the new pack, When the import succeeds, Then "Added <short name>" is announced but the tile is not revealed', async () => {
    const view = await loadedPicker()
    importPack.mockResolvedValue({ ok: true, value: PIXEL_PACK })
    getCharacters.mockResolvedValueOnce(catalogue([...BUNDLED, PIXEL_PACK]))
    setPersonalAgentCharacterId.mockImplementationOnce(async () => undefined)
    view.onImport('folder')
    await settle()
    const after = render()
    expect(after.announcement).toBe('Added Mine')
    expect(reveals.count).toBe(0)
    expect(after.importError).toBeUndefined()
  })

  it('Given choosing the new pack fails, When the import succeeds, Then nothing is announced and the error shows', async () => {
    const view = await loadedPicker()
    importPack.mockResolvedValue({ ok: true, value: PIXEL_PACK })
    getCharacters.mockResolvedValueOnce(catalogue([...BUNDLED, PIXEL_PACK]))
    setPersonalAgentCharacterId.mockRejectedValueOnce(new Error('store down'))
    view.onImport('folder')
    await settle()
    expect(render()).toMatchObject({ importing: false, announcement: '', importError: "Couldn't add that character pack: something went wrong." })
  })

  it('Given the import call rejects, When it settles, Then the error shows, importing ends and no rejection escapes', async () => {
    const view = await loadedPicker()
    // Vitest fails the run on an unhandled rejection, so settling cleanly proves none escapes.
    importPack.mockRejectedValue(new Error('ipc closed'))
    view.onImport('zip')
    await settle()
    expect(render()).toMatchObject({ importing: false, importError: "Couldn't add that character pack: something went wrong." })
  })

  it('Given an announcement, When 5 seconds pass, Then it is cleared', async () => {
    const view = await loadedPicker()
    importPack.mockResolvedValue({ ok: true, value: PIXEL_PACK })
    getCharacters.mockResolvedValueOnce(catalogue([...BUNDLED, PIXEL_PACK]))
    view.onImport('folder')
    await settle()
    expect(render().announcement).toBe('Added Mine')
    await vi.advanceTimersByTimeAsync(4999)
    expect(render().announcement).toBe('Added Mine')
    await vi.advanceTimersByTimeAsync(1)
    expect(render().announcement).toBe('')
  })

  it('Given the dialog is cancelled, When the import resolves with null, Then nothing changes', async () => {
    const view = await loadedPicker()
    importPack.mockResolvedValue({ ok: true, value: null })
    view.onImport('zip')
    await settle()
    expect(importPack).toHaveBeenCalledExactlyOnceWith('zip')
    expect(getCharacters).toHaveBeenCalledTimes(1)
    expect(setPersonalAgentCharacterId).not.toHaveBeenCalled()
    expect(render()).toMatchObject({ importing: false, announcement: '' })
    expect(render().importError).toBeUndefined()
  })

  it('Given a pack id that is built in, When the import fails, Then the footer gets the collision copy and nothing is chosen', async () => {
    const view = await loadedPicker()
    importPack.mockResolvedValue({ ok: false, error: { code: 'character-import-exists-builtin', message: 'bot-1' } })
    view.onImport('zip')
    await settle()
    const after = render()
    expect(after.importError).toBe('bot-1 is a built-in character. Rename your pack.')
    expect(after.importing).toBe(false)
    expect(setPersonalAgentCharacterId).not.toHaveBeenCalled()
  })

  it('Given an import is running, When another starts, Then only the first reaches the backend', async () => {
    const view = await loadedPicker()
    importPack.mockReturnValue(new Promise(() => undefined))
    view.onImport('zip')
    view.onImport('folder')
    expect(importPack).toHaveBeenCalledExactlyOnceWith('zip')
  })

  it('Given a window-focus rescan is in flight, When an import starts, Then the rescan result is dropped', async () => {
    const view = await loadedPicker()
    let resolveRescan!: (value: unknown) => void
    getCharacters.mockReturnValueOnce(new Promise((done) => (resolveRescan = done)))
    fireFocus()
    importPack.mockReturnValue(new Promise(() => undefined))
    view.onImport('zip')
    resolveRescan(catalogue([...BUNDLED, PIXEL_PACK]))
    await settle()
    expect(render().characters).toHaveLength(BUNDLED.length)
  })

  it('Given an import is running, When the window regains focus, Then no rescan starts', async () => {
    const view = await loadedPicker()
    importPack.mockReturnValue(new Promise(() => undefined))
    view.onImport('zip')
    fireFocus()
    expect(getCharacters).toHaveBeenCalledTimes(1)
  })

  describe('with an import error showing', () => {
    async function failedImport(): Promise<CharacterPickerRowProps> {
      const view = await loadedPicker()
      importPack.mockResolvedValueOnce({ ok: false, error: { code: 'character-import-not-a-pack', message: 'x' } })
      view.onImport('folder')
      await settle()
      return render()
    }

    it('When the window regains focus and the rescan lands, Then the error stays', async () => {
      await failedImport()
      getCharacters.mockResolvedValueOnce(catalogue(BUNDLED))
      fireFocus()
      await settle()
      expect(render().importError).toContain("Couldn't add that character pack")
    })

    it('When a tile is chosen, Then the error clears', async () => {
      const view = await failedImport()
      view.onSelect('bot-2')
      expect(render().importError).toBeUndefined()
    })

    it('When Show characters folder is pressed, Then the error clears', async () => {
      const view = await failedImport()
      showCharactersFolder.mockReturnValue(new Promise(() => undefined))
      view.onShowFolder()
      expect(render().importError).toBeUndefined()
    })

    it('When the next import starts, Then the error clears at once', async () => {
      const view = await failedImport()
      importPack.mockReturnValue(new Promise(() => undefined))
      view.onImport('zip')
      expect(render().importError).toBeUndefined()
    })
  })
})

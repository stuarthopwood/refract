// No jsdom: the row is a pure function of its props, so it is rendered to a string for markup and called
// directly for the group's props (the container's catalog and frame loading are plain effects around it).
import { createElement, isValidElement } from 'react'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/button'
import { RadioGroup } from '@/components/ui/radio-group'
import manifest from '../../../../src-tauri/resources/character/manifest.json'
import { CharacterPickerRow, loadPickerCatalogue, resolveSelectedCharacterId, storedCharacterMissingId, tileAccessibleName } from './CharacterPicker'
import { CharacterPickerFooter } from './CharacterPickerFooter'
import type { CharacterPickerRowProps } from './CharacterPicker'

vi.mock('../character/characterAssets', () => ({ loadCharacterFrameUrl: vi.fn(async () => '') }))
// The renderer state barrel touches `window` on import; the row under test never reads the store.
vi.mock('@/state', () => ({ useSettingsStore: vi.fn() }))

const CHARACTERS = manifest.characters.map(({ id, name, shortName }) => ({ id, name, shortName, source: 'bundled' as const }))
const USER_PACK = { id: 'mine-1', name: 'Mine the Magnificent', shortName: 'Mine', source: 'user' as const }

function props(overrides: Partial<CharacterPickerRowProps> = {}): CharacterPickerRowProps {
  return {
    characters: CHARACTERS,
    defaultCharacterId: 'bot-1',
    storedId: undefined,
    frameUrls: Object.fromEntries(CHARACTERS.map((c) => [c.id, `/frames/${c.id}/idle.png`])),
    disabled: false,
    onShowFolder: vi.fn(),
    onImport: vi.fn(),
    onSelect: vi.fn(),
    ...overrides
  }
}

type GroupElement = ReactElement<ComponentProps<typeof RadioGroup>>

function findGroup(node: ReactNode): GroupElement | undefined {
  if (!isValidElement(node)) return undefined
  if (node.type === RadioGroup) return node as GroupElement
  const { props } = node
  if (typeof props !== 'object' || props === null || !('children' in props)) return undefined
  const children = props.children as ReactNode
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findGroup(child)
    if (found) return found
  }
  return undefined
}

type AnyElement = ReactElement<{ children?: ReactNode; note?: ReactNode }>

function findButton(node: ReactNode, label?: string): ReactElement<ComponentProps<typeof Button>> | undefined {
  if (!isValidElement(node)) return undefined
  if (node.type === Button && (label === undefined || (node.props as { children?: ReactNode }).children === label)) return node as ReactElement<ComponentProps<typeof Button>>
  const { props } = node as AnyElement
  for (const child of [props.note, ...(Array.isArray(props.children) ? props.children : [props.children])]) {
    const found = findButton(child, label)
    if (found) return found
  }
  return undefined
}

function findFooter(node: ReactNode): ReactElement<ComponentProps<typeof CharacterPickerFooter>> | undefined {
  if (!isValidElement(node)) return undefined
  if (node.type === CharacterPickerFooter) return node as ReactElement<ComponentProps<typeof CharacterPickerFooter>>
  const { props } = node as AnyElement
  for (const child of Array.isArray(props.children) ? props.children : [props.children]) {
    const found = findFooter(child)
    if (found) return found
  }
  return undefined
}
const html = (overrides: Partial<CharacterPickerRowProps> = {}) => renderToStaticMarkup(createElement(CharacterPickerRow, props(overrides)))
const radios = (markup: string) => [...markup.matchAll(/<button[^>]*role="radio"[^>]*>/g)].map((m) => m[0])
const valueOf = (tag: string) => tag.match(/value="([^"]*)"/)?.[1]
const checkedValues = (markup: string) => radios(markup).filter((t) => t.includes('aria-checked="true"')).map(valueOf)
const isDisabled = (tag: string) => /\sdisabled(=|\s|>)/.test(tag)

describe('CharacterPickerRow', () => {
  it('renders_one_radio_per_character_named_by_aria_label_in_catalog_order', () => {
    const tags = radios(html())
    expect(tags).toHaveLength(6)
    expect(tags.map((t) => t.match(/aria-label="([^"]*)"/)?.[1])).toEqual(['Bolt', 'Cog', 'Pixel', 'Rivet', 'Juno', 'Halo'])
  })

  it('checks_the_stored_character', () => {
    expect(checkedValues(html({ storedId: 'girl-1' }))).toEqual(['girl-1'])
  })

  it.each([[undefined], ['nobody'], ['']])('checks_the_default_character_when_the_stored_id_is_%j', (storedId) => {
    expect(checkedValues(html({ storedId }))).toEqual(['bot-1'])
  })

  it('shows_each_idle_frame_as_a_decorative_undraggable_image_and_the_visible_short_name', () => {
    const markup = html()
    const imgs = markup.match(/<img[^>]*>/g) ?? []
    expect(imgs).toHaveLength(6)
    for (const img of imgs) {
      expect(img).toContain('alt=""')
      expect(img).toContain('aria-hidden="true"')
      expect(img).toContain('draggable="false"')
    }
    expect(markup).toContain('src="/frames/holo-1/idle.png"')
    expect(markup).toContain('>Juno</span>')
    expect(markup).not.toMatch(/<span class="min-h-8[^"]*">Juno Starling<\/span>/)
  })

  it('keeps_the_tile_well_and_omits_the_image_until_its_frame_has_loaded', () => {
    const markup = html({ frameUrls: { 'bot-2': '/frames/bot-2/idle.png' } })
    expect(markup.match(/<img[^>]*>/g)).toHaveLength(1)
    // Six character wells plus the Add avatar tile, which shares the footprint.
    expect(markup.match(/w-14/g)).toHaveLength(7)
  })

  it('selecting_a_tile_calls_onSelect_with_that_characters_id', () => {
    const onSelect = vi.fn()
    findGroup(CharacterPickerRow(props({ onSelect })))!.props.onValueChange!('holo-1')
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('holo-1')
  })

  it('dims_the_row_and_disables_every_radio_while_the_character_is_hidden', () => {
    const markup = html({ disabled: true })
    expect(radios(markup).every(isDisabled)).toBe(true)
    expect(markup).toMatch(/id="personal-agent-character-description"[^>]*class="[^"]*opacity-50/)
    expect(html()).not.toMatch(/id="personal-agent-character-description"[^>]*class="[^"]*opacity-50/)
  })

  it('leaves_every_radio_enabled_while_the_character_is_shown', () => {
    expect(radios(html()).some(isDisabled)).toBe(false)
  })

  it('explains_why_the_picker_is_disabled_and_points_the_group_at_the_note', () => {
    const markup = html({ disabled: true })
    expect(markup).toContain('<span id="personal-agent-character-note" class="text-xs text-muted-foreground">Turn on a character placement to choose a figure.</span>')
    expect(findGroup(CharacterPickerRow(props({ disabled: true })))!.props['aria-describedby']).toBe('personal-agent-character-description personal-agent-character-note')
    expect(html()).not.toContain('Turn on a character placement')
    expect(findGroup(CharacterPickerRow(props()))!.props['aria-describedby']).toBe('personal-agent-character-description')
  })

  it('shows_a_disabled_note_instead_of_tiles_when_the_catalogue_failed_to_load', () => {
    const markup = html({ loadFailed: true })
    expect(markup).toContain('Characters couldn&#x27;t load.')
    expect(radios(markup)).toHaveLength(0)
  })

  it('announces_the_load_failure_politely_and_drops_the_applies_at_once_claim', () => {
    const markup = html({ loadFailed: true })
    expect(markup).toMatch(/<span id="personal-agent-character-status" role="status"[^>]*>Characters couldn&#x27;t load\.<\/span>/)
    expect(markup).not.toContain('Applies at once.')
    expect(markup).toContain('The figure every placement shows.')
  })

  it('keeps_one_status_element_mounted_and_swaps_its_text_across_load_states', () => {
    const statusText = (overrides: Partial<CharacterPickerRowProps>) => html(overrides).match(/<span id="personal-agent-character-status" role="status"[^>]*>([^<]*)<\/span>/)?.[1]
    expect(statusText({})).toBe('')
    expect(statusText({ loading: true, characters: [] })).toBe('Loading characters…')
    expect(statusText({ loadFailed: true })).toBe('Characters couldn&#x27;t load.')
    expect(statusText({ loadFailed: true, retrying: true })).toBe('Loading characters…')
    expect(statusText({ loadFailed: true, failedAgain: true })).toBe('Still couldn&#x27;t load.')
    expect(statusText({ loadFailed: true, failedAgain: true, retrying: true })).toBe('Loading characters…')
  })

  it('marks_the_control_area_busy_only_while_the_catalogue_loads', () => {
    expect(html({ loading: true, characters: [] })).toContain('aria-busy="true"')
    expect(html()).not.toContain('aria-busy="true"')
  })

  it('reserves_two_label_lines_on_the_placeholder_and_the_real_tile_and_dims_a_disabled_placeholder', () => {
    const placeholder = html({ loading: true, characters: [], disabled: true })
    expect(placeholder).toMatch(/class="[^"]*\bh-8\b[^"]*w-3\/4/)
    expect(placeholder).toMatch(/<div aria-hidden="true" class="grid[^"]*opacity-50/)
    expect(html({ loading: true, characters: [] })).not.toMatch(/<div aria-hidden="true" class="grid[^"]*opacity-50/)
    expect(html()).toMatch(/<span class="[^"]*\bmin-h-8\b[^"]*">Bolt<\/span>/)
  })

  it('offers_a_retry_button_only_after_a_load_failure_and_it_runs_the_load_again', () => {
    const onRetry = vi.fn()
    const retry = findButton(CharacterPickerRow(props({ loadFailed: true, onRetry })))!
    expect(retry.props.children).toBe('Retry')
    retry.props.onClick!({} as never)
    expect(onRetry).toHaveBeenCalledOnce()
    expect(findButton(CharacterPickerRow(props()), 'Retry')).toBeUndefined()
  })

  it('marks_the_retry_button_busy_while_the_retry_is_in_flight', () => {
    expect(findButton(CharacterPickerRow(props({ loadFailed: true, retrying: true, onRetry: vi.fn() })))!.props.loading).toBe(true)
    expect(findButton(CharacterPickerRow(props({ loadFailed: true, onRetry: vi.fn() })))!.props.loading).toBeFalsy()
  })

  it('wraps_the_short_name_anywhere_instead_of_clamping_or_truncating_it', () => {
    // Mutation: put `line-clamp-2` back; a 40-character short name would lose its tail with no way to read it.
    const markup = html({ characters: [{ id: 'long-1', name: 'Long', shortName: 'x'.repeat(40) }] })
    expect(markup).toMatch(new RegExp(`<span class="[^"]*\\[overflow-wrap:anywhere\\][^"]*">${'x'.repeat(40)}</span>`))
    expect(markup).not.toContain('line-clamp-2')
    expect(markup).not.toMatch(/<span class="[^"]*\btruncate\b/)
  })

  it('keeps_the_first_load_status_off_screen_so_the_placeholder_row_does_not_grow', () => {
    expect(html({ loading: true, characters: [] })).toMatch(/<span id="personal-agent-character-status" role="status" class="sr-only">Loading characters…<\/span>/)
  })

  it('names_a_tile_by_its_visible_short_name_so_the_label_in_the_accessible_name_matches', () => {
    const characters = [{ id: 'bot-9', name: 'The Great Automaton', shortName: 'Gizmo' }]
    const markup = html({ characters, storedId: 'bot-9', defaultCharacterId: 'bot-9' })
    const label = radios(markup)[0]!.match(/aria-label="([^"]*)"/)?.[1]
    expect(label).toBe('Gizmo')
    expect(markup).toContain('>Gizmo</span>')
  })

  it('gives_a_tile_no_title_and_describes_it_by_an_off_screen_full_name', () => {
    // Mutation: bring `title` back; a hover tooltip would repeat the visible short name and never reach the full one.
    const markup = html()
    expect(markup).not.toMatch(/<button[^>]*role="radio"[^>]*\stitle=/)
    const bolt = radios(markup)[0]!
    const describedBy = bolt.match(/aria-describedby="([^"]*)"/)?.[1]
    expect(describedBy).toBeDefined()
    expect(markup).toContain(`<span id="${describedBy}" class="sr-only">${CHARACTERS[0]!.name}</span>`)
  })

  it('skips_the_description_when_the_full_name_adds_nothing_to_the_short_one', () => {
    const markup = html({ characters: [{ id: 'same-1', name: 'Gizmo', shortName: 'Gizmo' }] })
    expect(radios(markup)[0]).not.toContain('aria-describedby')
  })

  it('backs_the_ring_with_the_hover_and_disabled_tile_surface', () => {
    const ring = html().match(/<span class="[^"]*absolute top-1 left-1[^"]*"/)![0]
    expect(ring).toContain('group-hover/radio-item:bg-muted')
    expect(ring).toContain('group-disabled/radio-item:bg-background')
  })

  it('keeps_the_image_well_square_and_clears_the_ring_corner_with_top_padding', () => {
    const markup = html()
    // The Add avatar tile is the seventh cell and shares the well.
    expect(markup.match(/<span class="[^"]*aspect-square h-auto[^"]*"/g)).toHaveLength(7)
    for (const tag of radios(markup)) expect(tag).toContain('pt-6')
  })

  it('draws_a_same_grid_placeholder_instead_of_tiles_while_the_catalogue_loads', () => {
    const GRID = 'grid grid-cols-3 gap-2 @xl:grid-cols-6'
    const loading = html({ loading: true, characters: [] })
    expect(radios(loading)).toHaveLength(0)
    expect(loading.match(/data-testid="character-picker-placeholder"/g)).toHaveLength(7)
    expect(loading).toContain(GRID)
    expect(html()).toContain(GRID)
    expect(loading).toContain('Applies at once.')
  })

  it('keeps_the_disabled_note_in_the_placeholder_so_the_row_height_matches_the_loaded_row', () => {
    expect(html({ loading: true, characters: [], disabled: true })).toContain('Turn on a character placement to choose a figure.')
    expect(html({ loading: true, characters: [] })).not.toContain('Turn on a character placement')
  })

  it('labels_the_group_from_the_row_label_and_description', () => {
    const group = findGroup(CharacterPickerRow(props()))!
    expect(group.props['aria-labelledby']).toBe('personal-agent-character-label')
    expect(group.props['aria-describedby']).toBe('personal-agent-character-description')
    expect(html()).toContain('The figure every placement shows. Applies at once.')
  })

  it('Given a user pack, When rendered, Then its tile follows the bundled ones and is named with "Yours" for a screen reader only', () => {
    const markup = html({ characters: [...CHARACTERS, USER_PACK], frameUrls: { 'mine-1': 'data:image/png;base64,AAAA' } })
    const tiles = radios(markup)
    expect(tiles).toHaveLength(7)
    expect(tiles.map((t) => t.match(/aria-label="([^"]*)"/)?.[1]).slice(5)).toEqual(['Halo', 'Mine, Yours'])
    expect(markup).not.toContain('>Yours<')
    expect(markup).toContain('src="data:image/png;base64,AAAA"')
    expect(markup).toContain('>Mine</span>')
  })

  it('Given a user pack, When rendered, Then the accessible name is the short name and "Yours"', () => {
    const pack = { id: 'rv-1', name: 'Rivet the Rascal', shortName: 'Scamp', source: 'user' as const }
    expect(radios(html({ characters: [pack], storedId: 'rv-1' }))[0]).toContain('aria-label="Scamp, Yours"')
  })

  it('Given many user packs, When rendered, Then every tile is in the one wrapping grid with no virtualisation', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `p-${i}`, name: `Pack ${i}`, shortName: `P${i}`, source: 'user' as const }))
    const markup = html({ characters: [...CHARACTERS, ...many] })
    expect(radios(markup)).toHaveLength(26)
    expect(markup.match(/grid grid-cols-3 gap-2/g)).toHaveLength(1)
  })

  it('Given rejected packs and a folder error, When rendered, Then the footer receives them and the folder handler', () => {
    const rejected = [{ folder: 'bad', file: 'idle.png', reason: 'missing' }]
    const onShowFolder = vi.fn()
    const footer = findFooter(CharacterPickerRow(props({ rejected, folderError: 'nope', showingFolder: true, onShowFolder })))!
    expect(footer.props).toMatchObject({ rejected, folderError: 'nope', showingFolder: true, onShowFolder, loading: false })
  })

  it('Given a stored id that is not in the list, When rendered, Then the footer is told which pack is missing', () => {
    expect(findFooter(CharacterPickerRow(props({ storedId: 'gone-1' })))!.props.missingId).toBe('gone-1')
    expect(findFooter(CharacterPickerRow(props({ storedId: 'bot-2' })))!.props.missingId).toBeUndefined()
    expect(findFooter(CharacterPickerRow(props()))!.props.missingId).toBeUndefined()
  })

  it('Given a missing pack note, When rendered, Then the tile group is described by the note too', () => {
    const describedBy = (overrides: Partial<CharacterPickerRowProps>) => findGroup(CharacterPickerRow(props(overrides)))!.props['aria-describedby']
    expect(describedBy({ storedId: 'gone-1' })).toBe('personal-agent-character-description personal-agent-character-missing')
    expect(describedBy({ storedId: 'gone-1', disabled: true })).toBe('personal-agent-character-description personal-agent-character-note personal-agent-character-missing')
    expect(describedBy({ storedId: 'bot-2' })).toBe('personal-agent-character-description')
    expect(findFooter(CharacterPickerRow(props({ storedId: 'gone-1' })))!.props.missingNoteId).toBe('personal-agent-character-missing')
  })

  it('Given the catalogue is loading, When rendered, Then the footer is there with its button disabled so nothing shifts', () => {
    const footer = findFooter(CharacterPickerRow(props({ loading: true, characters: [] })))!
    expect(footer.props.loading).toBe(true)
    expect(html({ loading: true, characters: [] })).toContain('How to make a character pack')
  })

  it('Given the catalogue failed to load, When rendered, Then there is no footer', () => {
    expect(findFooter(CharacterPickerRow(props({ loadFailed: true, characters: [] })))).toBeUndefined()
  })

  it('Given no user packs and nothing rejected, When rendered, Then there is no extra empty state', () => {
    const markup = html()
    expect(markup).not.toMatch(/\bno (character|user)/i)
    expect(markup).not.toContain('data-slot="inline-status"')
  })
})

describe('tileAccessibleName', () => {
  it.each([
    ['Halo', 'Halo'],
    ['  Gizmo ', 'Gizmo'],
    ['Two   Words', 'Two Words']
  ])('tidies_the_short_name_%#', (shortName, expected) => {
    expect(tileAccessibleName(shortName)).toBe(expected)
  })
})

describe('resolveSelectedCharacterId', () => {
  it('falls_back_to_the_default_for_an_absent_or_unknown_id_and_keeps_a_known_one', () => {
    expect(resolveSelectedCharacterId(CHARACTERS, 'bot-1', undefined)).toBe('bot-1')
    expect(resolveSelectedCharacterId(CHARACTERS, 'bot-1', 'gone')).toBe('bot-1')
    expect(resolveSelectedCharacterId(CHARACTERS, 'bot-1', 'bot-4')).toBe('bot-4')
  })
})

describe('storedCharacterMissingId', () => {
  it.each([
    [undefined, undefined],
    ['bot-2', undefined],
    ['mine-1', undefined],
    ['gone-1', 'gone-1']
  ])('Given the stored id %s with one user pack, When checked, Then the missing id is %s', (stored, expected) => {
    expect(storedCharacterMissingId([...CHARACTERS, USER_PACK], stored)).toBe(expected)
  })
})

describe('loadPickerCatalogue', () => {
  const view = { defaultCharacterId: 'bot-1', characters: CHARACTERS.slice(0, 3), rejected: [] }
  const apiWith = (getCharacters: () => Promise<unknown>) => ({ getCharacters }) as never
  const urlFor = async (id: string) => `/frames/${id}/idle.png`

  it('Given a rejected pack, When the catalogue reads, Then the rejected rows travel with it', async () => {
    const rejected = [{ folder: 'bad', file: 'idle.png', reason: 'not a PNG image' }]
    const loaded = await loadPickerCatalogue(apiWith(async () => ({ ok: true, value: { ...view, characters: [...view.characters, USER_PACK], rejected } })), urlFor)
    expect(loaded?.catalogue.rejected).toEqual(rejected)
    expect(loaded?.frameUrls['mine-1']).toBe('/frames/mine-1/idle.png')
  })
  it('Given the catalogue reads, When every frame loads, Then it returns the characters and every idle URL', async () => {
    const loaded = await loadPickerCatalogue(apiWith(async () => ({ ok: true, value: view })), urlFor)
    expect(loaded?.catalogue).toEqual({ defaultCharacterId: 'bot-1', characters: view.characters, rejected: [] })
    expect(loaded?.frameUrls).toEqual({ 'bot-1': '/frames/bot-1/idle.png', 'bot-2': '/frames/bot-2/idle.png', 'bot-3': '/frames/bot-3/idle.png' })
  })

  it('Given the catalogue is not ok, When loading, Then it returns null', async () => {
    expect(await loadPickerCatalogue(apiWith(async () => ({ ok: false, error: { code: 'internal' } })), urlFor)).toBeNull()
  })

  it('Given the catalogue read rejects, When loading, Then it returns null instead of rejecting', async () => {
    expect(await loadPickerCatalogue(apiWith(() => Promise.reject(new Error('bridge down'))), urlFor)).toBeNull()
  })

  it('Given one frame fails, When loading, Then the other tiles keep their frames', async () => {
    const loaded = await loadPickerCatalogue(
      apiWith(async () => ({ ok: true, value: view })),
      async (id) => (id === 'bot-2' ? Promise.reject(new Error('chunk failed')) : urlFor(id))
    )
    expect(loaded?.frameUrls).toEqual({ 'bot-1': '/frames/bot-1/idle.png', 'bot-3': '/frames/bot-3/idle.png' })
  })

  it('Given the view closes while the catalogue is in flight, When it resolves, Then nothing is returned and no frame is fetched', async () => {
    const controller = new AbortController()
    const loadUrl = vi.fn(urlFor)
    const pending = loadPickerCatalogue(apiWith(async () => ({ ok: true, value: view })), loadUrl, controller.signal)
    controller.abort()
    expect(await pending).toBeNull()
    expect(loadUrl).not.toHaveBeenCalled()
  })

  it('Given the view closes while frames load, When they settle, Then nothing is returned', async () => {
    const controller = new AbortController()
    const loaded = loadPickerCatalogue(apiWith(async () => ({ ok: true, value: view })), async (id) => {
      controller.abort()
      return urlFor(id)
    }, controller.signal)
    expect(await loaded).toBeNull()
  })

  it('Given some ids are already held, When loading, Then only the others are fetched and the held URLs are kept', async () => {
    const loadUrl = vi.fn(urlFor)
    const loaded = await loadPickerCatalogue(apiWith(async () => ({ ok: true, value: { ...view, characters: [...view.characters, USER_PACK] } })), loadUrl, undefined, { 'bot-1': '/held/bot-1.png', 'bot-2': '/held/bot-2.png', 'bot-3': '/held/bot-3.png' })
    expect(loadUrl.mock.calls.map(([id]) => id)).toEqual(['mine-1'])
    expect(loaded?.frameUrls).toEqual({ 'bot-1': '/held/bot-1.png', 'bot-2': '/held/bot-2.png', 'bot-3': '/held/bot-3.png', 'mine-1': '/frames/mine-1/idle.png' })
  })

  it('Given a held URL belongs to a pack that has gone, When loading, Then it is not carried over', async () => {
    const loaded = await loadPickerCatalogue(apiWith(async () => ({ ok: true, value: view })), urlFor, undefined, { 'gone-1': '/held/gone-1.png' })
    expect(Object.keys(loaded!.frameUrls)).not.toContain('gone-1')
  })
})

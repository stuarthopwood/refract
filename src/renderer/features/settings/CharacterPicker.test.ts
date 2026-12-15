// No jsdom: the row is a pure function of its props, so it is rendered to a string for markup and called
// directly for the group's props (the container's catalog and frame loading are plain effects around it).
import { createElement, isValidElement } from 'react'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { RadioGroup } from '@/components/ui/radio-group'
import { CharacterPickerRow, loadPickerCatalogue, resolveSelectedCharacterId } from './CharacterPicker'
import type { CharacterPickerRowProps } from './CharacterPicker'

vi.mock('../character/characterAssets', () => ({ loadCharacterFrameUrl: vi.fn(async () => '') }))
// The renderer state barrel touches `window` on import; the row under test never reads the store.
vi.mock('@/state', () => ({ useSettingsStore: vi.fn() }))

const CHARACTERS = [
  { id: 'bot-1', name: 'Bolt' },
  { id: 'bot-2', name: 'Cog' },
  { id: 'bot-3', name: 'Pixel' },
  { id: 'bot-4', name: 'Rivet' },
  { id: 'girl-1', name: 'Juno' },
  { id: 'holo-1', name: 'Halo' }
]

function props(overrides: Partial<CharacterPickerRowProps> = {}): CharacterPickerRowProps {
  return {
    characters: CHARACTERS,
    defaultCharacterId: 'bot-1',
    storedId: undefined,
    frameUrls: Object.fromEntries(CHARACTERS.map((c) => [c.id, `/frames/${c.id}/idle.png`])),
    disabled: false,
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

const html = (overrides: Partial<CharacterPickerRowProps> = {}) => renderToStaticMarkup(createElement(CharacterPickerRow, props(overrides)))
const radios = (markup: string) => [...markup.matchAll(/<button[^>]*role="radio"[^>]*>/g)].map((m) => m[0])
const valueOf = (tag: string) => tag.match(/value="([^"]*)"/)?.[1]
const checkedValues = (markup: string) => radios(markup).filter((t) => t.includes('aria-checked="true"')).map(valueOf)
const isDisabled = (tag: string) => /\sdisabled(=|\s|>)/.test(tag)

describe('CharacterPickerRow (#2512, FR-021)', () => {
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

  it('shows_each_idle_frame_as_a_decorative_undraggable_image_and_the_visible_name', () => {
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
  })

  it('keeps_the_tile_well_and_omits_the_image_until_its_frame_has_loaded', () => {
    const markup = html({ frameUrls: { 'bot-2': '/frames/bot-2/idle.png' } })
    expect(markup.match(/<img[^>]*>/g)).toHaveLength(1)
    expect(markup.match(/size-14/g)).toHaveLength(6)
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

  it('names_a_truncated_character_in_its_title', () => {
    expect(html()).toContain('title="Bolt"')
  })

  it('labels_the_group_from_the_row_label_and_description', () => {
    const group = findGroup(CharacterPickerRow(props()))!
    expect(group.props['aria-labelledby']).toBe('personal-agent-character-label')
    expect(group.props['aria-describedby']).toBe('personal-agent-character-description')
    expect(html()).toContain('The figure every placement shows. Applies at once.')
  })
})

describe('resolveSelectedCharacterId', () => {
  it('falls_back_to_the_default_for_an_absent_or_unknown_id_and_keeps_a_known_one', () => {
    expect(resolveSelectedCharacterId(CHARACTERS, 'bot-1', undefined)).toBe('bot-1')
    expect(resolveSelectedCharacterId(CHARACTERS, 'bot-1', 'gone')).toBe('bot-1')
    expect(resolveSelectedCharacterId(CHARACTERS, 'bot-1', 'bot-4')).toBe('bot-4')
  })
})

describe('loadPickerCatalogue', () => {
  const view = { defaultCharacterId: 'bot-1', characters: CHARACTERS.slice(0, 3) }
  const apiWith = (getCharacters: () => Promise<unknown>) => ({ getCharacters }) as never
  const urlFor = async (id: string) => `/frames/${id}/idle.png`

  it('Given the catalogue reads, When every frame loads, Then it returns the characters and every idle URL', async () => {
    const loaded = await loadPickerCatalogue(apiWith(async () => ({ ok: true, value: view })), urlFor)
    expect(loaded?.catalogue).toEqual({ defaultCharacterId: 'bot-1', characters: view.characters })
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
})

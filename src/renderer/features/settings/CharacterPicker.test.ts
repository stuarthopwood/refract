// No jsdom: the row is a pure function of its props, so it is rendered to a string for markup and called
// directly for the group's props (the container's catalog and frame loading are plain effects around it).
import { createElement, isValidElement } from 'react'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { RadioGroup } from '@/components/ui/radio-group'
import { CharacterPickerRow, resolveSelectedCharacterId } from './CharacterPicker'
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

  it('disables_every_radio_and_dims_the_row_while_the_character_is_hidden', () => {
    const markup = html({ disabled: true })
    expect(radios(markup).every(isDisabled)).toBe(true)
    expect(markup).toMatch(/id="personal-agent-character-label"[^>]*>Character</)
    expect(markup.match(/opacity-50/g)!.length).toBeGreaterThanOrEqual(2)
  })

  it('leaves_every_radio_enabled_while_the_character_is_shown', () => {
    expect(radios(html()).some(isDisabled)).toBe(false)
  })

  it('labels_the_group_from_the_row_label_and_description', () => {
    const group = findGroup(CharacterPickerRow(props()))!
    expect(group.props['aria-labelledby']).toBe('personal-agent-character-label')
    expect(group.props['aria-describedby']).toBe('personal-agent-character-description')
    expect(html()).toContain('The figure shown in the corner of the chat. Applies at once.')
  })
})

describe('resolveSelectedCharacterId', () => {
  it('falls_back_to_the_default_for_an_absent_or_unknown_id_and_keeps_a_known_one', () => {
    expect(resolveSelectedCharacterId(CHARACTERS, 'bot-1', undefined)).toBe('bot-1')
    expect(resolveSelectedCharacterId(CHARACTERS, 'bot-1', 'gone')).toBe('bot-1')
    expect(resolveSelectedCharacterId(CHARACTERS, 'bot-1', 'bot-4')).toBe('bot-4')
  })
})

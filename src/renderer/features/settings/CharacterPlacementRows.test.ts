// No jsdom: the rows are rendered to a string with a stub settings store, then the size groups are read back by id.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CharacterPlacementRows } from './CharacterPlacementRows'

vi.mock('@/state', () => ({
  useSettingsStore: vi.fn((select: (state: unknown) => unknown) => select({ settings: {}, setPersonalAgentCharacter: vi.fn(), setPersonalAgentCharacterPlacement: vi.fn(), setPersonalAgentCharacterSize: vi.fn() }))
}))

const markup = renderToStaticMarkup(createElement(CharacterPlacementRows))
// SettingRow also emits `-label` and `-description` ids under the same prefix, so match only the four size names.
const sizeIds = (placement: string) => [...markup.matchAll(new RegExp(`id="character-size-${placement}-(small|medium|large|xlarge)"`, 'g'))].map((m) => m[1])
const ariaLabelOf = (placement: string, size: string) => markup.match(new RegExp(`id="character-size-${placement}-${size}"[^>]*aria-label="([^"]*)"`))?.[1]
const descriptionOf = (placement: string) => markup.match(new RegExp(`id="character-size-${placement}-description"[^>]*>([^<]*)<`))?.[1]

describe('CharacterPlacementRows sizes', () => {
  it('offers_extra_large_in_the_chat_corner_only', () => {
    // Mutation: share one option list; a list placement would offer a size its slot silently caps at 256.
    expect(sizeIds('corner')).toEqual(['small', 'medium', 'large', 'xlarge'])
    expect(sizeIds('row')).toEqual(['small', 'medium', 'large'])
    expect(sizeIds('footer')).toEqual(['small', 'medium', 'large'])
  })

  it('names_the_extra_large_option_with_its_pixel_size_for_a_screen_reader', () => {
    expect(ariaLabelOf('corner', 'xlarge')).toBe('Extra large, 384 pixels')
    expect(markup).toContain('>Extra large</button>')
  })

  it('mentions_extra_large_in_the_corner_description_but_not_the_list_ones', () => {
    expect(descriptionOf('corner')).toContain('Extra large 384 px')
    expect(descriptionOf('row')).not.toContain('Extra large')
    expect(descriptionOf('footer')).not.toContain('Extra large')
  })

  it('says_the_corner_character_is_hidden_when_the_pane_is_narrow_or_the_window_is_short', () => {
    expect(descriptionOf('corner')).toContain('Hidden when the chat pane is narrow or the window is short.')
  })
})

import { describe, expect, it } from 'vitest'
import { characterPlacementOn, characterSizeIn, characterSizeOf } from './characterPlacements'
import type { Settings } from './model'

const older = {} as Settings

describe('character placement selectors', () => {
  it('reads_an_older_settings_object_as_corner_on_row_and_footer_off_and_every_size_medium', () => {
    expect(characterPlacementOn(older, 'corner')).toBe(true)
    expect(characterPlacementOn(older, 'row')).toBe(false)
    expect(characterPlacementOn(older, 'footer')).toBe(false)
    for (const placement of ['corner', 'row', 'footer'] as const) expect(characterSizeIn(older, placement)).toBe('medium')
  })

  it('reads_each_stored_switch_and_size_for_its_own_placement', () => {
    const settings = {
      personalAgentCharacter: false,
      personalAgentCharacterRow: true,
      personalAgentCharacterFooter: true,
      personalAgentCharacterCornerSize: 'small',
      personalAgentCharacterRowSize: 'large',
      personalAgentCharacterFooterSize: 'small'
    } as Settings
    expect(characterPlacementOn(settings, 'corner')).toBe(false)
    expect(characterPlacementOn(settings, 'row')).toBe(true)
    expect(characterPlacementOn(settings, 'footer')).toBe(true)
    expect(characterSizeIn(settings, 'corner')).toBe('small')
    expect(characterSizeIn(settings, 'row')).toBe('large')
    expect(characterSizeIn(settings, 'footer')).toBe('small')
  })

  it('reads_an_invalid_stored_size_as_medium', () => {
    for (const bad of ['huge', 'Large', 128, null, undefined, {}]) expect(characterSizeOf(bad)).toBe('medium')
    expect(characterSizeIn({ personalAgentCharacterRowSize: 'huge' } as unknown as Settings, 'row')).toBe('medium')
  })

  it('keeps_xlarge_for_the_corner_and_reads_it_as_large_in_a_list_placement', () => {
    const settings = {
      personalAgentCharacterCornerSize: 'xlarge',
      personalAgentCharacterRowSize: 'xlarge',
      personalAgentCharacterFooterSize: 'xlarge'
    } as Settings
    expect(characterSizeOf('xlarge')).toBe('xlarge')
    expect(characterSizeIn(settings, 'corner')).toBe('xlarge')
    expect(characterSizeIn(settings, 'row')).toBe('large')
    expect(characterSizeIn(settings, 'footer')).toBe('large')
  })
})

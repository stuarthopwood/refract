import type { CharacterSize, Settings } from './model'
import type { CharacterPlacement, CharacterSizePlacement } from './ipc-avatar'

const SIZES: readonly CharacterSize[] = ['small', 'medium', 'large']

/** A stored size from an older file, a hand edit or a newer build reads as medium. */
export function characterSizeOf(value: unknown): CharacterSize {
  return SIZES.find((size) => size === value) ?? 'medium'
}

/** The corner defaults on; the row and footer placements default off. */
export function characterPlacementOn(settings: Settings, placement: 'corner' | CharacterPlacement): boolean {
  if (placement === 'corner') return settings.personalAgentCharacter ?? true
  return (placement === 'row' ? settings.personalAgentCharacterRow : settings.personalAgentCharacterFooter) ?? false
}

export function characterSizeIn(settings: Settings, placement: CharacterSizePlacement): CharacterSize {
  if (placement === 'corner') return characterSizeOf(settings.personalAgentCharacterCornerSize)
  return characterSizeOf(placement === 'row' ? settings.personalAgentCharacterRowSize : settings.personalAgentCharacterFooterSize)
}

/** The picker applies to every placement, so it is usable while any one is on. */
export function anyCharacterPlacementOn(settings: Settings): boolean {
  return (['corner', 'row', 'footer'] as const).some((placement) => characterPlacementOn(settings, placement))
}

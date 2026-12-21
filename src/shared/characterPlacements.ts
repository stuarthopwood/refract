import type { CharacterSize, Settings } from './model'
import type { CharacterPlacement, CharacterSizePlacement } from './ipc-avatar'

const SIZES: readonly CharacterSize[] = ['small', 'medium', 'large', 'xlarge']

/** A stored size from an older file, a hand edit or a newer build reads as medium. */
export function characterSizeOf(value: unknown): CharacterSize {
  return SIZES.find((size) => size === value) ?? 'medium'
}

/** The corner defaults on; the row and footer placements default off. */
export function characterPlacementOn(settings: Settings, placement: 'corner' | CharacterPlacement): boolean {
  if (placement === 'corner') return settings.personalAgentCharacter ?? true
  return (placement === 'row' ? settings.personalAgentCharacterRow : settings.personalAgentCharacterFooter) ?? false
}

/** Extra large is a corner size; a list placement has no room for it, so it reads as large there. */
export function characterSizeIn(settings: Settings, placement: CharacterSizePlacement): CharacterSize {
  if (placement === 'corner') return characterSizeOf(settings.personalAgentCharacterCornerSize)
  const size = characterSizeOf(placement === 'row' ? settings.personalAgentCharacterRowSize : settings.personalAgentCharacterFooterSize)
  return size === 'xlarge' ? 'large' : size
}

/** The picker applies to every placement, so it is usable while any one is on. */
export function anyCharacterPlacementOn(settings: Settings): boolean {
  return (['corner', 'row', 'footer'] as const).some((placement) => characterPlacementOn(settings, placement))
}

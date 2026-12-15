import type { CharacterSize } from '../../../shared/model'

const SIZE_PX: Record<CharacterSize, number> = { small: 64, medium: 128, large: 256 }
// Every step divides 512, so the 512 px sprite downscales by a whole factor and stays crisp.
const BACKING_SIZES = [64, 128, 256, 512] as const
const FIT_SIZES = [256, 128, 64, 32, 16, 8] as const
const MAX_DPR = 2

export function sizeToPx(size: CharacterSize): number {
  return SIZE_PX[size]
}

/** The smallest backing store that covers `cssPx` at the device ratio (counted to 2), capped at 512. */
export function backingSize(cssPx: number, dpr: number): number {
  const wanted = cssPx * Math.min(Math.max(dpr, 1), MAX_DPR)
  return BACKING_SIZES.find((size) => size >= wanted) ?? 512
}

/** The largest step that fits both the chosen size and the slot; never below 8. */
export function fitSize(chosenPx: number, slotWidthPx: number): number {
  const limit = Math.min(chosenPx, slotWidthPx)
  return FIT_SIZES.find((size) => size <= limit) ?? 8
}

/** The CSS size a list slot draws: the chosen size until the slot is measured, then the largest step that fits its width. */
export function slotSizePx(chosenPx: number, slotWidthPx: number | null): number {
  return slotWidthPx === null ? chosenPx : fitSize(chosenPx, slotWidthPx)
}

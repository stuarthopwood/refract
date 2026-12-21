import type { CharacterSize } from '../../../shared/model'

const SIZE_PX: Record<CharacterSize, number> = { small: 64, medium: 128, large: 256, xlarge: 384 }
// 64, 128 and 256 divide 512, so those downscales are whole-factor and crisp; the 384 px size draws from the 512 px store with smoothing.
const BACKING_SIZES = [64, 128, 256, 512] as const
const FIT_SIZES = [256, 128, 64, 32] as const
const MAX_DPR = 2

export function sizeToPx(size: CharacterSize): number {
  return SIZE_PX[size]
}

/** The smallest backing store that covers `cssPx` at the device ratio (counted to 2), capped at 512. */
export function backingSize(cssPx: number, dpr: number): number {
  const wanted = cssPx * Math.min(Math.max(dpr, 1), MAX_DPR)
  return BACKING_SIZES.find((size) => size >= wanted) ?? 512
}

/** Below this a character is not drawn at all. */
export const MIN_CHARACTER_PX = 32
/** Each Session list slot may take this share of the list's height, so a row and a footer together stay within half. */
export const SLOT_HEIGHT_SHARE = 0.25

/** The largest step that fits the chosen size, the slot width and the height budget; 0 below `MIN_CHARACTER_PX`. */
export function fitSize(chosenPx: number, slotWidthPx: number, slotHeightPx = Number.POSITIVE_INFINITY): number {
  const limit = Math.min(chosenPx, slotWidthPx, slotHeightPx)
  return FIT_SIZES.find((size) => size <= limit) ?? 0
}

/** The height budget of one list slot for a list `navHeightPx` tall, in whole CSS pixels. */
export function slotHeightBudget(navHeightPx: number): number {
  return Math.floor(navHeightPx * SLOT_HEIGHT_SHARE)
}

/** The CSS size a list slot draws, 0 for none: nothing until the slot is measured (so it never grows then shrinks), then the largest step that fits. */
export function slotSizePx(chosenPx: number, budget: { width: number; maxHeight: number } | null): number {
  return budget === null ? 0 : fitSize(chosenPx, budget.width, budget.maxHeight)
}

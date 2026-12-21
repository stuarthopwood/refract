import { describe, expect, it } from 'vitest'
import { backingSize, fitSize, sizeToPx, slotHeightBudget, slotSizePx } from './characterSize'

describe('sizeToPx', () => {
  it('maps_small_medium_large_and_xlarge_to_64_128_256_and_384', () => {
    expect([sizeToPx('small'), sizeToPx('medium'), sizeToPx('large'), sizeToPx('xlarge')]).toEqual([64, 128, 256, 384])
  })
})

describe('backingSize', () => {
  it.each([
    ['small', 64, [64, 128, 128, 128]],
    ['medium', 128, [128, 256, 256, 256]],
    ['large', 256, [256, 512, 512, 512]],
    ['xlarge', 384, [512, 512, 512, 512]]
  ] as const)('covers_%s_at_dpr_1_1.25_1.5_and_2', (_name, cssPx, expected) => {
    expect([1, 1.25, 1.5, 2].map((dpr) => backingSize(cssPx, dpr))).toEqual(expected)
  })

  it('caps_a_dpr_above_2_and_never_exceeds_512', () => {
    expect(backingSize(128, 3)).toBe(256)
    expect(backingSize(256, 4)).toBe(512)
    expect(backingSize(512, 2)).toBe(512)
  })

  it('always_returns_a_whole_divisor_of_512', () => {
    for (const cssPx of [8, 16, 32, 64, 128, 256]) {
      for (const dpr of [1, 1.25, 1.5, 2]) expect(512 % backingSize(cssPx, dpr)).toBe(0)
    }
  })
})

describe('fitSize', () => {
  it.each([
    [256, [32, 64, 64, 128, 256]],
    [128, [32, 64, 64, 128, 128]],
    [64, [32, 64, 64, 64, 64]]
  ] as const)('fits_chosen_%i_into_slots_of_40_64_100_200_and_300', (chosen, expected) => {
    expect([40, 64, 100, 200, 300].map((slot) => fitSize(chosen, slot))).toEqual(expected)
  })

  it('hides_below_the_32_px_floor', () => {
    expect([fitSize(256, 31), fitSize(256, 5), fitSize(256, 400, 31), fitSize(256, 400, 0)]).toEqual([0, 0, 0, 0])
  })

  it('always_returns_a_whole_divisor_of_512_or_zero', () => {
    for (const chosen of [64, 128, 256]) {
      for (const slot of [20, 40, 64, 100, 200, 300]) expect(512 % (fitSize(chosen, slot) || 512)).toBe(0)
    }
  })
})

describe('fitSize boundaries', () => {
  it.each([
    [32, 32],
    [63, 32],
    [64, 64],
    [127, 64],
    [128, 128]
  ])('given_a_height_budget_of_%i_px_draws_%i_px', (height, expected) => {
    expect(fitSize(256, 400, height)).toBe(expected)
  })

  it('draws_nothing_when_the_budget_of_a_127_px_tall_list_is_31_px_but_32_when_it_is_128_px_tall', () => {
    expect(slotSizePx(256, { width: 400, maxHeight: slotHeightBudget(127) })).toBe(0)
    expect(slotHeightBudget(128)).toBe(32)
  })
})

describe('slotHeightBudget', () => {
  it('takes_a_quarter_of_the_list_height_in_whole_pixels', () => {
    expect([480, 700, 800, 1080, 1001].map(slotHeightBudget)).toEqual([120, 175, 200, 270, 250])
  })
})

describe('slotSizePx', () => {
  it('draws_nothing_until_the_slot_is_measured', () => {
    expect(slotSizePx(256, null)).toBe(0)
  })

  // A row and a footer slot are both Large and share one list; each fits its own quarter of the list height.
  it.each([
    [700, 400, 128],
    [800, 400, 128],
    [1080, 400, 256],
    [1080, 200, 128],
    [1080, 60, 32],
    [480, 400, 64],
    [400, 400, 64],
    [120, 400, 0],
    [1080, 20, 0]
  ])('given_Large_in_a_list_%ipx_tall_and_a_slot_%ipx_wide_draws_%ipx', (navHeight, width, expected) => {
    const budget = { width, maxHeight: slotHeightBudget(navHeight) }
    expect(slotSizePx(256, budget)).toBe(expected)
  })

  it('keeps_a_row_and_a_footer_within_half_of_the_list_at_every_tested_height', () => {
    for (const navHeight of [480, 700, 800, 1080]) {
      const each = slotSizePx(256, { width: 400, maxHeight: slotHeightBudget(navHeight) })
      expect(each * 2).toBeLessThanOrEqual(navHeight / 2)
    }
  })
})

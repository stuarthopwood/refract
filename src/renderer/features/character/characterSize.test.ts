import { describe, expect, it } from 'vitest'
import { backingSize, fitSize, sizeToPx } from './characterSize'

describe('sizeToPx', () => {
  it('maps_small_medium_and_large_to_64_128_and_256', () => {
    expect([sizeToPx('small'), sizeToPx('medium'), sizeToPx('large')]).toEqual([64, 128, 256])
  })
})

describe('backingSize', () => {
  it.each([
    ['small', 64, [64, 128, 128, 128]],
    ['medium', 128, [128, 256, 256, 256]],
    ['large', 256, [256, 512, 512, 512]]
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

  it('stops_at_8_for_a_slot_narrower_than_8', () => {
    expect(fitSize(256, 5)).toBe(8)
  })

  it('always_returns_a_whole_divisor_of_512', () => {
    for (const chosen of [64, 128, 256]) {
      for (const slot of [40, 64, 100, 200, 300]) expect(512 % fitSize(chosen, slot)).toBe(0)
    }
  })
})

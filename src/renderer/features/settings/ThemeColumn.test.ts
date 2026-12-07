import { describe, expect, it } from 'vitest'
import { centeredScrollTop } from './ThemeColumn'

describe('centeredScrollTop', () => {
  it('puts_the_row_in_the_middle_of_the_viewport', () => {
    expect(centeredScrollTop(500, 40, 300)).toBe(370)
  })

  it('goes_negative_for_a_row_near_the_top_so_the_browser_clamps_it', () => {
    expect(centeredScrollTop(10, 40, 300)).toBe(-120)
  })
})

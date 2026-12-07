import { describe, expect, it } from 'vitest'
import { donutArcs, donutEntry } from './chart-donut'

describe('donutArcs', () => {
  it('shares_each_arc_by_its_fraction_of_the_positive_total', () => {
    expect(donutArcs([3, 1]).map((a) => a.share)).toEqual([0.75, 0.25])
  })

  it('draws_no_arc_for_a_zero_value_but_keeps_the_input_index_of_the_rest', () => {
    expect(donutArcs([0, 2, 0, 2]).map((a) => a.index)).toEqual([1, 3])
  })

  it('draws_nothing_when_no_value_is_positive', () => {
    expect(donutArcs([0, 0])).toEqual([])
    expect(donutArcs([])).toEqual([])
  })

  it('draws_one_slice_as_a_closed_ring_with_a_hole_instead_of_a_degenerate_arc', () => {
    const [arc] = donutArcs([5, 0])

    expect(arc?.share).toBe(1)
    expect(arc?.path.match(/M /g)).toHaveLength(2)
  })

  it('flags_a_slice_wider_than_half_the_ring_as_a_large_arc_on_the_outer_edge', () => {
    const [big, small] = donutArcs([3, 1])

    expect(big?.path).toMatch(/A 48 48 0 1 1/)
    expect(small?.path).toMatch(/A 48 48 0 0 1/)
  })

  it('anchors_the_first_slice_clockwise_from_twelve_oclock', () => {
    const [half] = donutArcs([1, 1])

    expect(half?.midX).toBeGreaterThan(50)
    expect(half?.midY).toBeCloseTo(50, 5)
  })
})

describe('donutEntry', () => {
  it('heads_the_tooltip_with_the_label_then_the_amount_and_the_share', () => {
    expect(donutEntry('Main', 3, 0.75, (n) => `$${n.toFixed(2)}`, (s) => `${s * 100}%`)).toEqual({
      heading: 'Main',
      lines: [
        { label: '', value: '$3.00' },
        { label: '', value: '75%' }
      ]
    })
  })
})

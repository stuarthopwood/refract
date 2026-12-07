import fixtureJson from '../../../../../src-tauri/src/checklist/fixtures/checklist-v2.json?raw'
import { describe, expect, it } from 'vitest'
import type { ChecklistFile } from '../../../../shared/checklist'
import { blockedBy, dependencyOptions, highlightFor, isWaiting, waitingLabel, waitingOn, wouldCycle, type DependencyNode } from './checklist-dependencies'

const node = (id: string, status: string, dependsOn: string[] = []): DependencyNode => ({ id, status, dependsOn })

// A chain (i1 -> i2) and a diamond (i3 -> i4, i5 -> i6).
const items = [
  node('i1', 'next'),
  node('i2', 'upcoming', ['i1']),
  node('i3', 'complete'),
  node('i4', 'upcoming', ['i3']),
  node('i5', 'upcoming', ['i3']),
  node('i6', 'upcoming', ['i4', 'i5'])
]

describe('checklist dependencies', () => {
  it('waits_only_on_incomplete_dependencies', () => {
    expect(waitingOn(node('i2', 'upcoming', ['i1']), items)).toEqual(['i1'])
    expect(waitingOn(node('i4', 'upcoming', ['i3']), items)).toEqual([])
    expect(waitingOn(node('i6', 'upcoming', ['i4', 'i5']), items)).toEqual(['i4', 'i5'])
  })

  it('a_complete_item_waits_on_nothing', () => {
    expect(waitingOn(node('x', 'complete', ['i1']), items)).toEqual([])
  })

  it('lists_the_items_blocked_by_one', () => {
    expect(blockedBy(items, 'i3')).toEqual(['i4', 'i5'])
    expect(blockedBy(items, 'i6')).toEqual([])
  })

  it('detects_self_and_chain_cycles', () => {
    expect(wouldCycle(items, 'i1', 'i1')).toBe(true)
    expect(wouldCycle(items, 'i1', 'i2')).toBe(true)
    expect(wouldCycle(items, 'i2', 'i1')).toBe(false)
  })

  it('highlights_both_directions_for_one_row', () => {
    const highlight = highlightFor(items, 'i4')
    expect([...highlight.dependsOn]).toEqual(['i3'])
    expect([...highlight.blocks]).toEqual(['i6'])
  })

  it('formats_the_waiting_line', () => {
    expect(waitingLabel(['i4', 'i5'])).toBe('Waiting on #i4, #i5')
  })
})

// The fixture Rust loads and saves in `store_load.test.rs`: its `waitingOn` is the value Rust derives, so the
// TypeScript helpers must reproduce it, and a loop is refused on the same graph.
const rustFixture = JSON.parse(fixtureJson) as ChecklistFile

describe('checklist dependencies against the shared Rust fixture', () => {
  const shared = rustFixture.active!.items

  it('derives_the_same_waitingOn_as_rust_for_every_item', () => {
    for (const item of shared) expect(waitingOn(item, shared), item.id).toEqual(item.waitingOn ?? [])
  })

  it('treats_an_item_as_waiting_exactly_when_rust_listed_a_waitingOn', () => {
    expect(shared.filter(isWaiting).map((item) => item.id)).toEqual(['i2', 'i5'])
  })

  it('refuses_the_loops_rust_refuses_and_allows_the_rest', () => {
    // i2 depends on i3 and i5 depends on i2, so i3 -> i2 and i3 -> i5 would close a loop.
    expect(wouldCycle(shared, 'i3', 'i2')).toBe(true)
    expect(wouldCycle(shared, 'i3', 'i5')).toBe(true)
    expect(wouldCycle(shared, 'i3', 'i3')).toBe(true)
    expect(wouldCycle(shared, 'i4', 'i5')).toBe(false)
    expect(wouldCycle(shared, 'i5', 'i3')).toBe(false)
  })
})

describe('dependencyOptions', () => {
  const texted = items.map((entry) => ({ ...entry, text: `Step ${entry.id}` }))

  it('lists_every_other_item_and_marks_the_chosen_ones', () => {
    const options = dependencyOptions(texted, 'i2', 10)
    expect(options.map((option) => option.id)).toEqual(['i1', 'i3', 'i4', 'i5', 'i6'])
    expect(options.filter((option) => option.selected).map((option) => option.id)).toEqual(['i1'])
  })

  it('disables_an_option_that_would_close_a_loop_and_says_why', () => {
    const [i2] = dependencyOptions(texted, 'i1', 10)
    expect(i2).toMatchObject({ id: 'i2', selected: false, disabledReason: 'Would make a loop: #i2 already depends on #i1.' })
  })

  it('keeps_a_chosen_option_removable_even_when_it_would_now_be_a_loop', () => {
    const looped = [{ ...texted[0]!, dependsOn: ['i2'] }, ...texted.slice(1)]
    expect(dependencyOptions(looped, 'i1', 10).find((option) => option.id === 'i2')).toMatchObject({ selected: true, disabledReason: null })
  })

  it('disables_the_rest_once_the_cap_is_reached_but_not_the_chosen', () => {
    const options = dependencyOptions(texted, 'i2', 1)
    expect(options.find((option) => option.id === 'i1')?.disabledReason).toBeNull()
    expect(options.find((option) => option.id === 'i3')?.disabledReason).toBe('An item can depend on at most 1 others.')
  })
})

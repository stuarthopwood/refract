import { describe, expect, it } from 'vitest'
import { blockedBy, highlightFor, waitingLabel, waitingOn, wouldCycle, type DependencyNode } from './checklist-dependencies'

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

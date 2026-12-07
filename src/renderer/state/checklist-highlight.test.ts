import { beforeEach, describe, expect, it } from 'vitest'
import { clearHighlightUnlessFocusWithin, highlightRows, selectRowHighlight, useChecklistHighlightStore } from './checklist-highlight'

// i2 waits on i1; i4 waits on i2 and i3 (a chain into a diamond join).
const items = [
  { id: 'i1', status: 'complete' },
  { id: 'i2', status: 'next', dependsOn: ['i1'] },
  { id: 'i3', status: 'upcoming' },
  { id: 'i4', status: 'upcoming', dependsOn: ['i2', 'i3'] }
]

beforeEach(() => useChecklistHighlightStore.getState().clear())

describe('highlightRows', () => {
  it('marks_what_the_row_waits_on_as_blocking_and_what_waits_on_it_as_depending', () => {
    expect(highlightRows(items, 'i2')).toEqual({ i1: { relation: 'blocks', of: 'i2' }, i4: { relation: 'depends on', of: 'i2' } })
  })

  it('marks_every_dependency_of_a_join', () => {
    expect(highlightRows(items, 'i4')).toEqual({ i2: { relation: 'blocks', of: 'i4' }, i3: { relation: 'blocks', of: 'i4' } })
  })

  it('marks_nothing_for_an_unrelated_or_unknown_item', () => {
    const lone = [{ id: 'i1', status: 'next' }]
    expect(highlightRows(lone, 'i1')).toEqual({})
    expect(highlightRows(items, 'i9')).toEqual({})
  })
})

describe('useChecklistHighlightStore', () => {
  it('a_row_reads_only_its_own_entry', () => {
    useChecklistHighlightStore.getState().show(items, 'i2')
    const state = useChecklistHighlightStore.getState()
    expect(selectRowHighlight(state, 'i1')).toEqual({ relation: 'blocks', of: 'i2' })
    expect(selectRowHighlight(state, 'i3')).toBeUndefined()
  })

  it('clear_removes_the_marks_and_keeps_the_same_state_when_nothing_was_shown', () => {
    useChecklistHighlightStore.getState().show(items, 'i2')
    useChecklistHighlightStore.getState().clear()
    const cleared = useChecklistHighlightStore.getState()
    expect(cleared.rows).toEqual({})
    useChecklistHighlightStore.getState().clear()
    expect(useChecklistHighlightStore.getState()).toBe(cleared)
  })
})

describe('clearHighlightUnlessFocusWithin', () => {
  const focused = {} as Node
  const insideRow = { contains: (node: Node | null) => node === focused }
  const elsewhere = { contains: () => false }

  it('clears_the_marks_when_the_pointer_leaves_and_focus_is_elsewhere', () => {
    useChecklistHighlightStore.getState().show(items, 'i2')
    clearHighlightUnlessFocusWithin(elsewhere, focused)
    expect(useChecklistHighlightStore.getState().rows).toEqual({})
  })

  it('keeps_the_marks_when_focus_is_still_inside_the_row', () => {
    useChecklistHighlightStore.getState().show(items, 'i2')
    clearHighlightUnlessFocusWithin(insideRow, focused)
    expect(selectRowHighlight(useChecklistHighlightStore.getState(), 'i1')).toEqual({ relation: 'blocks', of: 'i2' })
  })
})

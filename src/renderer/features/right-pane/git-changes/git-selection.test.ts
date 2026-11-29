import { describe, expect, it } from 'vitest'
import { EMPTY_SELECTION, clickRow, extend, isReplacedSelection, isSelected, range, reconcile, toggle } from './git-selection'

const ordered = ['a', 'b', 'c', 'd']

describe('git selection', () => {
  it('a_plain_click_clears_the_selection_and_sets_the_anchor', () => {
    const picked = toggle(EMPTY_SELECTION, 'changes', 'a')
    expect(picked.paths).toEqual(['a'])
    expect(clickRow('changes', 'c')).toEqual({ group: 'changes', paths: [], anchor: 'c' })
  })

  it('ctrl_click_toggles_one_row_in_and_out', () => {
    const one = toggle(EMPTY_SELECTION, 'changes', 'a')
    const two = toggle(one, 'changes', 'c')
    expect(two.paths).toEqual(['a', 'c'])
    expect(toggle(two, 'changes', 'a').paths).toEqual(['c'])
  })

  it('a_row_in_another_group_starts_a_fresh_selection', () => {
    const picked = toggle(toggle(EMPTY_SELECTION, 'changes', 'a'), 'staged', 'x')
    expect(picked).toEqual({ group: 'staged', paths: ['x'], anchor: 'x' })
  })

  it('shift_click_selects_the_rows_between_the_anchor_and_the_click_in_either_direction', () => {
    const anchored = clickRow('changes', 'b')
    expect(range(anchored, 'changes', 'd', ordered).paths).toEqual(['b', 'c', 'd'])
    expect(range(anchored, 'changes', 'a', ordered).paths).toEqual(['a', 'b'])
  })

  it('shift_click_without_an_anchor_in_this_group_selects_just_that_row', () => {
    expect(range(clickRow('staged', 'a'), 'changes', 'c', ordered).paths).toEqual(['c'])
  })

  it('shift_arrow_grows_the_range_from_the_focused_row_and_names_the_next_row_to_focus', () => {
    const first = extend(EMPTY_SELECTION, 'changes', ordered, 'b', 1)
    expect(first.selection.paths).toEqual(['b', 'c'])
    expect(first.target).toBe('c')
    const second = extend(first.selection, 'changes', ordered, 'c', 1)
    expect(second.selection.paths).toEqual(['b', 'c', 'd'])
    expect(extend(second.selection, 'changes', ordered, 'd', -1).selection.paths).toEqual(['b', 'c'])
  })

  it('shift_arrow_at_the_end_of_the_list_changes_nothing', () => {
    const picked = toggle(EMPTY_SELECTION, 'changes', 'd')
    expect(extend(picked, 'changes', ordered, 'd', 1)).toEqual({ selection: picked, target: null })
  })

  it('isSelected_is_scoped_to_the_group_so_a_partly_staged_file_marks_one_half', () => {
    const picked = toggle(EMPTY_SELECTION, 'changes', 'a')
    expect(isSelected(picked, 'changes', 'a')).toBe(true)
    expect(isSelected(picked, 'staged', 'a')).toBe(false)
  })

  it('reconcile_drops_vanished_rows_and_clears_when_none_remain', () => {
    const picked = { group: 'changes' as const, paths: ['a', 'b'], anchor: 'a' }
    const groups = { conflicts: [], staged: [], changes: [{ path: 'b' }], untracked: [] }
    expect(reconcile(picked, groups)).toEqual({ group: 'changes', paths: ['b'], anchor: 'b' })
    expect(reconcile(picked, { ...groups, changes: [] })).toEqual(EMPTY_SELECTION)
    expect(reconcile(picked, null)).toEqual(EMPTY_SELECTION)
  })

  it('isReplacedSelection_is_true_only_when_a_different_non_empty_pick_has_taken_over', () => {
    const acted = ['a', 'b']
    expect(isReplacedSelection({ group: 'changes', paths: ['a', 'b'], anchor: 'a' }, 'changes', acted)).toBe(false)
    expect(isReplacedSelection({ group: 'changes', paths: ['b', 'a'], anchor: 'b' }, 'changes', acted)).toBe(false)
    expect(isReplacedSelection(EMPTY_SELECTION, 'changes', acted)).toBe(false)
    expect(isReplacedSelection({ group: 'untracked', paths: ['u1'], anchor: 'u1' }, 'changes', acted)).toBe(true)
    expect(isReplacedSelection({ group: 'changes', paths: ['a'], anchor: 'a' }, 'changes', acted)).toBe(true)
  })
})

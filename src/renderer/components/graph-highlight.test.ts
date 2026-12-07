import { describe, expect, it } from 'vitest'
import { activeNode, edgeLook, graphHighlight, IDLE_POINTER, nextPointer, nodeLook, type GraphPointer } from './graph-highlight'

const item = (id: string, dependsOn: string[] = []) => ({ id, dependsOn })

// i5 waits on i3, i4 and i7; i6 waits on i3 and i4; i8 waits on i5, so hovering i3 reaches i5, i6 and i8 but never i4 or i7.
const demo = [item('i3'), item('i4'), item('i7'), item('i5', ['i3', 'i4', 'i7']), item('i6', ['i3', 'i4']), item('i8', ['i5'])]

describe('graphHighlight', () => {
  it('lights_the_hovered_step_what_waits_on_it_and_only_the_edges_between_them', () => {
    const lit = graphHighlight(demo, 'i3')
    expect([...(lit?.nodes ?? [])].sort()).toEqual(['i3', 'i5', 'i6', 'i8'])
    expect([...(lit?.edges ?? [])].sort()).toEqual(['i3>i5', 'i3>i6', 'i5>i8'])
  })

  it('lights_both_directions_from_a_step_in_the_middle', () => {
    const lit = graphHighlight(demo, 'i5')
    expect([...(lit?.nodes ?? [])].sort()).toEqual(['i3', 'i4', 'i5', 'i7', 'i8'])
    expect(lit?.edges.has('i7>i5')).toBe(true)
    expect(lit?.edges.has('i3>i6')).toBe(false)
  })

  it('lights_nothing_when_no_step_is_active', () => {
    expect(graphHighlight(demo, null)).toBeNull()
  })
})

describe('nodeLook and edgeLook', () => {
  const lit = graphHighlight(demo, 'i3')

  it('dims_every_step_and_edge_outside_the_chain', () => {
    expect(nodeLook(lit, 'i4', 'open')).toEqual({ lit: false, dimmed: true, faded: true })
    expect(nodeLook(lit, 'i5', 'open')).toEqual({ lit: true, dimmed: false, faded: false })
    expect(edgeLook(lit, 'i3>i5')).toBe('on')
    expect(edgeLook(lit, 'i7>i5')).toBe('dim')
  })

  it('dims_nothing_extra_when_nothing_is_active_but_still_mutes_a_complete_step', () => {
    expect(nodeLook(null, 'i4', 'open')).toEqual({ lit: false, dimmed: false, faded: false })
    expect(nodeLook(null, 'i4', 'complete')).toEqual({ lit: false, dimmed: true, faded: false })
    expect(edgeLook(null, 'i3>i5')).toBe('rest')
  })

  it('keeps_a_complete_step_muted_even_inside_the_chain', () => {
    expect(nodeLook(lit, 'i5', 'complete')).toEqual({ lit: true, dimmed: true, faded: false })
  })
})

describe('pointer and focus state', () => {
  const run = (...events: Parameters<typeof nextPointer>[1][]): GraphPointer => events.reduce(nextPointer, IDLE_POINTER)

  it('hover_alone_makes_the_hovered_step_active', () => {
    expect(activeNode(run({ type: 'enter', id: 'i3' }))).toBe('i3')
  })

  it('focus_wins_over_the_pointer', () => {
    expect(activeNode(run({ type: 'enter', id: 'i4' }, { type: 'focus', id: 'i3' }))).toBe('i3')
  })

  it('the_pointer_leaving_keeps_the_highlight_while_focus_is_still_inside', () => {
    expect(activeNode(run({ type: 'focus', id: 'i3' }, { type: 'enter', id: 'i4' }, { type: 'leave', id: 'i4' }))).toBe('i3')
  })

  it('blurring_with_the_pointer_still_over_a_node_falls_back_to_that_node', () => {
    expect(activeNode(run({ type: 'enter', id: 'i4' }, { type: 'focus', id: 'i3' }, { type: 'blur', id: 'i3' }))).toBe('i4')
  })

  it('nothing_is_active_once_the_pointer_has_left_and_focus_has_gone', () => {
    expect(activeNode(run({ type: 'enter', id: 'i3' }, { type: 'focus', id: 'i3' }, { type: 'leave', id: 'i3' }, { type: 'blur', id: 'i3' }))).toBeNull()
  })

  it('a_late_leave_from_a_step_the_pointer_already_left_does_not_clear_the_new_one', () => {
    expect(activeNode(run({ type: 'enter', id: 'i3' }, { type: 'enter', id: 'i4' }, { type: 'leave', id: 'i3' }))).toBe('i4')
    expect(activeNode(run({ type: 'focus', id: 'i3' }, { type: 'focus', id: 'i4' }, { type: 'blur', id: 'i3' }))).toBe('i4')
  })
})

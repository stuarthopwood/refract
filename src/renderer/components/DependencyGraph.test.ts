import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DependencyGraph, layoutGraph, type GraphItem } from './DependencyGraph'
import type { NodeState } from './NodeStatusIcon'

const item = (id: string, dependsOn: string[] = [], status = 'upcoming'): GraphItem => ({ id, text: `Task ${id}`, status, dependsOn })

// A chain (i1 -> i2 -> i4) and a diamond (i1 -> i2, i3 -> i4).
const diamond = [item('i1', [], 'complete'), item('i2', ['i1']), item('i3', ['i1']), item('i4', ['i2', 'i3'])]
const stateOf = (id: string): NodeState => (id === 'i1' ? 'complete' : 'open')

const graph = (items: GraphItem[], extra: Partial<Parameters<typeof DependencyGraph>[0]> = {}): ReactElement =>
  createElement(DependencyGraph, { items, stateOf, onOpenItem: vi.fn(), ...extra })
const render = (items: GraphItem[], extra: Partial<Parameters<typeof DependencyGraph>[0]> = {}) => renderToStaticMarkup(graph(items, extra))

describe('layoutGraph', () => {
  // a -> b -> c with a shortcut a -> c: the shortcut must not run through b.
  const shortcut = [item('a'), item('b', ['a']), item('c', ['a', 'b'])]

  it('keeps_the_grid_gaps_on_the_8px_grid', () => {
    const { nodes } = layoutGraph(diamond)
    expect((nodes.get('i2')?.x ?? 0) - (nodes.get('i1')?.x ?? 0) - 84).toBe(32)
    expect((nodes.get('i3')?.y ?? 0) - (nodes.get('i2')?.y ?? 0) - 24).toBe(16)
  })

  it('routes_a_skip_layer_edge_through_a_lane_above_every_node', () => {
    const { nodes, edges } = layoutGraph(shortcut)
    const skip = edges.find((edge) => edge.key === 'a>c')
    const topOfNodes = Math.min(...[...nodes.values()].map((at) => at.y))
    expect(skip?.trackY).toBeDefined()
    expect(skip?.trackY ?? Infinity).toBeLessThan(topOfNodes)
    expect(skip?.path).toContain('C')
    expect(edges.find((edge) => edge.key === 'a>b')?.trackY).toBeUndefined()
  })

  it('boxes_each_parallel_group_around_its_nodes_inside_the_grid_padding', () => {
    const { nodes, groups } = layoutGraph(diamond)
    expect(groups).toHaveLength(1)
    const box = groups[0]
    expect(box?.ids).toEqual(['i2', 'i3'])
    expect(box?.y).toBe((nodes.get('i2')?.y ?? 0) - 4)
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBe((nodes.get('i3')?.y ?? 0) + 24 + 4)
  })

  it('has_no_box_when_nothing_can_run_together', () => {
    expect(layoutGraph(shortcut).groups).toEqual([])
  })
})

describe('DependencyGraph', () => {
  const pair = [item('i1'), item('i2'), item('i3', ['i1', 'i2']), item('i4', ['i1', 'i2'])]

  it('says_so_when_there_are_no_dependencies', () => {
    expect(render([item('i1'), item('i2')])).toContain('No dependencies yet.')
  })

  it('hides_the_drawing_and_the_group_box_from_assistive_tech_and_keeps_one_button_per_node', () => {
    const html = render(pair)
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/)
    expect(html).toMatch(/<div aria-hidden="true" data-slot="parallel-bracket"/)
    expect(html.match(/<button/g)).toHaveLength(4)
  })

  it('names_each_node_with_its_id_words_and_state_so_colour_is_never_the_only_cue', () => {
    const html = render(diamond)
    expect(html).toContain('aria-label="Open #i1: Task i1, Complete"')
    expect(html).toContain('aria-label="Open #i2: Task i2, Open"')
  })

  it('mutes_a_complete_node_and_gives_each_node_its_own_state_icon', () => {
    const html = render(diamond)
    expect(html).toMatch(/<button[^>]*text-muted-foreground[^>]*>#i1</)
    expect(html.match(/data-slot="node-status-icon"/g)).toHaveLength(4)
    expect(html).toContain('data-state="complete"')
  })

  it('pads_the_scroll_box_so_a_focus_ring_is_not_clipped', () => {
    expect(render(diamond)).toMatch(/class="overflow-x-auto p-2"/)
  })

  it('gives_every_arrow_marker_an_id_unique_to_each_graph_and_looks_it_up_by_edge_look', () => {
    const html = render(diamond)
    const id = /<marker id="([^"]+)-rest"/.exec(html)?.[1]
    expect(id).toBeDefined()
    expect(id).not.toBe('dependency-arrow')
    expect(html).toContain(`url(#${id}-rest)`)
  })

  it('draws_no_highlight_or_dimming_until_a_node_is_hovered_or_focused', () => {
    const html = render(diamond)
    expect(html).not.toContain('data-lit')
    expect(html).not.toContain('outline-accent-text')
    expect(html).not.toMatch(/class="text-accent-text" marker-end/)
    expect(html.match(/class="text-foreground" marker-end/g)).toHaveLength(4)
  })

  it('renders_the_cards_under_the_drawing', () => {
    expect(render(diamond, { cards: createElement('section', null, 'CARDS') })).toMatch(/CARDS<\/section><\/div>/)
  })
})

describe('DependencyGraph Next marker', () => {
  it('marks_only_the_next_node_with_a_word_and_in_its_name', () => {
    const html = render(diamond, { nextId: 'i2' })
    expect(html).toContain('aria-label="Open #i2: Task i2, Open, next"')
    expect(html.match(/, next"/g)).toHaveLength(1)
    expect(html.match(/>Next</g)).toHaveLength(1)
  })

  it('marks_nothing_when_no_step_is_next', () => {
    const html = render(diamond, { nextId: null })
    expect(html).not.toContain(', next"')
    expect(html).not.toContain('>Next<')
  })
})

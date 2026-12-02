import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DependencyGraph, dependencyLines, layoutGraph, layoutLayers, type GraphItem } from './DependencyGraph'

const item = (id: string, dependsOn: string[] = [], status = 'upcoming'): GraphItem => ({ id, text: `Task ${id}`, status, dependsOn })

// A chain (i1 -> i2 -> i4) and a diamond (i1 -> i2, i3 -> i4).
const diamond = [item('i1', [], 'complete'), item('i2', ['i1']), item('i3', ['i1']), item('i4', ['i2', 'i3'])]

describe('layoutLayers', () => {
  it('puts_each_item_on_the_longest_path_from_a_root', () => {
    expect(layoutLayers(diamond)).toEqual([['i1'], ['i2', 'i3'], ['i4']])
  })

  it('uses_the_longest_path_when_a_shortcut_exists', () => {
    expect(layoutLayers([item('a'), item('b', ['a']), item('c', ['a', 'b'])])).toEqual([['a'], ['b'], ['c']])
  })

  it('does_not_loop_on_a_bad_snapshot', () => {
    expect(layoutLayers([item('a', ['b']), item('b', ['a'])]).flat().sort()).toEqual(['a', 'b'])
  })

  it('ignores_dependencies_on_unknown_items', () => {
    expect(layoutLayers([item('a', ['gone'])])).toEqual([['a']])
  })
})

describe('dependencyLines', () => {
  it('says_what_each_waiting_item_waits_on_by_id_and_words', () => {
    expect(dependencyLines(diamond)).toEqual([
      '#i2 "Task i2" waits on #i1 "Task i1" (complete)',
      '#i3 "Task i3" waits on #i1 "Task i1" (complete)',
      '#i4 "Task i4" waits on #i2 "Task i2", #i3 "Task i3"'
    ])
  })
})

describe('layoutGraph', () => {
  // a -> b -> c with a shortcut a -> c: the shortcut must not run through b.
  const shortcut = [item('a'), item('b', ['a']), item('c', ['a', 'b'])]

  it('keeps_the_grid_gaps_on_the_8px_grid', () => {
    const { nodes } = layoutGraph(diamond)
    expect((nodes.get('i2')?.x ?? 0) - (nodes.get('i1')?.x ?? 0) - 64).toBe(32)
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
})

describe('DependencyGraph', () => {
  const render = (items: GraphItem[]) => renderToStaticMarkup(createElement(DependencyGraph, { items, onOpenItem: vi.fn() }))

  it('says_so_when_there_are_no_dependencies', () => {
    expect(render([item('i1'), item('i2')])).toContain('No dependencies yet.')
  })

  it('hides_the_drawing_from_assistive_tech_and_keeps_node_buttons_and_the_text_list', () => {
    const html = render(diamond)
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/)
    expect(html.match(/<button/g)).toHaveLength(4)
    expect(html).toContain('#i4 &quot;Task i4&quot; waits on #i2 &quot;Task i2&quot;, #i3 &quot;Task i3&quot;')
  })

  it('names_each_node_with_its_id_words_and_state_so_colour_is_never_the_only_cue', () => {
    const html = render(diamond)
    expect(html).toContain('aria-label="Open #i1: Task i1, complete"')
    expect(html).toContain('aria-label="Open #i2: Task i2"')
  })

  it('mutes_a_complete_node_and_adds_a_check_glyph_only_to_it', () => {
    const html = render(diamond)
    expect(html).toMatch(/<button[^>]*text-muted-foreground[^>]*>#i1<svg/)
    expect(html.match(/<svg[^>]*size-3/g)).toHaveLength(1)
  })

  it('pads_the_scroll_box_so_a_focus_ring_is_not_clipped', () => {
    expect(render(diamond)).toMatch(/class="overflow-x-auto p-2"/)
  })

  it('gives_the_arrow_marker_an_id_unique_to_each_graph', () => {
    const html = render(diamond)
    const id = /<marker id="([^"]+)"/.exec(html)?.[1]
    expect(id).toBeDefined()
    expect(id).not.toBe('dependency-arrow')
    expect(html).toContain(`url(#${id})`)
  })
})

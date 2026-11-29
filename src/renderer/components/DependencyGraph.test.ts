import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DependencyGraph, dependencyLines, layoutLayers, type GraphItem } from './DependencyGraph'

const item = (id: string, dependsOn: string[] = [], status = 'upcoming'): GraphItem => ({ id, status, dependsOn })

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
  it('says_what_each_waiting_item_waits_on', () => {
    expect(dependencyLines(diamond)).toEqual(['i2 waits on i1', 'i3 waits on i1', 'i4 waits on i2, i3'])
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
    expect(html).toContain('i4 waits on i2, i3')
  })

  it('mutes_a_complete_node', () => {
    expect(render(diamond)).toMatch(/<button[^>]*text-muted-foreground[^>]*>i1</)
  })
})

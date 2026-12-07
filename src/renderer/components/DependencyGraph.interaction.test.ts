// No jsdom and no renderer: `useReducer`, `useMemo` and `useId` are replaced by a small slot store so the graph runs as a plain
// function, and the node buttons' own pointer and focus handlers are driven, then the next pass's element tree is read.
import type * as React from 'react'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/button'
import { TooltipContent } from '@/components/ui/tooltip'

const stand = vi.hoisted(() => {
  const state = { slots: [] as unknown[], cursor: 0 }
  const slot = <T>(init: () => T): T => {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = init()
    return state.slots[index] as T
  }
  return {
    state,
    useReducer: <S, A>(reducer: (current: S, action: A) => S, initial: S) => {
      const cell = slot(() => ({ value: initial }))
      return [
        cell.value,
        (action: A) => {
          cell.value = reducer(cell.value, action)
        }
      ] as const
    },
    useMemo: <T>(factory: () => T) => factory(),
    useId: () => 'g'
  }
})

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useReducer: stand.useReducer,
  useMemo: stand.useMemo,
  useId: stand.useId
}))

import { DependencyGraph, type GraphItem } from './DependencyGraph'
import type { NodeState } from './NodeStatusIcon'

interface NodeProps {
  'aria-label': string
  'data-lit'?: string
  'data-active'?: string
  className: string
  onPointerEnter(): void
  onPointerLeave(): void
  onFocus(): void
  onBlur(): void
  onClick(): void
}
interface EdgeProps {
  d: string
  strokeWidth: number
  className: string
  markerEnd: string
}

function find(node: ReactNode, match: (element: ReactElement<Record<string, unknown>>) => boolean, found: ReactElement<Record<string, unknown>>[] = []) {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Record<string, unknown>>(child)) continue
    if (match(child)) found.push(child)
    find(child.props.children as ReactNode, match, found)
  }
  return found
}

const item = (id: string, dependsOn: string[] = [], status = 'upcoming'): GraphItem => ({ id, text: `Task ${id}`, status, dependsOn })
// i5 waits on i3, i4 and i7; i6 waits on i3 and i4: hovering i3 lights i3, i5 and i6.
const demo = [item('i3'), item('i4'), item('i7'), item('i5', ['i3', 'i4', 'i7']), item('i6', ['i3', 'i4'])]
const states: Record<string, NodeState> = { i3: 'in_progress', i4: 'open', i7: 'complete', i5: 'blocked', i6: 'agent_working' }

function mount(items: GraphItem[] = demo, nextId: string | null = null) {
  const onOpenItem = vi.fn()
  const render = () => {
    stand.state.cursor = 0
    return DependencyGraph({ items, nextId, stateOf: (id) => states[id] ?? 'open', onOpenItem }) as ReactElement
  }
  let tree = render()
  const nodes = () => find(tree, (element) => element.type === Button).map((element) => element.props as unknown as NodeProps)
  return {
    onOpenItem,
    node: (id: string) => nodes().find((props) => props['aria-label'].startsWith(`Open #${id}:`)) as NodeProps,
    send(event: 'onPointerEnter' | 'onPointerLeave' | 'onFocus' | 'onBlur', id: string) {
      const target = nodes().find((props) => props['aria-label'].startsWith(`Open #${id}:`))
      target?.[event]()
      tree = render()
    },
    click(id: string) {
      nodes().find((props) => props['aria-label'].startsWith(`Open #${id}:`))?.onClick()
    },
    lit: () => nodes().filter((props) => props['data-lit'] !== undefined).map((props) => /#(\w+)/.exec(props['aria-label'])?.[1]),
    dimmed: () => nodes().filter((props) => props.className.includes('text-muted-foreground')).map((props) => /#(\w+)/.exec(props['aria-label'])?.[1]),
    faded: () => nodes().filter((props) => props.className.includes('opacity-70')).map((props) => /#(\w+)/.exec(props['aria-label'])?.[1]),
    order: () => nodes().map((props) => /#(\w+)/.exec(props['aria-label'])?.[1]),
    edges: () =>
      find(tree, (element) => element.type === 'path' && element.props.stroke === 'currentColor').map((element) => element.props as unknown as EdgeProps),
    tooltips: () => find(tree, (element) => element.type === TooltipContent).map((element) => element.props.children)
  }
}

beforeEach(() => {
  stand.state.slots.length = 0
})

describe('DependencyGraph hover and focus', () => {
  it('Given no hover or focus, Then nothing is lit and every edge keeps its resting look', () => {
    const graph = mount()
    expect(graph.lit()).toEqual([])
    expect(graph.dimmed()).toEqual(['i7'])
    expect(new Set(graph.edges().map((edge) => edge.strokeWidth))).toEqual(new Set([1]))
    expect(graph.edges().every((edge) => edge.className === 'text-muted-foreground')).toBe(true)
  })

  it('Given the pointer over #i3, Then #i3, #i5 and #i6 and their edges are lit and the rest dimmed', () => {
    const graph = mount()
    graph.send('onPointerEnter', 'i3')
    expect(graph.lit()).toEqual(['i3', 'i5', 'i6'])
    expect(graph.dimmed().sort()).toEqual(['i4', 'i7'])
    const thick = graph.edges().filter((edge) => edge.strokeWidth === 2)
    expect(thick).toHaveLength(2)
    expect(thick.every((edge) => edge.className === 'text-accent-text')).toBe(true)
    expect(graph.edges().filter((edge) => edge.strokeWidth === 1).every((edge) => edge.className.startsWith('text-muted-foreground'))).toBe(true)
  })

  it('Given keyboard focus on #i3, Then the same chain is lit', () => {
    const graph = mount()
    graph.send('onFocus', 'i3')
    expect(graph.lit()).toEqual(['i3', 'i5', 'i6'])
  })

  it('Given focus inside #i3, When the pointer moves over #i4 and away, Then the highlight stays on #i3', () => {
    const graph = mount()
    graph.send('onFocus', 'i3')
    graph.send('onPointerEnter', 'i4')
    expect(graph.lit()).toEqual(['i3', 'i5', 'i6'])
    graph.send('onPointerLeave', 'i4')
    expect(graph.lit()).toEqual(['i3', 'i5', 'i6'])
  })

  it('Given a lit chain, When the pointer leaves with no focus inside, Then nothing is lit or dimmed beyond the complete step', () => {
    const graph = mount()
    graph.send('onPointerEnter', 'i3')
    graph.send('onPointerLeave', 'i3')
    expect(graph.lit()).toEqual([])
    expect(graph.dimmed()).toEqual(['i7'])
    expect(new Set(graph.edges().map((edge) => edge.strokeWidth))).toEqual(new Set([1]))
  })

  it('Given the pointer over #i3, Then highlighted edges are drawn after every dimmed one and each uses the arrow of its own look', () => {
    const graph = mount()
    graph.send('onPointerEnter', 'i3')
    const edges = graph.edges()
    expect(edges.map((edge) => edge.strokeWidth)).toEqual([1, 1, 1, 2, 2])
    expect(edges.map((edge) => edge.markerEnd)).toEqual(['url(#g-dim)', 'url(#g-dim)', 'url(#g-dim)', 'url(#g-on)', 'url(#g-on)'])
  })

  it('Given the pointer over #i3, Then the whole node of every step outside the chain fades and a chain member does not', () => {
    const graph = mount()
    expect(graph.faded()).toEqual([])
    graph.send('onPointerEnter', 'i3')
    expect(graph.faded().sort()).toEqual(['i4', 'i7'])
  })

  it('Given the pointer over #i3, Then every lit node has the outline and the hovered one a thicker one', () => {
    const graph = mount()
    graph.send('onPointerEnter', 'i3')
    for (const id of ['i3', 'i5', 'i6']) expect(graph.node(id).className).toContain('outline-accent-text')
    expect(graph.node('i3').className).toContain('outline-4')
    expect(graph.node('i3')['data-active']).toBeDefined()
    expect(graph.node('i5').className).toContain('outline-2')
    expect(graph.node('i5').className).not.toContain('outline-4')
    expect(graph.node('i5')['data-active']).toBeUndefined()
    expect(graph.node('i4').className).not.toContain('outline')
  })

  it('Given focus on #i3 and no pointer, When it blurs, Then nothing is lit or faded', () => {
    const graph = mount()
    graph.send('onFocus', 'i3')
    expect(graph.lit()).toEqual(['i3', 'i5', 'i6'])
    graph.send('onBlur', 'i3')
    expect(graph.lit()).toEqual([])
    expect(graph.faded()).toEqual([])
    expect(graph.node('i3').className).not.toContain('outline')
  })
})

describe('DependencyGraph words', () => {
  it('names_each_node_with_its_state_word_and_marks_the_next_step', () => {
    const graph = mount(demo, 'i4')
    expect(graph.node('i3')['aria-label']).toBe('Open #i3: Task i3, In progress')
    expect(graph.node('i5')['aria-label']).toBe('Open #i5: Task i5, Blocked')
    expect(graph.node('i6')['aria-label']).toBe('Open #i6: Task i6, Agent working')
    expect(graph.node('i7')['aria-label']).toBe('Open #i7: Task i7, Complete')
    expect(graph.node('i4')['aria-label']).toBe('Open #i4: Task i4, Open, next')
  })

  it('gives_each_node_a_tooltip_with_its_text_and_state_word', () => {
    expect(mount().tooltips()).toEqual(['Task i3 (In progress)', 'Task i4 (Open)', 'Task i7 (Complete)', 'Task i5 (Blocked)', 'Task i6 (Agent working)'])
  })

  it('opens_the_step_a_node_names', () => {
    const graph = mount()
    graph.click('i5')
    expect(graph.onOpenItem).toHaveBeenCalledExactlyOnceWith('i5')
  })

  it('puts_the_node_buttons_in_the_drawn_order_column_by_column_so_tab_follows_the_picture', () => {
    // b waits on a, so b is in the second column even though it was created before c.
    expect(mount([item('a'), item('b', ['a']), item('c')]).order()).toEqual(['a', 'c', 'b'])
  })

  it('gives_each_node_a_hit_area_taller_than_its_drawing', () => {
    expect(mount().node('i3').className).toContain('after:-inset-y-1')
  })
})

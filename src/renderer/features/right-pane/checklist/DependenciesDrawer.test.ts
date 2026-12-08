// The repo has no jsdom, so the drawer renders to a string for what it says. For what its buttons do, `useState` keeps its slots
// between calls while a "mount" is live, and the component's element tree is walked for handlers instead of clicking a DOM.
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ReactModule from 'react'
import { markupText } from '@/features/settings/markupText'
import type { ChecklistItem } from '../../../../shared/checklist'
import { DependenciesDrawer } from './DependenciesDrawer'
import { DependsOnPicker } from './DependsOnDisclosure'

const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as unknown[], live: false }))

// This slot-by-call-order stand-in only works while the drawer keeps its state in `useState` alone; another stateful hook needs its own stand-in.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>()
  return {
    ...actual,
    useState: <T>(initial: T | (() => T)): [T, (next: T | ((current: T) => T)) => void] => {
      if (!hooks.live) return actual.useState(initial)
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial
      return [hooks.slots[index] as T, (next) => void (hooks.slots[index] = typeof next === 'function' ? (next as (current: T) => T)(hooks.slots[index] as T) : next)]
    }
  }
})

const makeItem = (id: string, text: string, status: ChecklistItem['status'], dependsOn?: string[]): ChecklistItem => ({
  id,
  text,
  status,
  owner: 'either',
  requiresValue: false,
  agentCompletable: true,
  rev: 1,
  statusRev: 1,
  createdBy: 'agent',
  updatedBy: 'agent',
  editedByDeveloper: false,
  lastDeveloperOps: [],
  ...(dependsOn ? { dependsOn } : {})
})

const render = (item: ChecklistItem, items: readonly ChecklistItem[]): string => {
  hooks.live = false
  return renderToStaticMarkup(createElement(DependenciesDrawer, { sessionId: 's1', checklistId: 'c1', item, items, onReveal: vi.fn() }))
}

// A button's words are its spans (title, then state), which sit side by side without a space between them in the markup.
const label = (inner: string): string => {
  const spans = [...inner.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map((span) => markupText(span[1] ?? '').trim())
  return spans.length > 0 ? spans.join(' ') : markupText(inner).trim()
}
const buttons = (html: string): string[] => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((match) => label(match[1] ?? ''))

type Found = ReactElement<Record<string, unknown>>
const find = (node: ReactNode, match: (element: Found) => boolean, found: Found[] = []): Found[] => {
  Children.forEach(node, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return
    if (match(child)) found.push(child)
    find(child.props.children as ReactNode, match, found)
  })
  return found
}

const mount = (): void => {
  hooks.slots = []
  hooks.live = true
}

/** The drawer's element tree, rendered again on the live slots so a state change shows. */
const tree = (item: ChecklistItem, items: readonly ChecklistItem[], onReveal: (itemId: string) => void = vi.fn()): ReactNode => {
  hooks.cursor = 0
  return DependenciesDrawer({ sessionId: 's1', checklistId: 'c1', item, items, onReveal })
}

const isEdit = (element: Found): boolean => 'aria-expanded' in element.props
const isReveal = (element: Found): boolean => typeof element.props.onClick === 'function' && !isEdit(element)
const editOf = (root: ReactNode): Found => {
  const edit = find(root, isEdit)[0]
  if (edit === undefined) throw new Error('the drawer has no Edit button')
  return edit
}

describe('DependenciesDrawer', () => {
  beforeEach(mount)

  it('a_complete_dependency_says_done_and_an_incomplete_one_says_open_in_the_button_text', () => {
    const a = makeItem('1', 'Write the spec', 'complete')
    const b = makeItem('2', 'Review it', 'in_progress')
    const item = makeItem('3', 'Ship', 'upcoming', ['1', '2'])
    expect(buttons(render(item, [a, b, item]))).toEqual(['#1 Write the spec done', '#2 Review it open', 'Edit'])
  })

  it('a_missing_dependency_shows_not_found_and_is_not_a_button', () => {
    const a = makeItem('1', 'Write the spec', 'complete')
    const item = makeItem('3', 'Ship', 'upcoming', ['1', '9'])
    const html = render(item, [a, item])
    expect(markupText(html)).toContain('#9 (not found)')
    expect(buttons(html).some((text) => text.includes('#9'))).toBe(false)
    expect(buttons(html)).toEqual(['#1 Write the spec done', 'Edit'])
  })

  it('a_step_with_no_dependencies_reads_no_dependencies_yet_with_edit', () => {
    const item = makeItem('3', 'Ship', 'upcoming')
    const html = render(item, [item])
    expect(markupText(html)).toContain('No dependencies yet.')
    expect(buttons(html)).toEqual(['Edit'])
  })

  it('pressing_a_dependency_reveals_that_dependency_not_the_step', () => {
    const a = makeItem('1', 'Write the spec', 'complete')
    const b = makeItem('2', 'Review it', 'in_progress')
    const item = makeItem('3', 'Ship', 'upcoming', ['1', '2'])
    const onReveal = vi.fn<(itemId: string) => void>()
    const reveals = find(tree(item, [a, b, item], onReveal), isReveal)
    expect(reveals).toHaveLength(2)
    for (const reveal of reveals) (reveal.props.onClick as () => void)()
    expect(onReveal.mock.calls).toEqual([['1'], ['2']])
  })

  it('a_dependency_that_is_not_found_has_nothing_to_press', () => {
    const a = makeItem('1', 'Write the spec', 'complete')
    const item = makeItem('3', 'Ship', 'upcoming', ['1', '9'])
    const root = tree(item, [a, item])
    const missing = find(root, (element) => element.type === 'li' && markupText(renderToStaticMarkup(element)).includes('(not found)'))
    expect(missing).toHaveLength(1)
    expect(find(missing[0], (element) => typeof element.props.onClick === 'function')).toEqual([])
    expect(find(root, isReveal)).toHaveLength(1)
  })

  it('edit_is_a_ghost_button_named_for_the_step_whose_words_are_edit', () => {
    const item = makeItem('3', 'Ship', 'upcoming')
    const edit = editOf(tree(item, [item]))
    expect(edit.props['aria-label']).toBe('Edit dependencies of Ship')
    expect(edit.props.variant).toBe('ghost')
    expect(Children.toArray(edit.props.children as ReactNode).join('')).toBe('Edit')
  })

  it('edit_opens_the_picker_and_says_which_container_it_controls_and_a_second_press_closes_it', () => {
    const item = makeItem('3', 'Ship', 'upcoming', [])
    const closed = tree(item, [item])
    expect(editOf(closed).props['aria-expanded']).toBe(false)
    expect(editOf(closed).props['aria-controls']).toBeUndefined()
    expect(find(closed, (element) => element.type === DependsOnPicker)).toEqual([])
    expect(find(closed, (element) => element.props.id === 'checklist-deps-picker-3')).toEqual([])

    ;(editOf(closed).props.onClick as () => void)()
    const open = tree(item, [item])
    expect(editOf(open).props['aria-expanded']).toBe(true)
    expect(editOf(open).props['aria-controls']).toBe('checklist-deps-picker-3')
    expect(find(open, (element) => element.type === DependsOnPicker)).toHaveLength(1)
    expect(find(open, (element) => element.props.id === 'checklist-deps-picker-3')).toHaveLength(1)

    ;(editOf(open).props.onClick as () => void)()
    const closedAgain = tree(item, [item])
    expect(editOf(closedAgain).props['aria-expanded']).toBe(false)
    expect(editOf(closedAgain).props['aria-controls']).toBeUndefined()
    expect(find(closedAgain, (element) => element.type === DependsOnPicker)).toEqual([])
  })
})

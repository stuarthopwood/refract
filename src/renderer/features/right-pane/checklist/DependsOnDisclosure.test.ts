// The repo has no jsdom, so the toggle renders to a string and the panel's key handler runs against a stand-in document.
import { Children, createElement, isValidElement, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DependencyLinks } from '@/components/DependencyLinks'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useChecklistStore } from '@/state/checklist-store'
import type { ChecklistItem } from '../../../../shared/checklist'
import { DependsOnPanel, DependsOnToggle, type DependsOnDisclosureState } from './DependsOnDisclosure'
import { makeItem } from './checklist-fixtures'

const disclosure = (open: boolean): DependsOnDisclosureState => ({ open, contentId: 'row-panel', toggleId: 'row-toggle', toggle: vi.fn(), close: vi.fn() })

const toggleMarkup = (item: ChecklistItem, state: DependsOnDisclosureState): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(DependsOnToggle, { item, disclosure: state })))

const domId = (markup: string): string | undefined => /<button[^>]*\sid="([^"]+)"/.exec(markup)?.[1]

type KeyHandler = (event: KeyboardEvent<HTMLDivElement>) => void

/** Presses a key inside the open or closed panel; `document` holds only the elements that are mounted right now. */
function press(state: DependsOnDisclosureState, key: string, mounted: Record<string, { focus: () => void }>, defaultPrevented = false) {
  const panel = DependsOnPanel({ sessionId: 's1', checklistId: 'c1', item: makeItem({ id: 'a' }), disclosure: state }) as ReactElement<{ onKeyDown?: KeyHandler }>
  const stopPropagation = vi.fn()
  const event = { key, defaultPrevented, stopPropagation, currentTarget: { ownerDocument: { getElementById: (id: string) => mounted[id] ?? null } } }
  panel.props.onKeyDown?.(event as unknown as KeyboardEvent<HTMLDivElement>)
  return { stopPropagation }
}

describe('DependsOnToggle focus return', () => {
  it('escape_closes_the_picker_and_focuses_the_toggle_that_is_mounted_after_the_dep_count_goes_0_to_1', () => {
    const state = disclosure(true)
    const none = makeItem({ id: 'a' })
    const one = makeItem({ id: 'a', dependsOn: ['b'] })

    // At 0 deps the toggle is the icon button; at 1 it is the "1 dep" button in another rail slot: a different element under the same id.
    const zeroId = domId(toggleMarkup(none, state))
    const oneId = domId(toggleMarkup(one, state))
    expect(zeroId).toBe(state.toggleId)
    expect(oneId).toBe(state.toggleId)

    const liveFocus = vi.fn()
    const mounted = { [oneId ?? '']: { focus: liveFocus } }

    const { stopPropagation } = press(state, 'Escape', mounted)

    expect(state.close).toHaveBeenCalledOnce()
    expect(liveFocus).toHaveBeenCalledOnce()
    expect(stopPropagation).toHaveBeenCalledOnce()
  })

  it('escape_with_the_toggle_in_its_first_slot_focuses_it_too', () => {
    const state = disclosure(true)
    const focus = vi.fn()
    press(state, 'Escape', { [domId(toggleMarkup(makeItem({ id: 'a' }), state)) ?? '']: { focus } })
    expect(focus).toHaveBeenCalledOnce()
  })

  it('other_keys_a_closed_picker_and_a_handled_escape_leave_focus_and_the_picker_alone', () => {
    const focus = vi.fn()
    const open = disclosure(true)
    const mounted = { [open.toggleId]: { focus } }
    press(open, 'Tab', mounted)
    press(open, 'Escape', mounted, true)
    expect(open.close).not.toHaveBeenCalled()

    const closed = disclosure(false)
    press(closed, 'Escape', mounted)
    expect(closed.close).not.toHaveBeenCalled()
    expect(focus).not.toHaveBeenCalled()
  })
})

const waiting = makeItem({ id: 'i4', dependsOn: ['i2', 'i3'], waitingOn: ['i2', 'i3'] })
const unblocked = makeItem({ id: 'i4', dependsOn: ['i2', 'i3'], waitingOn: [] })

// Passed as a variable so the panel's props are not excess-checked as a fresh literal.
const panelProps = (item: ChecklistItem, open: boolean) => ({ sessionId: 's1', checklistId: 'c1', item, disclosure: disclosure(open) })

/** The panel is plain elements; DependencyLinks is expanded so its buttons can be found and clicked without a DOM, and the hook-using picker is left unrendered. */
function waitedOnButtons(node: ReactNode): ReactElement<{ onClick: () => void; 'aria-label': string }>[] {
  const found: ReactElement<{ onClick: () => void; 'aria-label': string }>[] = []
  const visit = (child: ReactNode): void => {
    if (!isValidElement<{ children?: ReactNode; onClick?: () => void; 'aria-label'?: string }>(child)) return
    if (child.type === DependencyLinks) {
      visit((DependencyLinks as (props: never) => ReactNode)(child.props as never))
      return
    }
    if (typeof child.props.onClick === 'function') found.push(child as ReactElement<{ onClick: () => void; 'aria-label': string }>)
    Children.forEach(child.props.children, visit)
  }
  visit(node)
  return found
}

describe('DependsOnPanel waited-on links', () => {
  const pristineReveal = useChecklistStore.getState().requestReveal
  afterEach(() => useChecklistStore.setState({ requestReveal: pristineReveal }))

  it('an_open_panel_on_a_waiting_item_lists_each_waited_on_item_as_a_link_button', () => {
    const html = renderToStaticMarkup(createElement(DependsOnPanel, panelProps(waiting, true)))
    expect(html).toContain('Waiting on')
    expect(html).toContain('aria-label="Go to #i2')
    expect(html).toContain('aria-label="Go to #i3')
    expect(html.match(/<button[^>]*aria-label="Go to /g)).toHaveLength(2)
  })

  it('clicking_a_waited_on_link_asks_the_checklist_to_reveal_that_item', () => {
    const requestReveal = vi.fn()
    useChecklistStore.setState({ requestReveal })
    const buttons = waitedOnButtons(DependsOnPanel(panelProps(waiting, true)))
    expect(buttons.map((button) => button.props['aria-label'])).toEqual([expect.stringContaining('#i2'), expect.stringContaining('#i3')])
    buttons[1]?.props.onClick()
    expect(requestReveal).toHaveBeenCalledExactlyOnceWith({ sessionId: 's1', checklistId: 'c1', itemId: 'i3' })
  })

  it('an_open_panel_on_an_item_that_waits_on_nothing_shows_no_waiting_links', () => {
    const html = renderToStaticMarkup(createElement(DependsOnPanel, panelProps(unblocked, true)))
    expect(html).not.toContain('Waiting on')
    expect(html).not.toContain('Go to #')
    expect(waitedOnButtons(DependsOnPanel(panelProps(unblocked, true)))).toHaveLength(0)
  })

  it('a_closed_panel_on_a_waiting_item_renders_no_waiting_links', () => {
    const html = renderToStaticMarkup(createElement(DependsOnPanel, panelProps(waiting, false)))
    expect(html).not.toContain('Waiting on')
    expect(html).not.toContain('Go to #')
    expect(waitedOnButtons(DependsOnPanel(panelProps(waiting, false)))).toHaveLength(0)
  })
})

// The repo has no jsdom, so the toggle renders to a string and the panel's key handler runs against a stand-in document.
import { createElement, type KeyboardEvent, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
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
  const panel = DependsOnPanel({ sessionId: 's1', item: makeItem({ id: 'a' }), disclosure: state }) as ReactElement<{ onKeyDown?: KeyHandler }>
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

// The repo has no jsdom, so the shell renders to a string and its handlers run against stand-in elements.
import { Children, createElement, isValidElement, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi, type Mock } from 'vitest'
import { IconButton } from '@/components/IconButton'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChecklistDrawer, type ChecklistDrawerProps } from './ChecklistDrawer'

const props = (overrides: Partial<ChecklistDrawerProps> = {}): ChecklistDrawerProps => ({
  id: 'drawer-1',
  label: 'Schedule and reminder',
  triggerId: 'trigger-1',
  onClose: () => {},
  children: createElement('p', null, 'body'),
  ...overrides
})

const shell = (overrides?: Partial<ChecklistDrawerProps>) =>
  ChecklistDrawer(props(overrides)) as ReactElement<{ onKeyDown: (event: KeyboardEvent<HTMLElement>) => void; children: ReactNode }>

const closeButton = (overrides?: Partial<ChecklistDrawerProps>) => {
  const found = Children.toArray(shell(overrides).props.children).find((child) => isValidElement(child) && child.type === IconButton)
  return found as ReactElement<{ onClick: (event: MouseEvent<HTMLElement>) => void }>
}

interface Row {
  controls: { focus: Mock }[]
  focus: Mock
  setAttribute: Mock
  contains: (other: unknown) => boolean
}

/** A stand-in for the element the handler runs on: `mounted` is what getElementById can find, `row` what the fallback searches. */
const standIn = (mounted: Record<string, { focus: () => void }>, row: Row | null, drawerControls: unknown[] = []) => ({
  ownerDocument: { getElementById: (id: string) => mounted[id] ?? null },
  closest: (selector: string) => {
    if (selector.includes('checklist-drawer')) return { contains: (other: unknown) => drawerControls.includes(other) }
    return row === null ? null : { ...row, querySelectorAll: () => row.controls }
  }
})

const makeRow = (controls: Row['controls']): Row => ({ controls, focus: vi.fn(), setAttribute: vi.fn(), contains: () => false })

describe('ChecklistDrawer', () => {
  it('renders_a_labelled_region_with_the_given_id_the_content_and_a_labelled_close_button', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChecklistDrawer, props())))
    expect(html).toContain('role="region"')
    expect(html).toContain('aria-label="Schedule and reminder"')
    expect(html).toContain('id="drawer-1"')
    expect(html).toContain('<p>body</p>')
    expect(html).toMatch(/<button[^>]*aria-label="Close"/)
  })

  it('close_calls_onClose_and_focuses_the_trigger_by_id', () => {
    const onClose = vi.fn()
    const focus = vi.fn()
    closeButton({ onClose }).props.onClick({ currentTarget: standIn({ 'trigger-1': { focus } }, null) } as unknown as MouseEvent<HTMLElement>)
    expect(onClose).toHaveBeenCalledOnce()
    expect(focus).toHaveBeenCalledOnce()
  })

  it('focus_moves_before_the_drawer_closes_because_closing_unmounts_it', () => {
    const order: string[] = []
    closeButton({ onClose: () => order.push('close') }).props.onClick({ currentTarget: standIn({ 'trigger-1': { focus: () => order.push('focus') } }, null) } as unknown as MouseEvent<HTMLElement>)
    expect(order).toEqual(['focus', 'close'])
  })

  it('escape_closes_focuses_the_trigger_and_stops_the_pane_acting_on_it', () => {
    const onClose = vi.fn()
    const focus = vi.fn()
    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()
    shell({ onClose }).props.onKeyDown({ key: 'Escape', preventDefault, stopPropagation, currentTarget: standIn({ 'trigger-1': { focus } }, null) } as unknown as KeyboardEvent<HTMLElement>)
    expect(onClose).toHaveBeenCalledOnce()
    expect(focus).toHaveBeenCalledOnce()
    expect(stopPropagation).toHaveBeenCalledOnce()
    expect(preventDefault).toHaveBeenCalledOnce()
  })

  it('other_keys_leave_the_drawer_open_and_propagate', () => {
    const onClose = vi.fn()
    const stopPropagation = vi.fn()
    const focus = vi.fn()
    shell({ onClose }).props.onKeyDown({ key: 'Tab', preventDefault: vi.fn(), stopPropagation, currentTarget: standIn({ 'trigger-1': { focus } }, null) } as unknown as KeyboardEvent<HTMLElement>)
    expect(onClose).not.toHaveBeenCalled()
    expect(stopPropagation).not.toHaveBeenCalled()
    expect(focus).not.toHaveBeenCalled()
  })

  it('a_trigger_that_is_gone_sends_focus_to_the_first_control_in_the_row_outside_the_drawer', () => {
    const insideDrawer = { focus: vi.fn() }
    const rowControl = { focus: vi.fn() }
    const row = makeRow([insideDrawer, rowControl])
    closeButton().props.onClick({ currentTarget: standIn({}, row, [insideDrawer]) } as unknown as MouseEvent<HTMLElement>)
    expect(insideDrawer.focus).not.toHaveBeenCalled()
    expect(rowControl.focus).toHaveBeenCalledOnce()
    expect(row.focus).not.toHaveBeenCalled()
  })

  it('a_trigger_that_is_gone_and_a_row_without_other_controls_focuses_the_row_itself', () => {
    const row = makeRow([])
    closeButton().props.onClick({ currentTarget: standIn({}, row) } as unknown as MouseEvent<HTMLElement>)
    expect(row.setAttribute).toHaveBeenCalledWith('tabindex', '-1')
    expect(row.focus).toHaveBeenCalledOnce()
  })
})

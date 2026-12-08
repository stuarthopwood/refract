// The repo has no jsdom, so the shell renders to a string and its handlers run against stand-in elements.
import { Children, createElement, isValidElement, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi, type Mock } from 'vitest'
import { IconButton } from '@/components/IconButton'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChecklistDrawer, type ChecklistDrawerProps } from './ChecklistDrawer'
import { drawerTriggerId, drawerTriggerIds } from './row-drawers'

const props = (overrides: Partial<ChecklistDrawerProps> = {}): ChecklistDrawerProps => ({
  id: 'drawer-1',
  label: 'Schedule and reminder',
  triggerId: 'trigger-1',
  onClose: () => {},
  fallbackTriggerIds: [],
  children: createElement('p', null, 'body'),
  ...overrides
})

const shell = (overrides?: Partial<ChecklistDrawerProps>) =>
  ChecklistDrawer(props(overrides)) as ReactElement<{ onKeyDown: (event: KeyboardEvent<HTMLElement>) => void; children: ReactNode; ref?: (element: unknown) => void }>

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

  describe('focus on open', () => {
    const mountRef = (overrides?: Partial<ChecklistDrawerProps>) => shell(overrides).props.ref

    // There is no jsdom, so a fake drawer answers each selector from a fixed list, in the order `querySelector` would match.
    const fakeDrawer = (matches: Record<string, { focus: Mock; id: string } | null>) => ({
      querySelector: vi.fn((selector: string) => {
        for (const [part, control] of Object.entries(matches)) if (selector.includes(part)) return control
        return null
      })
    })

    it('opening_moves_focus_to_the_first_enabled_control_inside', () => {
      const focus = vi.fn()
      const querySelector = vi.fn((selector: string) => (selector.includes('aria-checked') ? null : { focus }))
      mountRef()?.({ querySelector })
      expect(querySelector.mock.calls.at(-1)?.[0]).toContain('button:not(:disabled)')
      expect(focus).toHaveBeenCalledOnce()
    })

    it('a_checked_radio_wins_over_an_earlier_unselected_one_so_opening_never_changes_the_selection', () => {
      const checked = { focus: vi.fn(), id: 'checked' }
      const unselected = { focus: vi.fn(), id: 'unselected' }
      mountRef()?.(fakeDrawer({ '[role="radio"][aria-checked="true"]': checked, 'button:not(:disabled)': unselected }))
      expect(checked.focus).toHaveBeenCalledOnce()
      expect(unselected.focus).not.toHaveBeenCalled()
    })

    it('without_a_checked_radio_the_first_enabled_control_is_focused', () => {
      const first = { focus: vi.fn(), id: 'first' }
      mountRef()?.(fakeDrawer({ 'button:not(:disabled)': first }))
      expect(first.focus).toHaveBeenCalledOnce()
    })

    it('every_part_of_the_fallback_selector_skips_tab_index_minus_one_elements', () => {
      const drawer = fakeDrawer({ 'button:not(:disabled)': { focus: vi.fn(), id: 'x' } })
      mountRef()?.(drawer)
      const parts = (drawer.querySelector.mock.calls.at(-1)?.[0] ?? '').split(', ')
      expect(parts.length).toBeGreaterThan(1)
      for (const part of parts) expect(part, part).toContain(':not([tabindex="-1"])')
    })

    it('a_drawer_with_no_control_found_does_nothing_and_unmounting_is_ignored', () => {
      const ref = mountRef()
      expect(() => ref?.({ querySelector: () => null })).not.toThrow()
      expect(() => ref?.(null)).not.toThrow()
    })

    it('the_same_ref_is_used_on_every_render_so_focus_moves_once_per_open_not_per_render', () => {
      expect(mountRef()).toBe(mountRef({ label: 'Another label' }))
    })

    it('a_drawer_whose_content_takes_focus_itself_has_no_focus_ref', () => {
      expect(mountRef({ focusOnOpen: false })).toBeUndefined()
    })
  })

  it('escape_already_handled_by_an_inner_control_does_not_close_the_drawer', () => {
    const onClose = vi.fn()
    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()
    shell({ onClose }).props.onKeyDown({ key: 'Escape', defaultPrevented: true, preventDefault, stopPropagation, currentTarget: standIn({ 'trigger-1': { focus: vi.fn() } }, null) } as unknown as KeyboardEvent<HTMLElement>)
    expect(onClose).not.toHaveBeenCalled()
    expect(stopPropagation).not.toHaveBeenCalled()
  })

  it('the_region_is_separated_from_the_row_above_by_a_divider', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChecklistDrawer, props())))
    const tag = /<div[^>]*role="region"[^>]*>/.exec(html)?.[0] ?? ''
    const classes = (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/)
    expect(classes).toContain('border-t')
    expect(classes).toContain('border-divider')
  })

  describe('a trigger that is gone (FR-891)', () => {
    const close = (kind: Parameters<typeof drawerTriggerIds>[0], openedFrom: string, mounted: Record<string, { focus: () => void }>, row: Row) =>
      closeButton({ triggerId: openedFrom, fallbackTriggerIds: drawerTriggerIds(kind, 'a') }).props.onClick({ currentTarget: standIn(mounted, row) } as unknown as MouseEvent<HTMLElement>)

    it('a_schedule_saved_from_none_to_duration_returns_focus_to_the_bell_the_upcoming_step_mounts', () => {
      const bell = { focus: vi.fn() }
      const tick = { focus: vi.fn() }
      close('schedule', drawerTriggerId('schedule', 'a'), { [drawerTriggerId('bell', 'a')]: bell }, makeRow([tick]))
      expect(bell.focus).toHaveBeenCalledOnce()
      expect(tick.focus).not.toHaveBeenCalled()
    })

    it('a_schedule_saved_from_the_chip_to_none_returns_focus_to_the_schedule_button', () => {
      const schedule = { focus: vi.fn() }
      const tick = { focus: vi.fn() }
      close('schedule', drawerTriggerId('chip', 'a'), { [drawerTriggerId('schedule', 'a')]: schedule }, makeRow([tick]))
      expect(schedule.focus).toHaveBeenCalledOnce()
      expect(tick.focus).not.toHaveBeenCalled()
    })

    it('the_chip_comes_before_the_bell_when_both_stand_for_the_drawer', () => {
      const chip = { focus: vi.fn() }
      const bell = { focus: vi.fn() }
      close('schedule', drawerTriggerId('schedule', 'a'), { [drawerTriggerId('chip', 'a')]: chip, [drawerTriggerId('bell', 'a')]: bell }, makeRow([]))
      expect(chip.focus).toHaveBeenCalledOnce()
      expect(bell.focus).not.toHaveBeenCalled()
    })

    it('with_no_stand_in_mounted_focus_still_falls_back_to_the_row', () => {
      const tick = { focus: vi.fn() }
      close('schedule', drawerTriggerId('chip', 'a'), {}, makeRow([tick]))
      expect(tick.focus).toHaveBeenCalledOnce()
    })

    it('escape_follows_the_same_search', () => {
      const bell = { focus: vi.fn() }
      shell({ triggerId: drawerTriggerId('schedule', 'a'), fallbackTriggerIds: drawerTriggerIds('schedule', 'a') }).props.onKeyDown({
        key: 'Escape',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        currentTarget: standIn({ [drawerTriggerId('bell', 'a')]: bell }, makeRow([{ focus: vi.fn() }]))
      } as unknown as KeyboardEvent<HTMLElement>)
      expect(bell.focus).toHaveBeenCalledOnce()
    })

    it('each_kind_lists_only_the_controls_that_exist_for_it_in_search_order', () => {
      expect(drawerTriggerIds('schedule', 'a')).toEqual([drawerTriggerId('chip', 'a'), drawerTriggerId('bell', 'a'), drawerTriggerId('schedule', 'a')])
      expect(drawerTriggerIds('askValue', 'a')).toEqual([drawerTriggerId('ask', 'a'), drawerTriggerId('valueSet', 'a')])
      expect(drawerTriggerIds('deps', 'a')).toEqual([drawerTriggerId('deps', 'a')])
    })
  })
})

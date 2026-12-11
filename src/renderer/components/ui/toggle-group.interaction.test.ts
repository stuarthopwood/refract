// No jsdom: React's state and context hooks are replaced by recorders so the segmented group and its items run as
// plain functions, then the props they hand to Radix are driven (the group's change handler, a segment's focus).
import type * as React from 'react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

const hooks = vi.hoisted(() => ({ context: undefined as unknown, setters: [] as Mock[] }))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof React>()
  return {
    ...actual,
    useState: (initial: unknown) => {
      const setter = vi.fn()
      hooks.setters.push(setter)
      return [initial, setter]
    },
    useCallback: (fn: unknown) => fn,
    useContext: () => hooks.context,
  }
})

import { ToggleGroup, ToggleGroupItem } from './toggle-group'

type Props = Record<string, any>
const run = (element: ReactElement): ReactElement => (element.type as (props: Props) => ReactElement)(element.props as Props)

// Renders the segmented group's own function and returns what it hands to Radix plus the context its segments read.
const segmentedGroup = (props: Props) => {
  const root = run(ToggleGroup({ type: 'single', variant: 'segmented', ...props, children: null } as never) as ReactElement)
  const provider = (root.props as Props).children as ReactElement
  return { rootProps: root.props as Props, context: (provider.props as Props).value }
}

const segment = (context: unknown, props: Props) => {
  hooks.context = context
  return ToggleGroupItem({ children: 'x', ...props } as never) as ReactElement
}

beforeEach(() => {
  hooks.setters.length = 0
})

describe('segmented ToggleGroup selection', () => {
  it('never_reports_an_empty_value_when_the_checked_segment_is_pressed_again', () => {
    const onValueChange = vi.fn()
    const { rootProps } = segmentedGroup({ value: 'a', onValueChange })
    rootProps.onValueChange('')
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('stays_controlled_with_an_empty_value_while_nothing_is_selected', () => {
    const { rootProps } = segmentedGroup({})
    expect(rootProps.value).toBe('')
  })

  it('reports_a_newly_chosen_segment_once', () => {
    const onValueChange = vi.fn()
    const { rootProps } = segmentedGroup({ value: 'a', onValueChange })
    rootProps.onValueChange('b')
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith('b')
  })

  it('does_not_report_the_segment_that_is_already_selected', () => {
    const onValueChange = vi.fn()
    const { rootProps } = segmentedGroup({ value: 'a', onValueChange })
    rootProps.onValueChange('a')
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('keeps_its_own_selection_when_uncontrolled_and_starts_from_the_default', () => {
    const onValueChange = vi.fn()
    const { rootProps } = segmentedGroup({ defaultValue: 'a', onValueChange })
    expect(rootProps.value).toBe('a')
    rootProps.onValueChange('b')
    expect(hooks.setters[0]).toHaveBeenCalledWith('b')
    expect(onValueChange).toHaveBeenCalledWith('b')
  })

  // A stand-in focus event: `group.contains` answers whether the previously focused element sits inside the group.
  const focusEvent = (from: 'sibling' | 'outside' | 'nowhere') => {
    const sibling = { name: 'sibling' }
    const group = { contains: (other: unknown) => other === sibling }
    return {
      currentTarget: { closest: () => group },
      relatedTarget: from === 'sibling' ? sibling : from === 'outside' ? { name: 'outside' } : null
    }
  }

  it('selects_a_segment_when_arrow_keys_move_focus_onto_it_from_a_sibling_segment', () => {
    const onValueChange = vi.fn()
    const { context } = segmentedGroup({ value: 'a', onValueChange })
    const onFocus = (segment(context, { value: 'b' }).props as Props).onFocus
    onFocus(focusEvent('sibling'))
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith('b')
  })

  // Radix's Home and End move focus from wherever the previous focus was to the first or last segment; either way the previous focus is a sibling.
  it.each([
    ['Home', 'a'],
    ['End', 'c']
  ] as const)('selects_the_segment_%s_moves_focus_onto_from_another_segment', (_key, target) => {
    const onValueChange = vi.fn()
    const { context } = segmentedGroup({ value: 'b', onValueChange })
    ;(segment(context, { value: target }).props as Props).onFocus(focusEvent('sibling'))
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith(target)
  })

  it('does_not_select_a_segment_when_focus_arrives_from_outside_the_group', () => {
    const onValueChange = vi.fn()
    const { context } = segmentedGroup({ value: 'a', onValueChange })
    const onFocus = (segment(context, { value: 'b' }).props as Props).onFocus
    onFocus(focusEvent('outside'))
    onFocus(focusEvent('nowhere'))
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('does_not_reselect_when_focus_lands_on_the_checked_segment', () => {
    const onValueChange = vi.fn()
    const { context } = segmentedGroup({ value: 'a', onValueChange })
    ;(segment(context, { value: 'a' }).props as Props).onFocus(focusEvent('sibling'))
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('still_runs_a_focus_handler_the_caller_passes', () => {
    const onFocus = vi.fn()
    const { context } = segmentedGroup({ value: 'a' })
    ;(segment(context, { value: 'b', onFocus }).props as Props).onFocus(focusEvent('outside'))
    expect(onFocus).toHaveBeenCalledOnce()
  })

  it('gives_the_tab_stop_to_the_checked_segment_only', () => {
    const { context } = segmentedGroup({ value: 'b' })
    expect((segment(context, { value: 'a' }).props as Props).tabIndex).toBe(-1)
    expect((segment(context, { value: 'b' }).props as Props).tabIndex).toBe(0)
  })
})

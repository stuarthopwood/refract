import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipContent, TooltipProvider } from '@/components/ui/tooltip'
import { markupText } from '@/features/settings/markupText'
import type * as DraftsModule from '@/state/checklist-drafts'
import { draftKey, useChecklistDraftsStore } from '@/state/checklist-drafts'
import { sendItemAction } from '@/state/checklist-item-send'
import type { ChecklistItem } from '../../../../shared/checklist'
import type * as AskValueDrawerModule from './AskValueDrawer'
import { ChecklistItemControls, ChecklistItemControlsView } from './ChecklistItemControls'
import { makeItem } from './checklist-fixtures'
import { drawerTriggerId } from './row-drawers'
import { dismissForm, submitAndRefocus, type ItemFormMode } from './item-controls'

const captured = vi.hoisted(() => ({ onSend: null as ((mode: 'ask' | 'value') => void) | null }))

vi.mock('@/state/checklist-item-send', () => ({ sendItemAction: vi.fn() }))

// zustand's server snapshot is the initial state, so SSR would never see the open drawer; read the live state instead.
vi.mock('@/state/checklist-drafts', async (importOriginal) => {
  const actual = await importOriginal<typeof DraftsModule>()
  const useLive = Object.assign((selector: Parameters<typeof actual.useChecklistDraftsStore>[0]) => selector(actual.useChecklistDraftsStore.getState()), actual.useChecklistDraftsStore)
  return { ...actual, useChecklistDraftsStore: useLive }
})

// Records the drawer's send handler and still renders the real drawer.
vi.mock('./AskValueDrawer', async (importOriginal) => {
  const actual = await importOriginal<typeof AskValueDrawerModule>()
  return {
    ...actual,
    AskValueDrawer: (props: Parameters<typeof actual.AskValueDrawer>[0]) => {
      captured.onSend = props.onSend
      return actual.AskValueDrawer(props)
    }
  }
})

type Props = Parameters<typeof ChecklistItemControlsView>[0]

const baseProps = (item: ChecklistItem, overrides: Partial<Props> = {}): Props => ({
  item,
  open: false,
  text: '',
  agentRunning: true,
  inFlight: false,
  note: undefined,
  focused: false,
  onToggle: () => {},
  onNeedsValue: () => {},
  onRunWithAgent: () => {},
  onTextChange: () => {},
  onSend: () => {},
  onClose: () => {},
  ...overrides
})

const view = (item: ChecklistItem, overrides: Partial<Props> = {}): ReactElement => ChecklistItemControlsView(baseProps(item, overrides))

const collect = (node: ReactNode, match: (props: Record<string, unknown>) => boolean, found: ReactElement<Record<string, unknown>>[] = []) => {
  Children.forEach(node, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return
    if (match(child.props)) found.push(child)
    collect(child.props.children as ReactNode, match, found)
  })
  return found
}

const buttonWith = (root: ReactElement, match: (props: Record<string, unknown>) => boolean): ReactElement<Record<string, unknown>> | undefined =>
  collect(root, match)[0]

const html = (item: ChecklistItem, overrides: Partial<Props> = {}): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChecklistItemControlsView, baseProps(item, overrides))))
const isDisclosure = (props: Record<string, unknown>): boolean => 'aria-expanded' in props
const isRunWithAgent = (props: Record<string, unknown>): boolean => props['aria-disabled'] !== undefined && !('aria-expanded' in props)

/** The text of every tooltip body in a rendered tree; the closed Radix portal is not in static markup, so the tree is read instead. */
const tooltipTexts = (root: ReactElement): string[] => {
  const found: string[] = []
  const walk = (node: ReactNode): void => {
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return
      if (child.type === TooltipContent && typeof child.props.children === 'string') found.push(child.props.children)
      walk(child.props.children as ReactNode)
    })
  }
  walk(root)
  return found
}

/** The text of the element an opening tag's aria-describedby points at. */
const describedText = (markup: string, tag: string): string | null => {
  const id = /aria-describedby="([^"]+)"/.exec(tag)?.[1]
  if (id === undefined) return null
  const target = new RegExp(`<p id="${id}"[^>]*>[\\s\\S]*?</p>`).exec(markup)?.[0]
  return target === undefined ? null : markupText(target).trim()
}

const runTag = (markup: string): string => /<button[^>]*aria-label="Run with agent: [^"]*"[^>]*>/.exec(markup)?.[0] ?? ''

describe('ChecklistItemControls', () => {
  it('disclosure_opens_one_form', () => {
    const onToggle = vi.fn()
    const closed = view(makeItem({ id: 'a' }), { onToggle })
    const disclosure = buttonWith(closed, isDisclosure)
    expect(disclosure?.props['aria-expanded']).toBe(false)
    expect(disclosure?.props['aria-controls']).toBeUndefined()
    ;(disclosure?.props.onClick as () => void)()
    expect(onToggle).toHaveBeenCalledOnce()
    expect(html(makeItem({ id: 'a' }))).not.toContain('<form')

    const open = html(makeItem({ id: 'a' }), { open: true })
    expect(open.match(/<form/g)).toHaveLength(1)
    expect(open).toContain('aria-expanded="true"')
    expect(open).toContain('id="checklist-drawer-askValue-a"')
    expect(open).toContain('aria-controls="checklist-drawer-askValue-a"')
  })

  it('needs_value_button_opens_value_mode', () => {
    const onNeedsValue = vi.fn()
    const needing = makeItem({ id: 'a', requiresValue: true })
    const button = buttonWith(view(needing, { onNeedsValue }), (props) => typeof props['aria-label'] === 'string' && props['aria-label'].startsWith('Needs a value'))
    expect(button).toBeDefined()
    ;(button?.props.onClick as () => void)()
    expect(onNeedsValue).toHaveBeenCalledOnce()

    const markup = html(needing)
    expect(markupText(markup)).toContain('Needs a value')
    expect(markup).toMatch(/<svg[^>]*aria-hidden="true"/)
    expect(html(makeItem({ id: 'a' }))).not.toContain('Needs a value')
    expect(html(makeItem({ id: 'a', requiresValue: true, value: 'v' }))).not.toContain('Needs a value')
  })

  it('run_with_agent_calls_item_message_complete', () => {
    const onRunWithAgent = vi.fn()
    const button = buttonWith(view(makeItem({ id: 'a' }), { onRunWithAgent }), isRunWithAgent)
    expect(button?.props['aria-disabled']).toBe(false)
    ;(button?.props.onClick as () => void)()
    expect(onRunWithAgent).toHaveBeenCalledOnce()
    expect(markupText(html(makeItem({ id: 'a' })))).toContain('Run with agent')

    const blocked = vi.fn()
    const needsValue = buttonWith(view(makeItem({ id: 'a', requiresValue: true }), { onRunWithAgent: blocked }), isRunWithAgent)
    ;(needsValue?.props.onClick as () => void)()
    const stopped = buttonWith(view(makeItem({ id: 'a' }), { onRunWithAgent: blocked, agentRunning: false }), isRunWithAgent)
    ;(stopped?.props.onClick as () => void)()
    const sending = buttonWith(view(makeItem({ id: 'a' }), { onRunWithAgent: blocked, inFlight: true }), isRunWithAgent)
    ;(sending?.props.onClick as () => void)()
    const waiting = buttonWith(view(makeItem({ id: 'a', dependsOn: ['3'], waitingOn: ['3'] }), { onRunWithAgent: blocked }), isRunWithAgent)
    ;(waiting?.props.onClick as () => void)()
    expect(blocked).not.toHaveBeenCalled()
  })

  it('run_with_agent_stays_mounted_aria_disabled_while_in_progress', () => {
    const onRunWithAgent = vi.fn()
    const working = makeItem({ id: 'a', status: 'in_progress' })
    const markup = html(working)
    // The in-flight control is an icon-only spinner button, so its words are the aria-label.
    const tagMatch = /<button[^>]*aria-label="Agent is doing this item: [^"]*"[^>]*>/.exec(markup)?.[0] ?? ''
    expect(tagMatch).toContain('aria-disabled="true"')
    expect(tagMatch).toContain('aria-busy="true"')
    expect(tagMatch).not.toMatch(/\sdisabled=""/)
    const button = buttonWith(view(working, { onRunWithAgent }), isRunWithAgent)
    ;(button?.props.onClick as () => void)()
    expect(onRunWithAgent).not.toHaveBeenCalled()
    expect(markupText(markup)).not.toContain('Run with agent')
  })

  it.each([
    { owner: 'agent', status: 'next', shown: true },
    { owner: 'either', status: 'next', shown: true },
    { owner: 'human', status: 'next', shown: false },
    { owner: 'agent', status: 'complete', shown: false },
    { owner: 'either', status: 'complete', shown: false },
    { owner: 'human', status: 'complete', shown: false },
    { owner: 'agent', status: 'in_progress', shown: false },
    { owner: 'either', status: 'in_progress', shown: false }
  ] as const)('run_with_agent_label_for_a_$owner_step_that_is_$status_is_shown_$shown', ({ owner, status, shown }) => {
    const markup = html(makeItem({ id: 'a', owner, status }))
    expect(markupText(markup).includes('Run with agent')).toBe(shown)
    expect(runTag(markup) !== '').toBe(shown)
  })

  it('a_human_step_that_is_in_progress_has_no_in_flight_indicator', () => {
    expect(html(makeItem({ id: 'a', owner: 'human', status: 'in_progress' }))).not.toContain('Agent is doing this item')
  })

  it('run_with_agent_name_starts_with_its_visible_label', () => {
    const markup = html(makeItem({ id: 'a', text: 'Write the spec' }))
    expect(runTag(markup)).toContain('aria-label="Run with agent: Write the spec"')
  })

  it('the_visible_label_is_one_unbroken_text_node', () => {
    // Mutation: insert a <br /> or a wrapper into the label and it can split mid-word at 240px.
    const button = buttonWith(view(makeItem({ id: 'a' })), isRunWithAgent)
    expect(button?.props.children).toBe('Run with agent')
    expect(String(button?.props.className)).not.toMatch(/truncate|whitespace-nowrap|break-all/)
  })

  it.each([
    { name: 'one_dependency', waitingOn: ['3'], reason: 'Waiting on #3' },
    { name: 'several_dependencies', waitingOn: ['3', '5'], reason: 'Waiting on #3, #5' }
  ])('a_step_waiting_on_$name_reads_the_same_reason_in_the_tooltip_and_the_description', ({ waitingOn, reason }) => {
    const item = makeItem({ id: 'a', dependsOn: waitingOn, waitingOn })
    const markup = html(item)
    const tag = runTag(markup)
    expect(tag).toContain('aria-disabled="true"')
    expect(tag).not.toMatch(/\sdisabled=""/)
    expect(describedText(markup, tag)).toBe(reason)
    expect(tooltipTexts(view(item))).toContain(reason)
  })

  it('a_free_step_has_no_reason_and_no_description', () => {
    const item = makeItem({ id: 'a' })
    const tag = runTag(html(item))
    expect(tag).toContain('aria-disabled="false"')
    expect(tag).not.toContain('aria-describedby')
    expect(tooltipTexts(view(item))).toEqual([])
  })

  it('with_no_agent_running_the_button_is_disabled_with_the_not_running_reason', () => {
    const item = makeItem({ id: 'a' })
    const markup = html(item, { agentRunning: false })
    const tag = runTag(markup)
    expect(tag).toContain('aria-disabled="true"')
    expect(describedText(markup, tag)).toBe('The agent is not running, so it cannot do this item.')
  })

  it('hidden_for_human_or_complete_items', () => {
    expect(html(makeItem({ id: 'a', owner: 'human' }))).not.toContain('Run with agent')
    expect(html(makeItem({ id: 'a', status: 'complete' }))).not.toContain('Run with agent')
  })

  it('hint_is_text_linked_by_aria_describedby', () => {
    const markup = html(makeItem({ id: 'a' }), { agentRunning: false, focused: true })
    const describedBy = /aria-describedby="([^"]+)"/.exec(markup)?.[1] ?? ''
    expect(describedBy).not.toBe('')
    expect(markup).toMatch(new RegExp(`<p id="${describedBy}" class="(?![^"]*sr-only)[^"]*text-xs`))
    expect(markupText(markup)).toContain('The agent is not running')
  })

  // Focus leaving this item's controls (a click elsewhere) hides the hint between that click's mousedown and mouseup; an in-flow hint would slide a control below it out from under the pointer, so the click lands on nothing (#2226).
  describe('hint layout', () => {
    const hintClasses = (markup: string): string => /<p id="[^"]*-do-hint" class="([^"]*)"/.exec(markup)?.[1] ?? ''

    it('a_hint_shown_only_by_focus_floats_over_what_follows_without_taking_the_pointer', () => {
      const classes = hintClasses(html(makeItem({ id: 'a' }), { agentRunning: false, focused: true }))
      expect(classes).toContain('absolute')
      expect(classes).toContain('pointer-events-none')
    })

    it('a_hint_shown_by_an_open_form_stays_in_the_flow', () => {
      const classes = hintClasses(html(makeItem({ id: 'a' }), { agentRunning: false, open: true }))
      expect(classes).toContain('text-xs text-muted-foreground')
      expect(classes).not.toContain('absolute')
    })
  })

  it('a_blocked_do_item_is_described_by_its_reason_even_before_the_hint_is_shown', () => {
    const markup = html(makeItem({ id: 'a' }), { agentRunning: false })
    const describedBy = /aria-describedby="([^"]+)"/.exec(markup)?.[1] ?? ''
    expect(describedBy).not.toBe('')
    expect(markup).toContain(`<p id="${describedBy}" class="sr-only"`)
  })

  describe('rail layout', () => {
    const railOf = (item: ChecklistItem, overrides: Partial<Props> = {}): string => /<div data-testid="checklist-rail"[\s\S]*?(?=<p |<\/div>$)/.exec(html(item, overrides))?.[0] ?? ''
    const dotsOf = (markup: string): number => markup.match(/data-slot="checklist-rail-separator"/g)?.length ?? 0

    it('actions_sit_on_the_rail_right_and_an_item_with_nothing_to_say_has_no_metadata_side', () => {
      // Mutation: render the metadata wrapper unconditionally, or move the buttons out of the actions side.
      const markup = html(makeItem({ id: 'a' }))
      expect(markup).toContain('data-slot="checklist-rail-actions"')
      expect(markup).not.toContain('checklist-rail-metadata')
      expect(markup.indexOf('checklist-rail-actions')).toBeLessThan(markup.indexOf('Ask or provide a value'))
    })

    it('metadata_before_and_after_the_value_reads_in_order_joined_by_dots', () => {
      // Mutation: put the value first, or drop the `·` between entries.
      const markup = html(makeItem({ id: 'a', value: 'x' }), { metaStart: [createElement('span', { key: 't' }, 'TIME'), false, createElement('span', { key: 'd' }, 'DEPS')], metaEnd: [createElement('span', { key: 'w' }, 'WAITING')] })
      expect(markup.indexOf('TIME')).toBeLessThan(markup.indexOf('DEPS'))
      expect(markup.indexOf('DEPS')).toBeLessThan(markup.indexOf('aria-label="Value set for Item a"'))
      expect(markup.indexOf('aria-label="Value set for Item a"')).toBeLessThan(markup.indexOf('WAITING'))
      expect(dotsOf(markup)).toBe(3)
    })

    it('a_single_metadata_entry_has_no_leading_dot', () => {
      expect(dotsOf(html(makeItem({ id: 'a', value: 'x' })))).toBe(0)
    })

    it('value_set_is_a_rail_button_that_opens_the_value_form', () => {
      const onNeedsValue = vi.fn()
      // The rail takes its metadata as a prop, not as children, so the walk starts from that prop.
      const rail = buttonWith(view(makeItem({ id: 'a', value: 'x' }), { onNeedsValue }), (props) => 'metadata' in props)
      const valueSet = buttonWith(createElement('div', null, rail?.props.metadata as ReactNode), (props) => props.label === 'Value set for Item a')
      expect(valueSet).toBeDefined()
      ;(valueSet?.props.onClick as () => void)()
      expect(onNeedsValue).toHaveBeenCalledOnce()
      expect(html(makeItem({ id: 'a' }))).not.toContain('Value set')
      expect(html(makeItem({ id: 'a', value: '' }))).not.toContain('Value set')
    })

    it('an_open_form_shows_the_stored_value_as_plain_text', () => {
      expect(html(makeItem({ id: 'a', value: 'line1\nline2' }), { open: true })).toMatch(/whitespace-pre-wrap break-words[^>]*><span[^>]*>Value: <\/span>line1\nline2/)
    })

    it('the_do_button_keeps_the_rail_while_the_agent_works', () => {
      expect(railOf(makeItem({ id: 'a', status: 'in_progress' }))).toContain('aria-busy="true"')
    })
  })

  it('escape_returns_focus_to_disclosure', () => {
    const order: string[] = []
    dismissForm(() => order.push('close'), { focus: () => order.push('focus') })
    expect(order).toEqual(['close', 'focus'])
  })

  it('success_returns_focus', async () => {
    const focus = vi.fn()
    await submitAndRefocus(() => Promise.resolve(true), { focus })
    expect(focus).toHaveBeenCalledOnce()
    const refusedFocus = vi.fn()
    await submitAndRefocus(() => Promise.resolve(false), { focus: refusedFocus })
    expect(refusedFocus).not.toHaveBeenCalled()
  })

  it('a_step_assigned_to_another_manager_keeps_every_control_for_the_developer', () => {
    const onRunWithAgent = vi.fn()
    const own = makeItem({ id: 'a', requiresValue: true, value: 'v', valueBy: 'developer' })
    const theirs = makeItem({ id: 'a', requiresValue: true, value: 'v', valueBy: 'developer', assignee: 'm2' })

    const markup = html(theirs, { open: true })
    expect(markup).toContain('Ask or provide a value')
    expect(markup.match(/<form/g)).toHaveLength(1)
    expect(markupText(markup)).toContain('Run with agent')
    const runWithAgent = buttonWith(view(theirs, { onRunWithAgent }), isRunWithAgent)
    expect(runWithAgent?.props['aria-disabled']).toBe(buttonWith(view(own), isRunWithAgent)?.props['aria-disabled'])
    expect(runWithAgent?.props['aria-disabled']).toBe(false)
    ;(runWithAgent?.props.onClick as () => void)()
    expect(onRunWithAgent).toHaveBeenCalledOnce()

    const needs = makeItem({ id: 'b', requiresValue: true, assignee: 'm2' })
    expect(markupText(html(needs))).toContain('Needs a value')
  })

  describe('Ask / Value default segment (FR-895)', () => {
    const saved = makeItem({ id: 'a', value: 'v', valueBy: 'developer' })
    const opensOnValue = (item: ChecklistItem, overrides: Partial<Props>): unknown => buttonWith(view(item, { open: true, ...overrides }), (props) => 'needsValue' in props)?.props.needsValue

    it('a_saved_value_opened_from_the_ask_value_trigger_opens_on_ask_agent', () => {
      expect(opensOnValue(saved, { triggerId: drawerTriggerId('ask', 'a') })).toBe(false)
    })

    it('a_saved_value_opened_from_the_value_set_trigger_opens_on_provide_value', () => {
      expect(opensOnValue(saved, { triggerId: drawerTriggerId('valueSet', 'a') })).toBe(true)
    })

    it('a_step_awaiting_input_opens_on_provide_value_from_its_needs_a_value_trigger', () => {
      const awaiting = makeItem({ id: 'b', requiresValue: true })
      expect(opensOnValue(awaiting, { triggerId: drawerTriggerId('ask', 'b') })).toBe(true)
    })

    it('a_step_without_a_value_opens_on_ask_agent', () => {
      expect(opensOnValue(makeItem({ id: 'c' }), { triggerId: drawerTriggerId('ask', 'c') })).toBe(false)
    })

    it('the_ask_value_drawer_lets_focus_fall_back_to_the_other_control_that_stands_for_it', () => {
      const drawer = buttonWith(view(saved, { open: true, triggerId: drawerTriggerId('valueSet', 'a') }), (props) => 'fallbackTriggerIds' in props)
      expect(drawer?.props.fallbackTriggerIds).toEqual([drawerTriggerId('ask', 'a'), drawerTriggerId('valueSet', 'a')])
    })
  })

  describe('sending from the Ask / Value drawer', () => {
    const key = draftKey({ sessionId: 's1', checklistId: 'p1', itemId: 'a' })
    // The text is sent as typed: no trimming, line breaks and non-ASCII kept.
    const typed = '  What is the\n  naïve cost? 💸 '

    beforeEach(() => {
      captured.onSend = null
      useChecklistDraftsStore.setState({ openDrawers: {}, drafts: {}, inFlight: {}, notes: {} })
      vi.mocked(sendItemAction).mockReset()
      // A refused send never reaches the focus return, which needs a DOM this suite does not have.
      vi.mocked(sendItemAction).mockResolvedValue(false)
    })

    const sendFrom = (agentRunning: boolean, mode: ItemFormMode): void => {
      const drafts = useChecklistDraftsStore.getState()
      drafts.openDrawer(key, 'askValue', drawerTriggerId('ask', 'a'))
      drafts.setText(key, typed)
      renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChecklistItemControls, { sessionId: 's1', checklistId: 'p1', item: makeItem({ id: 'a' }), agentRunning })))
      expect(captured.onSend).not.toBeNull()
      captured.onSend?.(mode)
    }

    it.each([
      { name: 'an ask to a running agent', mode: 'ask', agentRunning: true },
      { name: 'a value to a running agent', mode: 'value', agentRunning: true },
      { name: 'a value with no agent running', mode: 'value', agentRunning: false }
    ] as const)('$name reaches the send path as the chosen action with the typed text unchanged', ({ mode, agentRunning }) => {
      sendFrom(agentRunning, mode)
      expect(sendItemAction).toHaveBeenCalledExactlyOnceWith({ sessionId: 's1', itemId: 'a', action: mode, text: typed, agentRunning })
    })
  })
})

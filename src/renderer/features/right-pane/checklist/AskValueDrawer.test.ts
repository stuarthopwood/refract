// The repo has no jsdom, so the drawer renders to a string. `useState` keeps its slots between renders while a "mount" is live,
// which lets a test choose a segment, render again and see the choice, then remount and see the default.
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ReactModule from 'react'
import { ASK_UNAVAILABLE_REASON, type ItemFormMode } from './item-controls'
import type * as ItemFormModule from './ItemForm'
import { AskValueDrawer, type AskValueDrawerProps } from './AskValueDrawer'

const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as unknown[], live: false }))
const captured = vi.hoisted(() => ({ modeControl: null as ReactNode, onSend: null as (() => void) | null }))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>()
  return {
    ...actual,
    useState: <T>(initial: T | (() => T)): [T, (next: T) => void] => {
      if (!hooks.live) return actual.useState(initial)
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial
      return [hooks.slots[index] as T, (next) => void (hooks.slots[index] = next)]
    }
  }
})

vi.mock('./ItemForm', async (importOriginal) => {
  const actual = await importOriginal<typeof ItemFormModule>()
  return {
    ...actual,
    ItemForm: (props: Parameters<typeof actual.ItemForm>[0]) => {
      captured.modeControl = props.modeControl
      captured.onSend = props.onSend
      return actual.ItemForm(props)
    }
  }
})

const props = (overrides: Partial<AskValueDrawerProps>): AskValueDrawerProps => ({
  itemText: 'Write the spec',
  text: 'hello',
  agentRunning: true,
  inFlight: false,
  needsValue: false,
  onTextChange: () => {},
  onSend: () => {},
  onClose: () => {},
  ...overrides
})

const mount = (): void => {
  hooks.slots = []
  hooks.live = true
}

const render = (overrides: Partial<AskValueDrawerProps>): string => {
  hooks.cursor = 0
  return renderToStaticMarkup(createElement(AskValueDrawer, props(overrides)))
}

/** The labels of the radios that are checked; exactly one is expected. */
const checkedLabel = (html: string): string[] =>
  [...html.matchAll(/<button([^>]*role="radio"[^>]*)>([^<]*)<\/button>/g)].filter((radio) => /aria-checked="true"/.test(radio[1] ?? '')).map((radio) => radio[2] ?? '')

const find = (node: ReactNode, match: (elementProps: Record<string, unknown>) => boolean, found: ReactElement<Record<string, unknown>>[] = []): ReactElement<Record<string, unknown>>[] => {
  Children.forEach(node, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return
    if (match(child.props)) found.push(child)
    find(child.props.children as ReactNode, match, found)
  })
  return found
}

/** Selects a segment the way the segmented group does. */
const choose = (next: string): void => {
  const group = find(captured.modeControl, (elementProps) => typeof elementProps.onValueChange === 'function')[0]
  ;(group?.props.onValueChange as (value: string) => void)(next)
}

describe('AskValueDrawer', () => {
  beforeEach(() => {
    hooks.live = false
    captured.modeControl = null
    captured.onSend = null
  })

  it.each([
    { needsValue: false, agentRunning: true, expected: 'Ask agent', composer: 'Question for Write the spec' },
    { needsValue: true, agentRunning: true, expected: 'Provide value', composer: 'Value for Write the spec' },
    { needsValue: false, agentRunning: false, expected: 'Provide value', composer: 'Value for Write the spec' },
    { needsValue: true, agentRunning: false, expected: 'Provide value', composer: 'Value for Write the spec' }
  ])('opens on $expected (needsValue $needsValue, agent running $agentRunning)', ({ needsValue, agentRunning, expected, composer }) => {
    mount()
    const html = render({ needsValue, agentRunning })
    expect(checkedLabel(html)).toEqual([expected])
    expect(/<textarea[^>]*aria-label="([^"]*)"/.exec(html)?.[1]).toBe(composer)
  })

  it('with_no_agent_ask_stays_visible_and_disabled_and_the_reason_is_on_screen', () => {
    mount()
    const html = render({ agentRunning: false })
    expect(/<button[^>]*role="radio"[^>]*>(?=Ask agent)/.exec(html)?.[0]).toMatch(/\sdisabled=""/)
    expect(html).toContain(ASK_UNAVAILABLE_REASON)
  })

  it('a_fresh_mount_resets_the_choice_to_the_default', () => {
    mount()
    render({ needsValue: false })
    choose('value')
    expect(checkedLabel(render({ needsValue: false }))).toEqual(['Provide value'])
    mount()
    expect(checkedLabel(render({ needsValue: false }))).toEqual(['Ask agent'])

    mount()
    render({ needsValue: true })
    choose('ask')
    expect(checkedLabel(render({ needsValue: true }))).toEqual(['Ask agent'])
    mount()
    expect(checkedLabel(render({ needsValue: true }))).toEqual(['Provide value'])
  })

  it.each([
    { name: 'the_default_ask', needsValue: false, choice: null, expected: 'ask' },
    { name: 'the_default_value_for_a_step_that_needs_one', needsValue: true, choice: null, expected: 'value' },
    { name: 'a_chosen_value', needsValue: false, choice: 'value', expected: 'value' },
    { name: 'a_chosen_ask', needsValue: true, choice: 'ask', expected: 'ask' }
  ] as const)('send_hands_the_caller_$name', ({ needsValue, choice, expected }) => {
    const onSend = vi.fn<(mode: ItemFormMode) => void>()
    mount()
    render({ needsValue, onSend })
    if (choice !== null) {
      choose(choice)
      render({ needsValue, onSend })
    }
    expect(onSend).not.toHaveBeenCalled()
    captured.onSend?.()
    expect(onSend).toHaveBeenCalledExactlyOnceWith(expected)
  })

  it('an_ask_choice_is_sent_as_a_value_once_the_agent_has_stopped', () => {
    const onSend = vi.fn<(mode: ItemFormMode) => void>()
    mount()
    render({ onSend })
    expect(checkedLabel(render({ onSend, agentRunning: false }))).toEqual(['Provide value'])
    captured.onSend?.()
    expect(onSend).toHaveBeenCalledExactlyOnceWith('value')
  })

  it('a_deselect_changes_nothing', () => {
    mount()
    render({ needsValue: false })
    choose('')
    expect(checkedLabel(render({ needsValue: false }))).toEqual(['Ask agent'])
  })

  it('the_drawer_offers_no_run_with_agent_and_its_ask_segment_still_sends_an_ask', () => {
    const onSend = vi.fn<(mode: ItemFormMode) => void>()
    mount()
    const html = render({ onSend, needsValue: false })
    expect(html).not.toContain('Run with agent')
    captured.onSend?.()
    expect(onSend).toHaveBeenCalledExactlyOnceWith('ask')
  })
})

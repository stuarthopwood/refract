// The repo has no jsdom, so keyboard reach is proven as in the checklist source line test: each action is a native
// button wired through onClick alone, which the browser activates on Enter and Space.
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { EntryActionButtons } from './MessageEntryActions'
import type { MessageActionState } from './MessageActions'

const idle = (): MessageActionState => ({ reason: null, busy: false, error: null, rewindToHere: vi.fn(), editAndResend: vi.fn(), fork: vi.fn() })
const working = (): MessageActionState => ({ ...idle(), reason: 'Wait until the agent has finished.' })

const render = (actions: MessageActionState, set: 'full' | 'fork') =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(EntryActionButtons, { actions, set, snippet: 'Fix the login bug' })))

function findButtons(node: ReactNode, out: ReactElement<Record<string, unknown>>[] = []) {
  if (Array.isArray(node)) node.forEach((child) => findButtons(child, out))
  else if (isValidElement<Record<string, unknown>>(node)) {
    if (typeof node.props.label === 'string') out.push(node)
    else findButtons(node.props.children as ReactNode, out)
  }
  return out
}

const buttonsOf = (actions: MessageActionState, set: 'full' | 'fork') => findButtons(EntryActionButtons({ actions, set, snippet: 'Fix the login bug' }))
const click = (button: ReactElement<Record<string, unknown>> | undefined) => (button?.props.onClick as () => void)()

beforeEach(() => vi.restoreAllMocks())

describe('message entry actions', () => {
  it('a_plain_user_message_offers_edit_rewind_and_fork_each_named_by_its_words', () => {
    const html = render(idle(), 'full')
    expect(html).toContain('aria-label="Edit and resend: Fix the login bug"')
    expect(html).toContain('aria-label="Rewind to here: Fix the login bug"')
    expect(html).toContain('aria-label="Fork from here: Fix the login bug"')
    expect(html).not.toContain('aria-disabled="true"')
  })

  it('a_reply_or_a_sourced_turn_offers_fork_only', () => {
    const html = render(idle(), 'fork')
    expect(html).toContain('Fork from here: Fix the login bug')
    expect(html).not.toContain('Rewind to here')
    expect(html).not.toContain('Edit and resend')
  })

  it('a_working_agent_turns_every_action_off_and_says_why', () => {
    const html = render(working(), 'full')
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(3)
    expect(html.match(/aria-describedby="/g)).toHaveLength(3)
    expect(html).toContain('Wait until the agent has finished.')
  })

  it('a_click_runs_its_own_action_when_idle', () => {
    const actions = idle()
    const [edit, rewind, fork] = buttonsOf(actions, 'full')
    click(edit)
    click(rewind)
    click(fork)
    expect(actions.editAndResend).toHaveBeenCalledTimes(1)
    expect(actions.rewindToHere).toHaveBeenCalledTimes(1)
    expect(actions.fork).toHaveBeenCalledTimes(1)
  })

  it('a_click_does_nothing_while_the_agent_works_or_an_action_runs', () => {
    const blocked = [working(), { ...idle(), busy: true }]
    for (const actions of blocked) {
      for (const button of buttonsOf(actions, 'full')) click(button)
      expect(actions.editAndResend).not.toHaveBeenCalled()
      expect(actions.rewindToHere).not.toHaveBeenCalled()
      expect(actions.fork).not.toHaveBeenCalled()
    }
  })
})

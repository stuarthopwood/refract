// The repo has no jsdom, so the pane is checked as markup (what the browser would expose) and by calling the
// handlers it gives its rows, read from the element tree it returns inside a probe so its hooks have a dispatcher.
import { Children, createElement, isValidElement, type MutableRefObject, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ConversationTree, ConversationTreeEntry } from '../../../shared/model'
import { ConversationTreePane, focusRewindInvoker, type ConversationTreePaneProps } from './ConversationTreePane'
import { ConversationTreeRow, type ConversationTreeRowProps } from './ConversationTreeRow'
import { NOT_CURRENT_TREE_REASON, NOT_IDLE_TREE_REASON, NO_AGENT_TREE_MESSAGE } from './conversationTree'
import type { ConversationActions } from './useConversationActions'
import type { SelectedConversationTree } from './useSelectedConversationTree'

const E1: ConversationTreeEntry = { id: 'e1', parentId: null, role: 'user', text: 'Fix the build', timestamp: null, label: null }
const E2: ConversationTreeEntry = { id: 'e2', parentId: 'e1', role: 'assistant', text: 'Done', timestamp: null, label: 'Keep' }
const TREE: ConversationTree = { leafId: 'e2', entries: [E1, E2] }

function selection(over: Partial<SelectedConversationTree> = {}): SelectedConversationTree {
  return { tree: TREE, loading: false, error: null, setTree: vi.fn(), ...over }
}

function actions(over: Partial<ConversationActions> = {}): ConversationActions {
  return { reason: null, busy: false, actionError: null, notice: null, setNotice: vi.fn(), fork: vi.fn(), requestRewind: vi.fn(), ...over } as unknown as ConversationActions
}

function paneProps(over: Partial<ConversationTreePaneProps> = {}): ConversationTreePaneProps {
  return { sessionId: 's1', title: 'Fix the build', selected: selection(), isCurrent: true, conversation: actions(), rewindInvokerId: { current: null }, ...over }
}

function markup(props: ConversationTreePaneProps): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ConversationTreePane, props)))
}

function rowsOf(props: ConversationTreePaneProps): ReactElement<ConversationTreeRowProps>[] {
  let tree: ReactNode = null
  function Probe() {
    tree = ConversationTreePane(props)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  const found: ReactElement<ConversationTreeRowProps>[] = []
  const walk = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<{ children?: ReactNode }>(child)) return
      if (child.type === ConversationTreeRow) found.push(child as ReactElement<ConversationTreeRowProps>)
      walk(child.props.children)
    })
  walk(tree)
  return found
}

/** The opening tag of the button named by `label`, so attributes are read off that one button only. */
function buttonTag(html: string, label: string): string {
  const tag = html.match(new RegExp(`<button[^>]*aria-label="${label}[^"]*"[^>]*>`))
  if (!tag) throw new Error(`no button named ${label}`)
  return tag[0]
}

function reasonId(html: string, reason: string): string {
  const id = html.match(new RegExp(`<p[^>]*id="([^"]+)"[^>]*>${reason}</p>`))
  if (!id?.[1]) throw new Error(`the reason "${reason}" is not on screen with an id`)
  return id[1]
}

afterEach(() => vi.unstubAllGlobals())

describe('Conversation tree pane regions (FR-881, SC-230)', () => {
  it('Given a tree, When the pane renders, Then it is a region for the selected Conversation with a Messages list of its entries', () => {
    const html = markup(paneProps())
    expect(html).toContain('<section aria-label="Conversation tree for the selected Conversation"')
    expect(html).toContain('<ul aria-label="Messages"')
    expect(html.match(/data-entry-id="/g)).toHaveLength(2)
  })

  it('Given no messages yet, When the pane renders, Then it says so and shows no list', () => {
    const html = markup(paneProps({ selected: selection({ tree: { leafId: null, entries: [] } }) }))
    expect(html).toContain('No messages in this Conversation yet.')
    expect(html).not.toContain('aria-label="Messages"')
  })

  it('Given a read in flight, When the pane renders, Then it shows Loading and no list', () => {
    const html = markup(paneProps({ selected: selection({ loading: true, tree: null }) }))
    expect(html).toContain('Loading…')
    expect(html).not.toContain('aria-label="Messages"')
  })

  it('Given a stopped Session, When the read failed, Then the pane shows the agent-not-running message as an alert', () => {
    const html = markup(paneProps({ selected: selection({ error: NO_AGENT_TREE_MESSAGE, tree: null }) }))
    expect(html).toContain('role="alert"')
    expect(html).toContain('agent is not running')
    expect(html).not.toContain('aria-label="Messages"')
  })

  it('Given a read that failed, When the pane renders, Then the failure shows inline and the list does not', () => {
    const html = markup(paneProps({ selected: selection({ error: 'The Conversation file is unreadable.', tree: null }) }))
    expect(html).toContain('The Conversation file is unreadable.')
    expect(html).not.toContain('aria-label="Messages"')
  })

  it('Given a Conversation not yet selected, When the pane renders, Then it shows neither a list nor an empty message', () => {
    const html = markup(paneProps({ selected: selection({ tree: null }), isCurrent: false }))
    expect(html).not.toContain('aria-label="Messages"')
    expect(html).not.toContain('No messages in this Conversation yet.')
  })
})

describe('Conversation tree pane gating (FR-883, FR-884, SC-232)', () => {
  it('Given the current Conversation while idle, When the pane renders, Then Label, Rewind and Fork are enabled and no reason shows', () => {
    const html = markup(paneProps())
    for (const label of ['Rewind to here', 'Fork from here', 'Edit label for Agent']) {
      expect(buttonTag(html, label)).toContain('aria-disabled="false"')
      expect(buttonTag(html, label)).not.toContain('aria-describedby')
    }
    expect(html).not.toContain(NOT_CURRENT_TREE_REASON)
    expect(html).not.toContain(NOT_IDLE_TREE_REASON)
  })

  it('Given another Conversation, When the pane renders, Then Rewind, Fork and Label are disabled and tied to the visible reason', () => {
    const html = markup(paneProps({ isCurrent: false }))
    const id = reasonId(html, NOT_CURRENT_TREE_REASON)
    for (const label of ['Rewind to here', 'Fork from here', 'Add label for You', 'Edit label for Agent']) {
      const tag = buttonTag(html, label)
      expect(tag).toContain('aria-disabled="true"')
      expect(tag).toContain(`aria-describedby="${id}"`)
    }
  })

  it('Given the current Conversation while a turn runs, When the pane renders, Then Rewind and Fork show the not-idle reason and Label stays enabled', () => {
    const html = markup(paneProps({ conversation: actions({ reason: NOT_IDLE_TREE_REASON }) }))
    const id = reasonId(html, NOT_IDLE_TREE_REASON)
    for (const label of ['Rewind to here', 'Fork from here']) {
      expect(buttonTag(html, label)).toContain('aria-disabled="true"')
      expect(buttonTag(html, label)).toContain(`aria-describedby="${id}"`)
    }
    expect(buttonTag(html, 'Add label for You')).toContain('aria-disabled="false"')
    expect(html).not.toContain(NOT_CURRENT_TREE_REASON)
  })

  it('Given another Conversation while a turn runs, When the pane renders, Then the not-current reason wins', () => {
    const html = markup(paneProps({ isCurrent: false, conversation: actions({ reason: NOT_IDLE_TREE_REASON }) }))
    expect(html).toContain(NOT_CURRENT_TREE_REASON)
    expect(html).not.toContain(NOT_IDLE_TREE_REASON)
  })

  it('Given another Conversation, When the pane renders, Then the reason is pinned above the scrolling tree, not inside it', () => {
    const html = markup(paneProps({ isCurrent: false }))
    const scroller = html.indexOf('overflow-y-auto')
    expect(scroller).toBeGreaterThan(-1)
    expect(html.indexOf(NOT_CURRENT_TREE_REASON)).toBeLessThan(scroller)
    expect(html.lastIndexOf(NOT_CURRENT_TREE_REASON)).toBeLessThan(scroller)
  })

  it('Given nothing is selected, When the pane renders, Then there is no header and no reason', () => {
    const html = markup(paneProps({ title: null, isCurrent: false, selected: selection({ tree: null }) }))
    expect(html).not.toContain(NOT_CURRENT_TREE_REASON)
    expect(html).not.toContain('Fix the build')
  })

  it('Given a selected Conversation, When the pane renders, Then a header names it', () => {
    expect(markup(paneProps({ title: 'Plan the release' }))).toContain('Plan the release')
  })

  it('Given a Rewind or Fork in flight, When the pane renders, Then both are disabled without a stale reason', () => {
    const html = markup(paneProps({ conversation: actions({ busy: true }) }))
    expect(buttonTag(html, 'Rewind to here')).toContain('aria-disabled="true"')
    expect(buttonTag(html, 'Fork from here')).toContain('aria-disabled="true"')
    expect(buttonTag(html, 'Rewind to here')).not.toContain('aria-describedby')
  })

  it('Given a failed Fork on one message, When the pane renders, Then only that row shows the failure', () => {
    const html = markup(paneProps({ conversation: actions({ actionError: { entryId: 'e2', message: 'That message is gone.' } }) }))
    expect(html.match(/That message is gone\./g)).toHaveLength(1)
    const [first, second] = html.split('data-entry-id="e2"')
    expect(first).not.toContain('That message is gone.')
    expect(second).toContain('That message is gone.')
  })

  it('Given a notice, When the pane renders, Then it is visible, and without one the live region stays screen-reader-only', () => {
    const shown = markup(paneProps({ conversation: actions({ notice: 'Label saved' }) }))
    expect(shown).toMatch(/<p[^>]*class="(?:(?!sr-only)[^"])*"[^>]*>Label saved<\/p>/)
    expect(markup(paneProps())).toMatch(/<p[^>]*class="[^"]*sr-only[^"]*"[^>]*><\/p>/)
  })
})

describe('Conversation tree pane actions', () => {
  it('Given a Rewind request on a message, When the row asks, Then the invoker is remembered and the confirmation opens to recover the message', () => {
    const rewindInvokerId: MutableRefObject<string | null> = { current: null }
    const conversation = actions()
    const [first] = rowsOf(paneProps({ conversation, rewindInvokerId }))
    first?.props.onRewind(E1)
    expect(rewindInvokerId.current).toBe('e1')
    expect(conversation.requestRewind).toHaveBeenCalledExactlyOnceWith(E1, 'recover')
  })

  it('Given a Fork request on a message, When the row asks, Then the Conversation action gets that entry', () => {
    const conversation = actions()
    rowsOf(paneProps({ conversation }))[1]?.props.onFork(E2)
    expect(conversation.fork).toHaveBeenCalledExactlyOnceWith(E2)
  })

  it('Given a tree, When rows are built, Then each row gets its indent depth and only the leaf is current', () => {
    const [first, second] = rowsOf(paneProps())
    expect([first?.props.depth, second?.props.depth]).toEqual([0, 1])
    expect([first?.props.isLeaf, second?.props.isLeaf]).toEqual([false, true])
  })

  it('Given another Conversation, When rows are built, Then labelling is refused on every row', () => {
    expect(rowsOf(paneProps({ isCurrent: false })).map((row) => row.props.labelDisabled)).toEqual([true, true])
    expect(rowsOf(paneProps()).map((row) => row.props.labelDisabled)).toEqual([false, false])
  })

  it('Given a label that saves, When the row saves it, Then the label is written, the entry shows it and a notice says so', async () => {
    const label = vi.fn().mockResolvedValue({ ok: true, value: null })
    vi.stubGlobal('window', { refract: { conversations: { label } } })
    const selected = selection()
    const conversation = actions()
    const failure = await rowsOf(paneProps({ selected, conversation }))[0]?.props.onLabel(E1, '  Start  ')
    expect(failure).toBeNull()
    expect(label).toHaveBeenCalledExactlyOnceWith('s1', 'e1', 'Start')
    const update = vi.mocked(selected.setTree).mock.calls[0]?.[0] as (current: ConversationTree | null) => ConversationTree | null
    expect(update(TREE)?.entries.map((entry) => entry.label)).toEqual(['Start', 'Keep'])
    expect(conversation.setNotice).toHaveBeenLastCalledWith('Label saved')
  })

  it('Given a label cleared to empty, When the row saves it, Then the entry loses its label and the notice says removed', async () => {
    const label = vi.fn().mockResolvedValue({ ok: true, value: null })
    vi.stubGlobal('window', { refract: { conversations: { label } } })
    const selected = selection()
    const conversation = actions()
    await rowsOf(paneProps({ selected, conversation }))[1]?.props.onLabel(E2, '   ')
    const update = vi.mocked(selected.setTree).mock.calls[0]?.[0] as (current: ConversationTree | null) => ConversationTree | null
    expect(update(TREE)?.entries.map((entry) => entry.label)).toEqual([null, null])
    expect(conversation.setNotice).toHaveBeenLastCalledWith('Label removed')
  })

  it('Given a label that fails to save, When the row saves it, Then the failure comes back and the tree is untouched', async () => {
    const label = vi.fn().mockResolvedValue({ ok: false, error: { code: 'internal', message: 'OMP refused the label.' } })
    vi.stubGlobal('window', { refract: { conversations: { label } } })
    const selected = selection()
    const failure = await rowsOf(paneProps({ selected }))[0]?.props.onLabel(E1, 'Start')
    expect(failure).toBe('OMP refused the label.')
    expect(selected.setTree).not.toHaveBeenCalled()
  })

  it('Given an unchanged label, When the row saves it, Then nothing is written and no notice shows', async () => {
    const label = vi.fn()
    vi.stubGlobal('window', { refract: { conversations: { label } } })
    const conversation = actions()
    expect(await rowsOf(paneProps({ conversation }))[1]?.props.onLabel(E2, 'Keep')).toBeNull()
    expect(label).not.toHaveBeenCalled()
    expect(conversation.setNotice).toHaveBeenCalledExactlyOnceWith(null)
  })
})

describe('Focus after a Rewind (FR-884)', () => {
  it('Given the Rewind button of the invoking message is still there, When focus returns, Then it takes focus', () => {
    const focus = vi.fn()
    const querySelector = vi.fn().mockReturnValue({ focus })
    vi.stubGlobal('document', { querySelector })
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    expect(focusRewindInvoker('e2')).toBe(true)
    expect(querySelector).toHaveBeenCalledWith('[data-entry-id="e2"] [data-action="rewind"]')
    expect(focus).toHaveBeenCalledOnce()
  })

  it.each([
    ['there is no invoker', null, { querySelector: vi.fn() }],
    ['the invoking row has left the list', 'e9', { querySelector: vi.fn().mockReturnValue(null) }]
  ])('Given %s, When focus returns, Then nothing is focused and the caller is told', (_name, invoker, doc) => {
    vi.stubGlobal('document', doc)
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    expect(focusRewindInvoker(invoker)).toBe(false)
  })
})

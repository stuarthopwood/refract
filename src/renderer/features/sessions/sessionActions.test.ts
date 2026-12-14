import { describe, expect, it, vi } from 'vitest'

// The `@/state` barrel registers dev globals on `window`, which this DOM-free test has none of.
vi.mock('@/state', () => ({}))

import { PlusIcon } from 'lucide-react'
import type { SessionSummary } from '../../../shared/ipc'
import { buildSessionRowActions, type SessionRowAction, type SessionRowActionHandlers } from './sessionActions'

const NOOP = () => undefined
const HANDLERS: SessionRowActionHandlers = {
  newConversation: { blockedReason: null, onSelect: NOOP },
  onRename: NOOP, onOpenInSplit: NOOP, onCopyPath: NOOP, onReveal: NOOP, onArchive: NOOP, onRestore: NOOP, onHide: NOOP,
  onUnhide: NOOP, onStopAgent: NOOP, onStartAgent: NOOP, onTogglePause: NOOP, onDelete: NOOP
}

function personal(name: string): SessionSummary {
  return { kind: 'personal', id: 'p', name, status: 'idle', archivedAt: null } as unknown as SessionSummary
}

const protectedReasons = (actions: SessionRowAction[]) =>
  actions.flatMap((action) => (action.kind === 'item' && (action.key === 'archive' || action.key === 'delete') ? [action.reason] : []))

describe('buildSessionRowActions for the Personal Agent', () => {
  it.each(['My Agent', 'Skippy'])('Given the name %s, Then Archive and Delete are refused naming it', (name) => {
    const reason = `${name} (your Personal Agent) can't be archived or deleted.`
    expect(protectedReasons(buildSessionRowActions(personal(name), HANDLERS))).toEqual([reason, reason])
  })

  it('Given a rename, Then the refusal follows the new name', () => {
    expect(protectedReasons(buildSessionRowActions(personal('Skippy'), HANDLERS))[0]).toContain('Skippy')
    expect(protectedReasons(buildSessionRowActions(personal('Ada'), HANDLERS))[0]).toContain('Ada')
  })
})

function newConversationItem(session: SessionSummary, blockedReason: string | null, onSelect = NOOP) {
  const actions = buildSessionRowActions(session, { ...HANDLERS, newConversation: { blockedReason, onSelect } })
  return { first: actions[0], actions }
}

describe('buildSessionRowActions New conversation', () => {
  it('Given an idle Session, Then "New conversation" opens the menu with no separator before it, and runs the handler', () => {
    const onSelect = vi.fn()
    const { first } = newConversationItem(personal('Skippy'), null, onSelect)
    expect(first).toMatchObject({ kind: 'item', key: 'new-conversation', icon: PlusIcon, label: 'New conversation' })
    expect(first).not.toHaveProperty('disabled')
    if (first?.kind === 'item') first.onSelect()
    expect(onSelect).toHaveBeenCalledOnce()
  })

  it('Given a blocked Session, Then the item is disabled and carries the blocked reason', () => {
    const { first } = newConversationItem(personal('Skippy'), 'The agent is working.')
    expect(first).toMatchObject({ kind: 'item', key: 'new-conversation', disabled: true, reason: 'The agent is working.' })
  })

  it('Given any Session, Then no "New session from" item is offered', () => {
    const { actions } = newConversationItem(personal('Skippy'), null)
    expect(actions.some((action) => action.kind === 'item' && /New session/i.test(action.label))).toBe(false)
  })
})

function project(overrides: Record<string, unknown>): SessionSummary {
  return { kind: 'project', id: 's', name: 'Project Session', status: 'idle', archivedAt: null, hiddenAt: null, ...overrides } as unknown as SessionSummary
}

const PREWALK = { state: 'off', onToggle: NOOP } as const
/** Renders the list as item keys with `|` for a separator. */
const shape = (session: SessionSummary) =>
  buildSessionRowActions(session, { ...HANDLERS, prewalk: PREWALK })
    .map((action) => (action.kind === 'separator' ? '|' : action.key))
    .join(' ')

describe('buildSessionRowActions groups', () => {
  it.each([
    ['a running Project Session', project({ status: 'running' }), 'new-conversation pause stop archive | rename open-in-split copy-path reveal | hide | delete'],
    ['an idle Project Session', project({}), 'new-conversation pause stop prewalk archive | rename open-in-split copy-path reveal | hide | delete'],
    ['a stopped Project Session', project({ status: 'stopped' }), 'new-conversation start archive | rename open-in-split copy-path reveal | hide | delete'],
    ['a paused stopped Project Session', project({ status: 'stopped', pause: 'paused' }), 'new-conversation start pause archive | rename open-in-split copy-path reveal | hide | delete'],
    ['an archived Project Session', project({ status: 'stopped', archivedAt: 1 }), 'new-conversation restore | rename open-in-split copy-path reveal | hide | delete'],
    ['a hidden Project Session', project({ hiddenAt: 1 }), 'new-conversation pause stop prewalk archive | rename open-in-split copy-path reveal | unhide | delete'],
    ['the Personal Agent', personal('Skippy'), 'new-conversation pause stop prewalk archive | rename open-in-split | delete']
  ])('Given %s, Then the items follow Lifecycle, Workspace, Visibility, Destructive', (_name, session, expected) => {
    expect(shape(session)).toBe(expected)
  })

  it.each([
    project({ status: 'running' }),
    project({ status: 'stopped' }),
    project({ status: 'stopped', archivedAt: 1 }),
    project({ hiddenAt: 1 }),
    personal('Skippy')
  ])('Given any state, Then no separator leads, trails or sits beside another and Delete is the only item after the last one', (session) => {
    const actions = buildSessionRowActions(session, { ...HANDLERS, prewalk: PREWALK })
    expect(actions[0]?.kind).toBe('item')
    expect(actions.at(-1)).toMatchObject({ kind: 'item', key: 'delete' })
    actions.forEach((action, index) => {
      if (action.kind === 'separator') expect(actions[index + 1]?.kind).toBe('item')
    })
    const afterLastSeparator = actions.slice(actions.map((action) => action.kind).lastIndexOf('separator') + 1)
    expect(afterLastSeparator.map((action) => (action.kind === 'item' ? action.key : '|'))).toEqual(['delete'])
  })

  it('Given prewalk armed, Then the Lifecycle group offers "Cancel prewalk (armed)" after Stop and before Archive', () => {
    const actions = buildSessionRowActions(project({}), { ...HANDLERS, prewalk: { state: 'armed', onToggle: NOOP } })
    const firstSeparator = actions.findIndex((action) => action.kind === 'separator')
    const lifecycle = actions.slice(0, firstSeparator).map((action) => (action.kind === 'item' ? action.key : '|'))
    expect(lifecycle).toEqual(['new-conversation', 'pause', 'stop', 'prewalk', 'archive'])
    expect(actions.find((action) => action.kind === 'item' && action.key === 'prewalk')).toMatchObject({ label: 'Cancel prewalk (armed)' })
  })

  it('Given the Personal Agent, Then Archive and Delete stay in their groups, disabled with the protected reason', () => {
    const actions = buildSessionRowActions(personal('Skippy'), { ...HANDLERS, prewalk: PREWALK })
    const reason = "Skippy (your Personal Agent) can't be archived or deleted."
    expect(actions.find((action) => action.kind === 'item' && action.key === 'archive')).toMatchObject({ disabled: true, reason })
    expect(actions.find((action) => action.kind === 'item' && action.key === 'delete')).toMatchObject({ disabled: true, reason })
  })

  it('Given a Session being deleted, Then there are no items', () => {
    expect(buildSessionRowActions(project({}), HANDLERS, true)).toEqual([])
  })
})

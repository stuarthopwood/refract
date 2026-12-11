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
  return { first: actions[0], second: actions[1], actions }
}

describe('buildSessionRowActions New conversation', () => {
  it('Given an idle Session, Then "New conversation" opens the menu, followed by a separator, and runs the handler', () => {
    const onSelect = vi.fn()
    const { first, second } = newConversationItem(personal('Skippy'), null, onSelect)
    expect(first).toMatchObject({ kind: 'item', key: 'new-conversation', icon: PlusIcon, label: 'New conversation' })
    expect(first).not.toHaveProperty('disabled')
    expect(second).toEqual({ kind: 'separator' })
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

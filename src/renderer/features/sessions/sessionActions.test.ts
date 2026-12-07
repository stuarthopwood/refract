import { describe, expect, it, vi } from 'vitest'

// The `@/state` barrel registers dev globals on `window`, which this DOM-free test has none of.
vi.mock('@/state', () => ({}))

import type { SessionSummary } from '../../../shared/ipc'
import { buildSessionRowActions, type SessionRowAction, type SessionRowActionHandlers } from './sessionActions'

const NOOP = () => undefined
const HANDLERS: SessionRowActionHandlers = {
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
    expect(protectedReasons(buildSessionRowActions(personal(name), HANDLERS, null))).toEqual([reason, reason])
  })

  it('Given a rename, Then the refusal follows the new name', () => {
    expect(protectedReasons(buildSessionRowActions(personal('Skippy'), HANDLERS, null))[0]).toContain('Skippy')
    expect(protectedReasons(buildSessionRowActions(personal('Ada'), HANDLERS, null))[0]).toContain('Ada')
  })
})

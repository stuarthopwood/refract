// The list view's imports reach the store barrel, whose dev hook needs `window`.
vi.mock('@/state', () => ({ useSettingsStore: () => undefined }))
import { describe, expect, it, vi } from 'vitest'
import type { ConversationInfo } from '../../../shared/model'
import { capConversations } from './SessionConversationListView'
import {
  conversationsBlockedReason,
  conversationsLabel,
  deleteStartedUnderOpenPopover,
  focusAfterDelete,
  runSwitch,
  shownConversationCount,
  showsConversationsButton,
  sortNewestFirst
} from './sessionConversationsModel'

function conversation(index: number): ConversationInfo {
  return {
    file: `c${index}.jsonl`,
    id: `c${index}`,
    createdAt: `2026-01-0${index + 1}T00:00:00Z`,
    title: `Conversation ${index}`,
    preview: '',
    isCurrent: false,
    sizeBytes: 1
  }
}

describe('conversationsLabel', () => {
  it('names the button plainly until a count is known, then appends it, zero included', () => {
    expect(conversationsLabel(null)).toBe('Conversations')
    expect(conversationsLabel(0)).toBe('Conversations (0)')
    expect(conversationsLabel(1)).toBe('Conversations (1)')
    expect(conversationsLabel(3)).toBe('Conversations (3)')
  })
})

describe('shownConversationCount', () => {
  const base = { open: true, loading: false, error: null, listLength: 4, count: 9 }

  it('follows the loaded list while open', () => {
    expect(shownConversationCount(base)).toBe(4)
  })

  it('keeps the last known count while closed, loading or failed', () => {
    expect(shownConversationCount({ ...base, open: false })).toBe(9)
    expect(shownConversationCount({ ...base, loading: true })).toBe(9)
    expect(shownConversationCount({ ...base, error: 'disk' })).toBe(9)
  })

  it('stays unknown when nothing has been read', () => {
    expect(shownConversationCount({ ...base, loading: true, count: null })).toBeNull()
  })
})

describe('conversationsBlockedReason', () => {
  it('lets an idle, settled Session switch', () => {
    expect(conversationsBlockedReason({ idle: true, opening: false, switching: false })).toBeNull()
  })

  it('puts a working agent ahead of a starting Session ahead of a switch in flight', () => {
    expect(conversationsBlockedReason({ idle: false, opening: true, switching: true })).toBe('The agent is working')
    expect(conversationsBlockedReason({ idle: true, opening: true, switching: true })).toBe('The Session is starting')
    expect(conversationsBlockedReason({ idle: true, opening: false, switching: true })).toBe('Switching conversation…')
  })
})

describe('sortNewestFirst', () => {
  it('orders unsorted input newest first and leaves the input alone', () => {
    const input = [conversation(1), conversation(3), conversation(0), conversation(2)]
    expect(sortNewestFirst(input).map((entry) => entry.id)).toEqual(['c3', 'c2', 'c1', 'c0'])
    expect(input.map((entry) => entry.id)).toEqual(['c1', 'c3', 'c0', 'c2'])
  })
})

describe('runSwitch', () => {
  function hooks() {
    const calls: string[] = []
    return {
      calls,
      setSwitching: vi.fn((value: boolean) => void calls.push(`switching:${value}`)),
      close: vi.fn(() => void calls.push('close')),
      onSelect: vi.fn(() => void calls.push('select'))
    }
  }

  it('closes and selects after a switch that happened, with the flag raised only around it', async () => {
    const h = hooks()
    await runSwitch(() => Promise.resolve(true), h)
    expect(h.calls).toEqual(['switching:true', 'close', 'select', 'switching:false'])
  })

  it('leaves the popover open when the switch was refused', async () => {
    const h = hooks()
    await runSwitch(() => Promise.resolve(false), h)
    expect(h.calls).toEqual(['switching:true', 'switching:false'])
  })

  it('drops the flag and rethrows when the switch rejects', async () => {
    const h = hooks()
    await expect(runSwitch(() => Promise.reject(new Error('ipc')), h)).rejects.toThrow('ipc')
    expect(h.calls).toEqual(['switching:true', 'switching:false'])
  })
})

describe('focusAfterDelete', () => {
  const sorted = Array.from({ length: 7 }, (_, index) => conversation(6 - index))
  const visibleFiles = capConversations(sorted, false).visible.map((entry) => entry.file)

  it('does not steal focus the user already moved elsewhere', () => {
    expect(focusAfterDelete({ visibleFiles, deleted: 'c2.jsonl', focusWasOnRowOrLost: false })).toBeNull()
  })

  it('moves to the row after the deleted one among the VISIBLE rows', () => {
    expect(focusAfterDelete({ visibleFiles, deleted: 'c4.jsonl', focusWasOnRowOrLost: true })).toEqual({ file: 'c3.jsonl' })
  })

  it('moves to the previous visible row when the deleted one was last, not a hidden one', () => {
    expect(visibleFiles).toHaveLength(5)
    expect(focusAfterDelete({ visibleFiles, deleted: visibleFiles[4]!, focusWasOnRowOrLost: true })).toEqual({ file: visibleFiles[3] })
  })

  it('falls back to the History button when no row is left', () => {
    expect(focusAfterDelete({ visibleFiles: ['c0.jsonl'], deleted: 'c0.jsonl', focusWasOnRowOrLost: true })).toEqual({ file: null })
  })
})

describe('showsConversationsButton', () => {
  const project = { kind: 'project', archivedAt: null } as const

  it('shows it on a live Project Session', () => {
    expect(showsConversationsButton(project, false)).toBe(true)
  })

  it('hides it on archived, Personal Agent and deleting rows', () => {
    expect(showsConversationsButton({ ...project, archivedAt: '2026-01-02T00:00:00Z' }, false)).toBe(false)
    expect(showsConversationsButton({ kind: 'personal', archivedAt: null }, false)).toBe(false)
    expect(showsConversationsButton(project, true)).toBe(false)
  })
})

describe('deleteStartedUnderOpenPopover', () => {
  const none = new Set<string>()
  const input = { deleting: new Set(['s1']), prevDeleting: none, sessionId: 's1', open: true }

  it('Given the Session just entered the deleting set with its popover open, Then the focus rescue runs', () => {
    expect(deleteStartedUnderOpenPopover(input)).toBe(true)
  })

  it.each([
    ['the popover is closed', { ...input, open: false }],
    ['another Session is deleting', { ...input, deleting: new Set(['s2']) }],
    ['the Session was already deleting', { ...input, prevDeleting: new Set(['s1']) }]
  ])('Given %s, Then no rescue runs', (_name, state) => {
    expect(deleteStartedUnderOpenPopover(state)).toBe(false)
  })
})

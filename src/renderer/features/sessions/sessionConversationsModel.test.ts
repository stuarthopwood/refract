// The list view's imports reach the store barrel, whose dev hook needs `window`.
vi.mock('@/state', () => ({ useSettingsStore: () => undefined }))
import { describe, expect, it, vi } from 'vitest'
import type { ConversationInfo } from '../../../shared/model'
import { capConversations } from './SessionConversationListView'
import {
  conversationDeleteReports,
  deleteFailureText,
  conversationsBlockedReason,
  conversationsLabel,
  dialogCloseFocus,
  focusAfterDelete,
  focusAfterSwitch,
  failureFocusTarget,
  focusIsOnRowOrLost,
  onPopoverUnmount,
  planFocusAtRemoval,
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

describe('focusIsOnRowOrLost', () => {
  const away = { rowPresent: true, activeInRow: false, activeIsBody: false, activeInDeleteDialog: false, activeIsPanel: false }

  it('Given focus still inside the delete dialog (its exit animation), Then the delete still moves focus on', () => {
    expect(focusIsOnRowOrLost({ ...away, activeInDeleteDialog: true })).toBe(true)
  })

  it('counts focus on the row or lost to the body, and not focus the user moved elsewhere', () => {
    expect(focusIsOnRowOrLost({ ...away, activeInRow: true })).toBe(true)
    expect(focusIsOnRowOrLost({ ...away, activeIsBody: true })).toBe(true)
    expect(focusIsOnRowOrLost(away)).toBe(false)
  })

  it('never moves focus for a row that is already gone', () => {
    expect(focusIsOnRowOrLost({ ...away, rowPresent: false, activeIsBody: true })).toBe(false)
  })

  it('Given the confirmed delete parked focus on the panel, When the delete lands, Then focus counts as lost and moves to the neighbour row', () => {
    const lost = focusIsOnRowOrLost({ ...away, activeIsPanel: true })
    const list = [conversation(2), conversation(1), conversation(0)]
    expect(lost).toBe(true)
    expect(planFocusAtRemoval({ conversations: list, showAll: false }, 'c1.jsonl', lost)).toEqual({ file: 'c0.jsonl' })
  })

  it('Given focus was parked on the panel and the last row goes, Then the plan returns focus to the History button', () => {
    const lost = focusIsOnRowOrLost({ ...away, activeIsPanel: true })
    expect(planFocusAtRemoval({ conversations: [conversation(0)], showAll: false }, 'c0.jsonl', lost)).toEqual({ file: null })
  })
})

describe('failureFocusTarget', () => {
  const failedA = {
    failedFile: 'a.jsonl',
    rowPresent: true,
    activeRowFile: null,
    activeIsBody: false,
    activeInDeleteDialog: false,
    activeIsPanel: false
  }

  it('Given A failed and focus is on B row, When the failure lands, Then focus is not moved', () => {
    expect(failureFocusTarget({ ...failedA, activeRowFile: 'b.jsonl' })).toBeNull()
  })

  it('Given A failed and focus is on A row or lost to the body, When the failure lands, Then focus goes to A', () => {
    expect(failureFocusTarget({ ...failedA, activeRowFile: 'a.jsonl' })).toBe('a.jsonl')
    expect(failureFocusTarget({ ...failedA, activeIsBody: true })).toBe('a.jsonl')
  })

  it('Given A failed and focus is parked on the panel, When the failure lands, Then focus goes to A', () => {
    expect(failureFocusTarget({ ...failedA, activeIsPanel: true })).toBe('a.jsonl')
  })

  it('Given A failed and its row is gone, When the failure lands, Then focus is not moved', () => {
    expect(failureFocusTarget({ ...failedA, rowPresent: false, activeIsBody: true })).toBeNull()
  })

  // The gate only sees "some delete dialog has focus", not which file it asks about, so a dialog asking about B still
  // counts as A's closing dialog. This pins that limit; scoping it would need the dialog's target passed in.
  it('Given A failed and focus is in a delete dialog, When the failure lands, Then focus goes to A whichever file the dialog asks about', () => {
    expect(failureFocusTarget({ ...failedA, activeInDeleteDialog: true })).toBe('a.jsonl')
  })
})

describe('planFocusAtRemoval', () => {
  it('Given B is deleted after A, its next row, already left the live list, Then the neighbour is not the removed A', () => {
    const all = [conversation(3), conversation(2), conversation(1), conversation(0)]
    const afterA = all.filter((entry) => entry.file !== 'c1.jsonl')
    expect(planFocusAtRemoval({ conversations: all, showAll: false }, 'c2.jsonl', true)).toEqual({ file: 'c1.jsonl' })
    expect(planFocusAtRemoval({ conversations: afterA, showAll: false }, 'c2.jsonl', true)).toEqual({ file: 'c0.jsonl' })
  })

  it('closes (History button) only when no row is left, and leaves focus alone when it was elsewhere', () => {
    expect(planFocusAtRemoval({ conversations: [conversation(0)], showAll: false }, 'c0.jsonl', true)).toEqual({ file: null })
    expect(planFocusAtRemoval({ conversations: [conversation(0), conversation(1)], showAll: false }, 'c0.jsonl', false)).toBeNull()
  })
})

describe('dialogCloseFocus', () => {
  const base = { askedButtonUsable: false, deleteInFlight: false, focusInPanel: false }

  it('Given a cancel or refusal, Then focus returns to the asked row delete button', () => {
    expect(dialogCloseFocus({ ...base, askedButtonUsable: true })).toBe('asked-delete-button')
  })

  it('Given a confirm whose delete is still running and the dialog dropped focus, Then the panel takes it so Escape and Tab never start from <body>', () => {
    expect(dialogCloseFocus({ ...base, deleteInFlight: true })).toBe('panel')
  })

  it('Given a confirm whose delete is still running and focus is already inside the panel, Then it stays there', () => {
    expect(dialogCloseFocus({ ...base, deleteInFlight: true, focusInPanel: true })).toBe('keep')
  })

  it('Given the row is gone, Then focus inside the panel stays and focus outside it is rescued', () => {
    expect(dialogCloseFocus({ ...base, focusInPanel: true })).toBe('keep')
    expect(dialogCloseFocus(base)).toBe('rescue')
  })
})

describe('focusAfterSwitch', () => {
  it('moves focus into the chat after a switch when its pane is there, else leaves it to the History button', () => {
    expect(focusAfterSwitch({ switched: true, chatFocusable: true })).toBe('chat')
    expect(focusAfterSwitch({ switched: true, chatFocusable: false })).toBe('history-button')
    expect(focusAfterSwitch({ switched: false, chatFocusable: true })).toBe('history-button')
  })
})

describe('conversationDeleteReports', () => {
  function setup(panelMounted: boolean) {
    const calls: string[] = []
    const reports = conversationDeleteReports({
      notifyError: (message) => calls.push(`error:${message}`),
      notifyFreed: (message) => calls.push(`freed:${message}`),
      restoreFocus: (file) => calls.push(`focus:${file}`),
      panelMounted: () => panelMounted,
      titleOf: (file) => (file === 'a.jsonl' ? 'Plan' : null)
    })
    return { calls, reports }
  }

  it('Given a failed delete with the popover closed, Then the persistent error names the Conversation and focus is restored for that file', () => {
    const { calls, reports } = setup(false)
    reports.onFailure('disk is read-only', 'a.jsonl')
    expect(calls).toEqual(['error:Could not delete “Plan”: disk is read-only', 'focus:a.jsonl'])
  })

  it('Given a failed delete while the panel is mounted, Then its own alert announces it and no toast repeats it', () => {
    const { calls, reports } = setup(true)
    reports.onFailure('disk is read-only', 'a.jsonl')
    expect(calls).toEqual(['focus:a.jsonl'])
  })

  it('Given a Conversation whose title is unknown, Then the failure text is the bare message', () => {
    expect(deleteFailureText(null, 'no space')).toBe('no space')
    expect(deleteFailureText('Plan', 'no space')).toBe('Could not delete “Plan”: no space')
  })

  it('Given a delete that freed space, Then the success is announced through the global announcer', () => {
    const { calls, reports } = setup(true)
    reports.onFreed('Deleted “x”, freed 1 KB')
    expect(calls).toEqual(['freed:Deleted “x”, freed 1 KB'])
  })
})

describe('onPopoverUnmount', () => {
  it('hands focus on only when the popover was open', () => {
    const handed: string[] = []
    onPopoverUnmount(true, 's1', (id) => handed.push(id))
    onPopoverUnmount(false, 's2', (id) => handed.push(id))
    expect(handed).toEqual(['s1'])
  })
})

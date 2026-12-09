// The repo has no jsdom, so the history list is checked as the markup its rows render and through the pure
// helpers the switcher and its delete flow share (sizes, total, refusals, freed-space message).
import { createElement } from 'react'
import { formatFullDateTime } from '@/components/relative-time'
import { TooltipProvider } from '@/components/ui/tooltip'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ConversationInfo } from '../../../shared/model'
import { CompactConversationRow, ConversationRow } from './ConversationRow'
import { deleteDescription } from './ConversationDeleteDialog'
import { ConversationSwitcher } from './ConversationSwitcher'

const session = vi.hoisted(() => ({ status: 'idle', idleSeen: [] as boolean[] }))

vi.mock('@/state', () => ({
  notify: vi.fn(),
  isOpening: () => false,
  useSessionsStore: (select: (state: { sessions: { id: string; status: string }[] }) => unknown) => select({ sessions: [{ id: 's1', status: session.status }] })
}))
vi.mock('./conversationActions', () => ({ startNewConversation: vi.fn(), switchToConversation: vi.fn() }))
vi.mock('./useConversationActions', () => ({
  useConversationActions: () => ({ busy: false, working: null, reason: null, rewindEntry: null, summarize: false, actionError: null, notice: null, setActionError: vi.fn(), setNotice: vi.fn(), setSummarize: vi.fn(), cancelRewind: vi.fn(), confirmRewind: vi.fn(), focusComposerAfterClose: vi.fn() })
}))
vi.mock('./useConversationDelete', () => ({
  useConversationDelete: (_sessionId: string, idle: boolean) => {
    session.idleSeen.push(idle)
    return { target: null, deleting: new Set<string>(), status: '', failure: '', refusal: null, ask: vi.fn(), cancel: vi.fn(), clearNotice: vi.fn(), confirm: vi.fn() }
  }
}))
vi.mock('./useSelectedConversationTree', () => ({
  useSelectedConversationTree: () => ({ tree: null, loading: false, error: null, setTree: vi.fn() })
}))

import {
  CURRENT_CONVERSATION_REFUSAL,
  NOT_IDLE_REFUSAL,
  deleteRefusal,
  freedMessage,
  historySummary,
  totalSizeBytes
} from './conversationDelete'

function conversation(over: Partial<ConversationInfo> = {}): ConversationInfo {
  return { file: 'a.jsonl', id: 'a', createdAt: '2026-11-01T10:00:00Z', title: 'Fix the build', preview: '', isCurrent: false, sizeBytes: 2048, ...over }
}

function row(info: ConversationInfo, over: { deleting?: boolean; openDisabled?: boolean; selected?: boolean } = {}): string {
  const props = { conversation: info, openDisabled: false, deleting: false, selected: false, onOpen: () => undefined, onSelect: () => undefined, onStep: () => undefined, onDelete: () => undefined, ...over }
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ConversationRow, props)))
}

describe('Conversation size and total (SC-032)', () => {
  it('Given three Conversations, When the history is summarised, Then the total equals the sum of the rows', () => {
    const list = [conversation({ sizeBytes: 1024 }), conversation({ file: 'b.jsonl', sizeBytes: 1024 * 1024 }), conversation({ file: 'c.jsonl', sizeBytes: 0 })]
    expect(totalSizeBytes(list)).toBe(1024 + 1024 * 1024)
    expect(historySummary(list)).toBe('3 Conversations · 1.0 MB total')
  })

  it('Given one Conversation, When summarised, Then the noun is singular', () => {
    expect(historySummary([conversation({ sizeBytes: 512 })])).toBe('1 Conversation · 512 B total')
  })

  it('Given a Conversation, When its row renders, Then the size shows and a delete button is named for it', () => {
    const html = row(conversation())
    expect(html).toContain('2.0 KB')
    expect(html).toContain(`aria-label="Delete Fix the build, ${formatFullDateTime('2026-11-01T10:00:00Z')}"`)
  })

  it('Given a Conversation with no title, When its row renders, Then the fallback title is used', () => {
    expect(row(conversation({ title: '' }))).toContain('Delete Untitled conversation')
  })

  it('Given a delete in flight, When the row renders, Then it reads Deleting and the delete button is inert', () => {
    const html = row(conversation(), { deleting: true })
    expect(html).toContain('Deleting…')
    expect(html).toContain('aria-disabled="true"')
  })
})

describe('Compact Conversation row', () => {
  function compact(info: ConversationInfo, over: { deleting?: boolean } = {}): string {
    const props = { conversation: info, title: 'Fix the build', size: '2.0 KB', openDisabled: false, deleting: false, onOpen: () => undefined, onDelete: () => undefined, ...over }
    return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(CompactConversationRow, props)))
  }

  const DELETE_NAME = `Delete Fix the build, ${formatFullDateTime('2026-11-01T10:00:00Z')}`

  function deleteButtonTag(html: string): string {
    const tag = html.match(new RegExp(`<button[^>]*aria-label="${DELETE_NAME}"[^>]*>`))
    if (!tag) throw new Error('no delete button')
    return tag[0]
  }

  it('Given the current Conversation, When the compact row renders, Then it shows the title, marker, size and short age in fixed right-aligned tracks', () => {
    const html = compact(conversation({ isCurrent: true }))
    expect(html).toContain('Fix the build')
    expect(html).toContain('Current')
    const size = html.match(/<span class="([^"]*)">2\.0 KB<\/span>/)?.[1] ?? ''
    expect(size).toContain('shrink-0')
    expect(size).toContain('min-w-14')
    expect(size).toContain('text-right')
    expect(size).toContain('tabular-nums')
    expect(html.indexOf('2.0 KB')).toBeLessThan(html.indexOf('<time'))
    expect(html).toContain(`aria-label="${DELETE_NAME}"`)
    const time = html.match(/<time[^>]*>[^<]*<\/time>/)?.[0] ?? ''
    expect(time).toContain('min-w-14')
    expect(time).toContain('text-right')
    expect(time).toContain('tabular-nums')
    expect(time).not.toMatch(/ title=/)
    expect(time).not.toMatch(/ago/)
  })

  it('Given a compact row, When it renders, Then its open button uses the shared row geometry and menu-hover wash', () => {
    const tag = compact(conversation()).match(/<button[^>]*data-choice-item[^>]*>/)?.[0] ?? ''
    expect(tag).toContain('data-size="row"')
    expect(tag).toContain('data-variant="ghost-menu"')
  })

  it('Given two Conversations with one title, When each delete confirmation is described, Then the created dates tell them apart', () => {
    const first = deleteDescription({ createdAt: '2026-11-01T10:00:00Z', sizeBytes: 2048 })
    const second = deleteDescription({ createdAt: '2026-11-02T10:00:00Z', sizeBytes: 2048 })
    expect(first).toContain(formatFullDateTime('2026-11-01T10:00:00Z'))
    expect(first).not.toBe(second)
    expect(first).toContain('2.0 KB')
  })

  it('Given a compact row, When it renders, Then the delete icon is the muted-until-hover destructive variant (FR-915)', () => {
    expect(deleteButtonTag(compact(conversation()))).toContain('data-variant="ghost-destructive-muted"')
  })

  it('Given a delete in flight, When the compact row renders, Then the delete icon keeps its name and is aria-disabled', () => {
    expect(deleteButtonTag(compact(conversation(), { deleting: true }))).toContain('aria-disabled="true"')
  })

  it('Given the dialog row, When it renders, Then its delete icon stays the destructive variant (FR-918)', () => {
    expect(row(conversation())).toContain('data-variant="ghost-destructive"')
  })

  it('Given a delete in flight, When the compact row renders, Then it reads Deleting', () => {
    expect(compact(conversation(), { deleting: true })).toContain('Deleting…')
  })
})

describe('Delete refusals (SC-031, FR-187)', () => {
  it('Given the current Conversation, When asked to delete, Then it is refused whatever the Session is doing', () => {
    expect(deleteRefusal(conversation({ isCurrent: true }), true)).toBe(CURRENT_CONVERSATION_REFUSAL)
    expect(deleteRefusal(conversation({ isCurrent: true }), false)).toBe(CURRENT_CONVERSATION_REFUSAL)
  })

  it('Given a working Session, When asked to delete a non-current Conversation, Then it is refused with the reason', () => {
    expect(deleteRefusal(conversation(), false)).toBe(NOT_IDLE_REFUSAL)
  })

  it('Given an idle Session, When asked to delete a non-current Conversation, Then nothing refuses it', () => {
    expect(deleteRefusal(conversation(), true)).toBeNull()
  })
})

describe('Freed space report (FR-186)', () => {
  it('Given a deleted Conversation, When reported, Then the title and bytes freed are named', () => {
    expect(freedMessage('Fix the build', 3 * 1024 * 1024)).toBe('Deleted “Fix the build”. Freed 3.0 MB.')
  })
})

describe('Conversation switcher header (FR-880, FR-885, SC-232)', () => {
  function header(status: string): string {
    session.status = status
    return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ConversationSwitcher, { sessionId: 's1' })))
  }

  it('Given the header, When it renders, Then there is a New conversation button and one Conversation history button, and no Conversation tree control', () => {
    const html = header('idle')
    expect(html).toContain('aria-label="New conversation"')
    expect(html.match(/aria-label="Conversation history"/g)).toHaveLength(1)
    expect(html).not.toContain('Conversation tree')
  })

  it.each([
    ['idle', true],
    ['stopped', true],
    ['working', false]
  ] as const)('Given a %s Session, When the header renders, Then the history dialog is told idle is %s and New conversation is usable only then', (status, usable) => {
    const html = header(status)
    expect(session.idleSeen.at(-1)).toBe(usable)
    expect(html.includes('aria-disabled="true"')).toBe(!usable)
  })
})

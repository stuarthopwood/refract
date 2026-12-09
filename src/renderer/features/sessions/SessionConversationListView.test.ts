// The repo has no DOM, so the History popover's list is checked as the markup it renders and through its pure focus helpers.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

// The row's relative time imports sessionDisplay, whose store barrel needs `window`.
vi.mock('@/state', () => ({ useSettingsStore: () => undefined }))
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ConversationInfo } from '../../../shared/model'
import { markupText } from '../settings/markupText'
import {
  SessionConversationListView,
  capConversations,
  fileAfterDelete,
  firstRevealedFile,
  openButtonIndex,
  rowStepTarget,
  type SessionConversationListViewProps
} from './SessionConversationListView'

function conversation(index: number, over: Partial<ConversationInfo> = {}): ConversationInfo {
  return {
    file: `c${index}.jsonl`,
    id: `c${index}`,
    createdAt: `2026-01-0${index + 1}T00:00:00Z`,
    title: `Conversation ${index}`,
    preview: '',
    isCurrent: false,
    sizeBytes: 2048,
    ...over
  }
}
const history = (count: number, over: Partial<ConversationInfo> | ((index: number) => Partial<ConversationInfo>) = {}) =>
  Array.from({ length: count }, (_, index) => conversation(index, typeof over === 'function' ? over(index) : over))

function view(over: Partial<SessionConversationListViewProps> = {}): string {
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(SessionConversationListView, {
        sessionName: 'Session s1',
        loading: false,
        error: null,
        conversations: [],
        showAll: false,
        blockedReason: null,
        deleting: new Set<string>(),
        deleteFailure: '',
        onReload: () => undefined,
        onShowAll: () => undefined,
        onNew: () => undefined,
        onOpen: () => undefined,
        onDelete: () => undefined,
        ...over
      })
    )
  )
}

const rowCount = (html: string) => html.match(/data-conversation-file=/g)?.length ?? 0
const listMarkup = (html: string) => html.match(/<ul[\s\S]*<\/ul>/)?.[0] ?? ''

/** The full `<div role="status">…</div>` markup, balancing nested divs so a nested alert cannot hide past the first closing tag. */
function statusRegion(html: string): string {
  const start = html.indexOf('<div role="status"')
  if (start < 0) return ''
  let depth = 0
  for (const tag of html.slice(start).matchAll(/<(\/?)div\b[^>]*>/g)) {
    depth += tag[1] ? -1 : 1
    if (depth === 0) return html.slice(start, start + tag.index + tag[0].length)
  }
  return ''
}

describe('the History popover Conversation list', () => {
  it('Given no Conversations, When the list renders, Then only New conversation is offered and there is no list', () => {
    const html = view()
    expect(html).toContain('New conversation')
    expect(html).not.toContain('<ul')
    expect(rowCount(html)).toBe(0)
  })

  it('Given two Conversations, When the list renders, Then the current one is marked and New conversation comes first', () => {
    const html = view({ conversations: [conversation(1, { isCurrent: true }), conversation(0)] })
    expect(html).toContain('aria-current="true"')
    expect(html.indexOf('New conversation')).toBeLessThan(html.indexOf('data-conversation-file='))
    expect(rowCount(html)).toBe(2)
  })

  it('Given a list, When it renders, Then the list holds only Conversations and carries no second name for the dialog to repeat', () => {
    const html = view({ conversations: history(7), error: 'disk' })
    const list = listMarkup(html)
    expect(list).not.toContain('New conversation')
    expect(list).not.toContain('Show all')
    expect(list).not.toContain('Retry')
    expect(list).not.toContain('Loading')
    expect(html).not.toContain('<ul aria-label')
    expect(html).not.toMatch(/<ul[^>]*aria-label/)
  })

  describe('the cap', () => {
    it.each([
      [5, 0],
      [6, 1],
      [7, 2]
    ])('Given %i Conversations, When capped, Then %i are held back', (total, hidden) => {
      const result = capConversations(history(total), false)
      expect(result.hidden).toBe(hidden)
      expect(result.visible).toHaveLength(Math.min(total, 5))
    })

    it('Given exactly 5 Conversations, When the list renders, Then there is no Show all', () => {
      expect(view({ conversations: history(5) })).not.toContain('Show all')
    })

    it('Given 6 Conversations, When the list renders, Then 5 rows show with Show all (6)', () => {
      const html = view({ conversations: history(6) })
      expect(rowCount(html)).toBe(5)
      expect(html).toContain('Show all (6)')
    })

    it('Given the current Conversation is 7th of 7, When capped, Then it replaces the 5th and the order is kept', () => {
      const all = history(7, (index) => ({ isCurrent: index === 6 }))
      const { visible, hidden } = capConversations(all, false)
      expect(visible.map((entry) => entry.file)).toEqual(['c0.jsonl', 'c1.jsonl', 'c2.jsonl', 'c3.jsonl', 'c6.jsonl'])
      expect(hidden).toBe(2)
      const html = view({ conversations: all })
      expect(html).toContain('data-conversation-file="c6.jsonl"')
      expect(html).not.toContain('data-conversation-file="c4.jsonl"')
    })

    it('Given the current Conversation is already within the first 5, When capped, Then the newest 5 show unchanged', () => {
      const all = history(7, (index) => ({ isCurrent: index === 2 }))
      expect(capConversations(all, false).visible.map((entry) => entry.file)).toEqual(all.slice(0, 5).map((entry) => entry.file))
    })

    it('Given Show all was chosen, When capped, Then every Conversation shows and Show all is gone', () => {
      expect(capConversations(history(7), true)).toMatchObject({ hidden: 0 })
      const html = view({ conversations: history(7), showAll: true })
      expect(rowCount(html)).toBe(7)
      expect(html).not.toContain('Show all')
    })
  })

  describe('the status slot', () => {
    it('Given a working Session, When the list renders, Then the reason sits under New conversation and describes it and the other rows', () => {
      const html = view({ conversations: [conversation(1, { isCurrent: true }), conversation(0)], blockedReason: 'The agent is working' })
      const id = html.match(/id="([^"]+)"[^>]*>The agent is working</)?.[1]
      expect(id).toBeTruthy()
      const newTag = html.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*New conversation/)?.[0] ?? ''
      expect(newTag).toContain('aria-disabled="true"')
      expect(newTag).toContain(`aria-describedby="${id}"`)
      expect(html.indexOf('New conversation')).toBeLessThan(html.indexOf('The agent is working'))
      expect(html.indexOf('The agent is working')).toBeLessThan(html.indexOf('<ul'))
      const [currentTag, otherTag] = [/<button[^>]*aria-current="true"[^>]*>/, /<button[^>]*aria-current="false"[^>]*>/].map((pattern) => html.match(pattern)?.[0] ?? '')
      expect(currentTag).not.toContain('aria-describedby')
      expect(otherTag).toContain(`aria-describedby="${id}"`)
    })

    it('Given nothing blocks opening, When the list renders, Then no element refers to a reason', () => {
      expect(view({ conversations: [conversation(1, { isCurrent: true }), conversation(0)] })).not.toContain('aria-describedby')
    })

    it('Given a load in flight with no rows yet, When the list renders, Then Loading shows above where the rows go inside the status region', () => {
      const html = view({ loading: true })
      expect(markupText(html)).toContain('Loading conversations…')
      expect(html).toMatch(/<div role="status"[^>]*><p[^>]*>Loading conversations/)
    })

    it('Given a reload while rows are present, When the list renders, Then no Loading line pushes them down', () => {
      const html = view({ loading: true, conversations: [conversation(0)] })
      expect(markupText(html)).not.toContain('Loading conversations')
      expect(rowCount(html)).toBe(1)
    })

    it('Given the status region, When it renders, Then it is one live region whose children carry no role of their own', () => {
      const html = view({ blockedReason: 'The agent is working' })
      const region = html.match(/<div role="status"[\s\S]*?<\/div>(?=<\/div>)/)?.[0] ?? ''
      expect(region).toContain('The agent is working')
      expect(region.match(/role="status"/g)).toHaveLength(1)
      expect(region).not.toMatch(/<p[^>]*role="status"/)
    })

    it.each([
      ['idle with rows', {}, false],
      ['idle with none', { conversations: [] }, false],
      ['loaded and failed', { error: 'disk' }, false],
      ['working', { blockedReason: 'The agent is working' }, true],
      ['loading with no rows', { loading: true, conversations: [] }, true],
      ['reloading with rows', { loading: true, conversations: [conversation(0)] }, false],
      ['a delete that failed', { deleteFailure: 'Disk is read-only' }, false]
    ] as const)('Given %s, When the list renders, Then the status slot reserves a line only when one can show', (_name, over, reserved) => {
      const region = view({ conversations: [conversation(0)], ...over }).match(/<div role="status"[^>]*>/)?.[0] ?? ''
      expect(region.includes('min-h-6')).toBe(reserved)
    })

    const failureBand = (html: string) => html.match(/(<div[^>]*>)<p[^>]*line-clamp-3/)?.[1] ?? ''

    it.each([
      ['nothing happening', {}, false],
      ['a delete in flight', { deleting: new Set(['c0.jsonl']) }, true],
      ['a delete that failed', { deleteFailure: 'Disk is read-only' }, true]
    ] as const)('Given %s, When the list renders, Then the failure band holds a line only when a delete is running or failed', (_name, over, reserved) => {
      expect(failureBand(view({ conversations: [conversation(0)], ...over })).includes('min-h-6')).toBe(reserved)
    })

    it('Given a failed load, When the list renders, Then the error wraps and Retry sits at the end of the same line outside the list', () => {
      const html = view({ error: 'disk', conversations: [conversation(0)] })
      const alert = html.match(/<p[^>]*role="alert"[^>]*>[\s\S]*?<\/p>/)?.[0] ?? ''
      expect(markupText(alert)).toContain('Could not load conversations: disk.')
      expect(alert).not.toContain('truncate')
      expect(html).toMatch(/<button[^>]*>Retry<\/button>/)
      expect(html).toMatch(/class="[^"]*\bflex\b[^"]*"><div class="min-w-0 flex-1"><p[^>]*role="alert"[\s\S]*?<\/p><\/div><button[^>]*>Retry<\/button>/)
      expect(html.indexOf('Retry')).toBeLessThan(html.indexOf('<ul'))
      expect(html.match(/<button[^>]*>Retry<\/button>/)?.[0]).not.toContain(' aria-disabled=')
    })

    it('Given no error, When the list renders, Then the alert region is still mounted but holds nothing, so a later error is announced', () => {
      const html = view()
      expect(html).toMatch(/<p[^>]*role="alert"[^>]*class="[^"]*sr-only/)
      expect(html).not.toContain('Retry')
    })

    it('Given a failed load that is being retried, When the list renders, Then Retry is aria-disabled and dimmed', () => {
      const retry = view({ error: 'disk', loading: true }).match(/<button[^>]*>Retry<\/button>/)?.[0] ?? ''
      expect(retry).toContain('aria-disabled="true"')
      expect(retry).toContain('aria-disabled:opacity-50')
    })

    it('Given a delete that failed, When the list renders, Then the alert is a sibling of the status region, bounded, titled in full, under New conversation and above the rows', () => {
      const message = 'Could not delete "Plan": Disk is read-only'
      const html = view({ conversations: [conversation(0)], deleteFailure: message })
      const status = statusRegion(html)
      expect(status).toMatch(/^<div role="status"[^>]*>[\s\S]*<\/div>$/)
      expect(status).not.toContain('role="alert"')
      const alert = html.match(/<p[^>]*role="alert"[^>]*title="[^"]*"[^>]*>/)?.[0] ?? ''
      expect(alert).toContain('title="Could not delete &quot;Plan&quot;: Disk is read-only"')
      expect(alert).toContain('text-xs')
      expect(alert).toContain('line-clamp-3')
      expect(alert).toContain('break-words')
      expect(alert).not.toContain('sr-only')
      expect(html.indexOf('New conversation')).toBeLessThan(html.indexOf('Disk is read-only'))
      expect(html.indexOf('Disk is read-only')).toBeLessThan(html.indexOf('<ul'))
      expect(markupText(html)).toContain('Could not delete &quot;Plan&quot;: Disk is read-only')
    })

    it('Given a delete failure and a load error together, When the list renders, Then both are announced and neither hides the other', () => {
      const text = markupText(view({ conversations: [conversation(0)], error: 'disk', deleteFailure: 'Disk is read-only' }))
      expect(text).toContain('Could not load conversations: disk.')
      expect(text).toContain('Disk is read-only')
    })

    it('Given the failure was cleared, When the list renders, Then its alert stays mounted but empty so the next failure is announced', () => {
      const html = view({ conversations: [conversation(0)], deleteFailure: '' })
      expect(markupText(html)).not.toContain('Disk is read-only')
      expect(html.match(/<p[^>]*role="alert"/g)).toHaveLength(2)
    })
  })

  describe('focus helpers', () => {
    it('Given a deleted row, When picking where focus goes, Then the next row takes it, else the previous, else none', () => {
      expect(fileAfterDelete(['a', 'b', 'c'], 'b')).toBe('c')
      expect(fileAfterDelete(['a', 'b', 'c'], 'c')).toBe('b')
      expect(fileAfterDelete(['a'], 'a')).toBeNull()
    })

    it('Given Show all revealed rows, When picking the focus target, Then it is the first row that was not shown before', () => {
      expect(firstRevealedFile(['a', 'b'], ['a', 'b', 'c', 'd'])).toBe('c')
      // The current row pinned past the cap was already shown, so the first gap is the revealed row.
      expect(firstRevealedFile(['a', 'b', 'g'], ['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe('c')
      expect(firstRevealedFile(['a'], ['a'])).toBeNull()
    })

    it.each([
      [1, 'ArrowDown', 4, 2],
      [1, 'ArrowUp', 4, 0],
      [0, 'ArrowUp', 4, 0],
      [3, 'ArrowDown', 4, 3],
      [2, 'Home', 4, 0],
      [1, 'End', 4, 3]
    ])('Given focus on open button %i of %i, When %s is pressed, Then focus goes to %i', (current, key, count, expected) => {
      expect(rowStepTarget(current, key, count)).toBe(expected)
    })

    it.each([
      ['Tab', 1],
      ['Enter', 1],
      ['ArrowLeft', 1],
      ['ArrowDown', -1]
    ])('Given %s with focus index %i, When roving, Then the key keeps its browser meaning', (key, current) => {
      expect(rowStepTarget(current, key, 4)).toBeNull()
    })

    it('Given a key pressed on a row\'s delete icon, When picking the open button, Then it is the one in the same row', () => {
      const rows = [{}, {}, {}]
      const fake = (row: object | null) => ({ closest: () => row })
      const buttons = rows.map(fake)
      expect(openButtonIndex(buttons, fake(rows[1]!))).toBe(1)
      expect(openButtonIndex(buttons, fake(null))).toBe(-1)
    })
  })
})

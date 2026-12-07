// The repo has no jsdom: a collapsed tool row is rendered to a string, its markup is walked with the same `countsAsText`
// rule Find's DOM walk uses, and the searchable words are compared with what the index lists for the same item.
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Repository, TranscriptItem } from '../../../shared/model'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository

vi.mock('@/state', () => ({
  useStageToggleStore: (select: (state: object) => unknown) => select({ bySession: {}, setManualOpen: () => {} }),
  usePinnedPanelsStore: { getState: () => ({}) },
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: { transcriptDisplay: { toolTargets: 'show' } } }),
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [{ id: 's1', repositoryId: 'repo-1' }] }),
  useRepositoriesStore: (select: (state: object) => unknown) => select({ repositories: [REPOSITORY] })
}))
vi.mock('./ToolRowMenu', () => ({
  ToolRowMenu: ({ children }: { children: ReactNode }) => children,
  ToolRowKebab: () => null
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { countsAsText, type TextAncestor } from '../chat-nav/search/findDom'
import { findSpans } from '../chat-nav/search/findMatcher'
import { itemSearchText } from '../chat-nav/search/sourceText'
import { LinkContext } from './Markdown'
import { ToolGroupRow } from './ToolRow'

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>

const call = (over: Partial<ToolItem>): ToolItem => ({ kind: 'tool', id: 't1', toolCallId: 'c1', tool: 'read', target: 'src/main.ts', status: 'done', args: {}, ...over })

const render = (item: ToolItem) =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(LinkContext.Provider, { value: 's1' }, createElement(ToolGroupRow, { group: { kind: 'tool-group', id: 'g1', tool: item.tool, items: [item] } }))
    )
  )

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" }
const VOID: Record<string, true> = { img: true, br: true, hr: true, input: true, path: true, circle: true, line: true, rect: true }

function attributes(source: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const [, name, value] of source.matchAll(/([a-zA-Z_:][-\w:.]*)(?:="([^"]*)")?/g)) found.set(name!, value ?? '')
  return found
}

/** The words Find's DOM walk would read from this markup, in order. */
function searchableText(html: string): string {
  const stack: TextAncestor[] = []
  let text = ''
  for (const [, closing, tag, rawAttributes, selfClosing, data] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g)) {
    if (data !== undefined) {
      if (countsAsText(stack.toReversed())) text += data.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity] ?? entity)
    } else if (closing) {
      stack.pop()
    } else if (!selfClosing && !VOID[tag!]) {
      const attrs = attributes(rawAttributes ?? '')
      stack.push({ tag: tag!, attr: (name) => attrs.get(name) ?? null })
    }
  }
  return text
}

const occurrences = (text: string, query: string) => findSpans(text, query, false).length

describe('tool row Find text', () => {
  it('should_search_the_same_label_and_target_text_in_the_row_as_the_index_lists', () => {
    const item = call({ tool: 'grep', target: 'needle', args: { pattern: 'needle' } })
    const dom = searchableText(render(item))
    const indexed = itemSearchText(item, { showThinking: false })?.text ?? ''

    expect(dom.replace(/\s+/g, '')).toBe(indexed.replace(/\s+/g, ''))
    expect(occurrences(dom, 'needle')).toBeGreaterThan(0)
    expect(occurrences(dom, 'needle')).toBe(occurrences(indexed, 'needle'))
  })

  it('should_count_a_match_in_the_full_intent_once_in_both_the_row_and_the_index', () => {
    const intent = 'Checking the zebra handler against the zebra spec'
    const item = call({ intent })
    const dom = searchableText(render(item))
    const indexed = itemSearchText(item, { showThinking: false })?.text ?? ''

    expect(occurrences(indexed, 'zebra')).toBe(2)
    expect(occurrences(dom, 'zebra')).toBe(2)
  })

  it('should_skip_a_trigger_button_text_that_is_not_marked_for_find', () => {
    expect(countsAsText([{ tag: 'span', attr: () => null }, { tag: 'button', attr: () => null }])).toBe(false)
    expect(countsAsText([{ tag: 'span', attr: (name) => (name === 'data-find-text' ? '' : null) }, { tag: 'button', attr: () => null }])).toBe(true)
    expect(countsAsText([{ tag: 'span', attr: (name) => (name === 'data-search-skip' ? '' : null) }, { tag: 'div', attr: () => null }])).toBe(false)
  })
})

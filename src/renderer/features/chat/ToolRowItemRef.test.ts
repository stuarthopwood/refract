// #1864 (FR-253, FR-256, FR-258): a `#12` in a tool call's intent is a link nested in the row's own button; in the call's
// target (a command, path or pattern) it stays plain text. The repo has no jsdom, so the row is rendered to a string.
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

const NESTED_REF = /<span class="text-accent-text underline[^"]*"[^>]*>.*<span class="sr-only">#<\/span>12<\/span>/
const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0

describe('tool row item references', () => {
  it('should link a reference in the intent as a nested span with no second button', () => {
    const linked = render(call({ intent: 'Fixing #12: to see why it fails' }))
    const unlinked = render(call({ intent: 'Fixing 12: to see why it fails' }))

    expect(linked).toMatch(NESTED_REF)
    expect(count(linked, /<button/g)).toBe(count(unlinked, /<button/g))
    expect(count(linked, /tabindex/gi)).toBe(count(unlinked, /tabindex/gi))
  })

  it('should keep a reference in a command target as plain text', () => {
    const html = render(call({ tool: 'bash', target: 'gh issue view #12', args: { command: 'gh issue view #12' } }))

    expect(html).toContain('gh issue view #12')
    expect(html).not.toMatch(NESTED_REF)
    expect(html).not.toContain('text-accent-text')
  })
})

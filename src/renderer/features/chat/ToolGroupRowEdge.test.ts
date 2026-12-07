// A group's member list sits outside the header's px-2, so it insets 8px to end where the header content ends. The row is
// closed in a static render, so CollapsedLine is stubbed to mount its body.
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { TranscriptItem } from '../../../shared/model'

vi.mock('@/state', () => ({
  useStageToggleStore: (select: (state: object) => unknown) => select({ bySession: {}, setManualOpen: () => {} }),
  usePinnedPanelsStore: { getState: () => ({}) },
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} }),
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [{ id: 's1', repositoryId: 'repo-1' }] }),
  useRepositoriesStore: (select: (state: object) => unknown) => select({ repositories: [] })
}))
vi.mock('./ToolRowMenu', () => ({
  ToolRowMenu: ({ children }: { children: ReactNode }) => children,
  ToolRowKebab: () => null
}))
vi.mock('./CollapsedLine', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  CollapsedLine: ({ children }: { children: ReactNode }) => createElement('div', { 'data-slot': 'stub-line' }, children)
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { ToolGroupRow } from './ToolRow'

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>
const call = (id: string): ToolItem => ({ kind: 'tool', id, toolCallId: id, tool: 'read', target: 'a.ts', status: 'done', args: {} })

describe('ToolGroupRow member list', () => {
  it('insets the members from the right edge so nested rows end with the parent', () => {
    const items = [call('t1'), call('t2')]
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ToolGroupRow, { group: { kind: 'tool-group', id: 'g1', tool: 'read', items } })))
    expect(html).toMatch(/<(ul|ol|div)[^>]*class="[^"]*\bmr-2\b/)
  })
})

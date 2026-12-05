import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { makeItem } from './checklist-fixtures'
import { ChecklistRailClock } from './ChecklistRailClock'
import { useChecklistRailClock } from './useChecklistClock'

const items = [makeItem({ id: 'a' })]

vi.mock('@/state/checklist-store', () => ({
  useChecklistStore: (select: (state: unknown) => unknown) => select({}),
  selectSessionChecklist: () => ({ checklist: { items } })
}))
vi.mock('./useChecklistClock', () => ({ useChecklistRailClock: vi.fn() }))

describe('ChecklistRailClock', () => {
  it('hands_the_session_items_and_the_panel_flag_to_the_rail_clock_and_renders_nothing', () => {
    expect(renderToStaticMarkup(createElement(ChecklistRailClock, { sessionId: 's1', panelShown: true }))).toBe('')
    const [passedItems, passedShown] = vi.mocked(useChecklistRailClock).mock.calls[0]!
    expect(passedItems).toBe(items)
    expect(passedShown).toBe(true)
  })
})

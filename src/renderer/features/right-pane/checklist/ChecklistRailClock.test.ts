import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ChecklistRailClock } from './ChecklistRailClock'
import { useChecklistClock } from './useChecklistClock'
import { useChecklistPanelShown } from './useChecklistPanelShown'

const items = vi.hoisted(() => [{ id: 'a' }])

vi.mock('@/state/checklist-store', () => ({
  useChecklistStore: (select: (state: unknown) => unknown) => select({}),
  selectSessionChecklist: () => ({ checklist: { items } })
}))
vi.mock('./useChecklistClock', () => ({ useChecklistClock: vi.fn() }))
vi.mock('./useChecklistPanelShown', () => ({ useChecklistPanelShown: vi.fn() }))

describe('ChecklistRailClock', () => {
  it('hands_the_session_items_and_whether_the_panel_is_shown_to_the_one_clock_and_renders_nothing', () => {
    vi.mocked(useChecklistPanelShown).mockReturnValue(true)
    expect(renderToStaticMarkup(createElement(ChecklistRailClock, { sessionId: 's1' }))).toBe('')
    expect(useChecklistPanelShown).toHaveBeenCalledWith('s1')
    expect(vi.mocked(useChecklistClock).mock.calls.at(-1)).toEqual([items, true])
  })
})

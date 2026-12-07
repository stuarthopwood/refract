import { describe, expect, it } from 'vitest'
import { isChecklistPanelShown } from './useChecklistPanelShown'

const checklistTab = { kind: 'panel', id: 'checklist' } as const

describe('isChecklistPanelShown', () => {
  it('is_true_when_the_pane_is_open_in_the_chat_view_on_the_checklist_tab', () => {
    expect(isChecklistPanelShown(true, 'chat', checklistTab)).toBe(true)
  })

  it('is_false_while_the_pane_is_collapsed', () => {
    expect(isChecklistPanelShown(false, 'chat', checklistTab)).toBe(false)
  })

  it('is_false_while_another_view_leaves_the_pane_mounted_but_inert', () => {
    expect(isChecklistPanelShown(true, 'settings', checklistTab)).toBe(false)
  })

  it('is_false_when_another_panel_or_a_document_is_the_selected_tab', () => {
    expect(isChecklistPanelShown(true, 'chat', { kind: 'panel', id: 'terminal' })).toBe(false)
    expect(isChecklistPanelShown(true, 'chat', { kind: 'document', sessionId: 's1', id: 'd1' })).toBe(false)
    expect(isChecklistPanelShown(true, 'chat', null)).toBe(false)
  })
})

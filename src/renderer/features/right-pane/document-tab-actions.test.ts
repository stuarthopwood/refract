import { beforeEach, describe, expect, it, vi } from 'vitest'

const announce = vi.hoisted(() => vi.fn())
vi.mock('@/state/agent-announcement-store', () => ({ useAgentAnnouncementStore: { getState: () => ({ announce }) } }))

import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { frontActiveTab, useRightPaneStore } from '@/state/right-pane-store'
import { useSplitStore } from '@/state/split-store'
import { applyCloseResult, bulkCloseAnnouncement, bulkCloseTargets, runBulkClose } from './document-tab-actions'
import { cancelClose, closeWithoutSaving, useClosePromptStore } from './document-close-flow'

const open = (path: string, activate = false) => useDocumentTabsStore.getState().openDocumentTab('s1', { kind: 'file', path }, { activate })

beforeEach(() => {
  announce.mockReset()
  useDocumentTabsStore.setState({ bySession: {} })
  useSplitStore.setState({ paneSessionIds: ['s1'], focusedIndex: 0 })
  useRightPaneStore.setState({ open: true, openPanelIds: ['outline'], activePanelId: 'outline' })
})

describe('bulkCloseAnnouncement', () => {
  it('announces the count with a singular or plural noun', () => {
    expect(bulkCloseAnnouncement('others', 1)).toBe('Closed 1 other tab')
    expect(bulkCloseAnnouncement('all', 3)).toBe('Closed 3 file and diff tabs')
    expect(bulkCloseAnnouncement('stale', 2)).toBe('Closed 2 no-longer-changed tabs')
  })
})

describe('runBulkClose', () => {
  it('closes every other document tab, keeps the named one and announces the count', () => {
    open('a.ts')
    open('b.ts')
    const { id } = open('c.ts', true)
    useRightPaneStore.getState().activateTab({ kind: 'document', sessionId: 's1', id })
    runBulkClose('s1', 'others', id)
    expect(useDocumentTabsStore.getState().bySession.s1?.tabs.map((tab) => tab.id)).toEqual([id])
    expect(announce).toHaveBeenCalledWith('Closed 2 other tabs')
  })

  it('returns the selection to the panel tab when the active document closes with nothing left', () => {
    const { id } = open('a.ts', true)
    useRightPaneStore.getState().activateTab({ kind: 'document', sessionId: 's1', id })
    runBulkClose('s1', 'all', null)
    expect(frontActiveTab()).toEqual({ kind: 'panel', id: 'outline' })
    expect(announce).toHaveBeenCalledWith('Closed 1 file and diff tab')
  })

  it('closes only dead tabs for the no-longer-changed action', () => {
    const { id } = open('a.ts')
    open('b.ts')
    useDocumentTabsStore.getState().markDead('s1', id, true)
    runBulkClose('s1', 'stale', null)
    expect(useDocumentTabsStore.getState().bySession.s1?.tabs.map((tab) => tab.id)).toEqual(['file:b.ts'])
  })

  it('stays silent when nothing closes', () => {
    open('a.ts')
    runBulkClose('s1', 'stale', null)
    expect(announce).not.toHaveBeenCalled()
  })

  it('asks before closing when a tab holds unsaved edits, and closes after Don\'t save', () => {
    const { id } = open('a.md')
    open('b.ts')
    useDocumentTabsStore.getState().markDirty('s1', id, true)
    runBulkClose('s1', 'all', null)
    expect(useDocumentTabsStore.getState().bySession.s1?.tabs).toHaveLength(2)
    expect(useClosePromptStore.getState().pending?.documents).toEqual([{ tabId: id, path: 'a.md' }])
    closeWithoutSaving()
    expect(useDocumentTabsStore.getState().bySession.s1?.tabs).toEqual([])
    expect(announce).toHaveBeenCalledWith('Closed 2 file and diff tabs')
  })

  it('keeps every tab open when the prompt is cancelled', () => {
    const { id } = open('a.md')
    open('b.ts')
    useDocumentTabsStore.getState().markDirty('s1', id, true)
    runBulkClose('s1', 'others', 'file:b.ts')
    cancelClose()
    expect(useDocumentTabsStore.getState().bySession.s1?.tabs).toHaveLength(2)
    expect(announce).not.toHaveBeenCalled()
  })
})

describe('bulkCloseTargets', () => {
  it('lists what each action would close', () => {
    open('a.ts')
    open('b.ts')
    open('c.ts')
    useDocumentTabsStore.getState().markDead('s1', 'file:c.ts', true)
    expect(bulkCloseTargets('s1', 'others', 'file:a.ts')).toEqual(['file:b.ts', 'file:c.ts'])
    expect(bulkCloseTargets('s1', 'all', null)).toEqual(['file:a.ts', 'file:b.ts', 'file:c.ts'])
    expect(bulkCloseTargets('s1', 'stale', null)).toEqual(['file:c.ts'])
    expect(bulkCloseTargets('s1', 'others', 'file:nope.ts')).toEqual([])
  })
})

describe('applyCloseResult', () => {
  it('leaves the selection alone when the active tab did not change', () => {
    applyCloseResult('s1', { closed: [], activeChanged: false, next: null })
    expect(frontActiveTab()).toEqual({ kind: 'panel', id: 'outline' })
  })
})

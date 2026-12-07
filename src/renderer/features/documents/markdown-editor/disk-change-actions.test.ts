import { beforeEach, describe, expect, it, vi } from 'vitest'

const saveBuffer = vi.hoisted(() => vi.fn())
const loadPreview = vi.hoisted(() => vi.fn())
const announce = vi.hoisted(() => vi.fn())
vi.mock('./save-markdown', () => ({ saveBuffer }))
vi.mock('@/state/agent-announcement-store', () => ({ useAgentAnnouncementStore: { getState: () => ({ announce }) } }))
vi.mock('@/state/file-explorer-store', () => ({
  useFileExplorerStore: { getState: () => ({ loadPreview, previews: { s1: { 'a.md': { preview: { path: 'a.md', kind: 'markdown', content: 'disk', hash: 'h2' } } } } }) }
}))

import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { keepMine, readComparison, reloadFromDisk, saveAsNew } from './disk-change-actions'
import { getBuffer, putBuffer, setConflict, useConflictStore } from './editor-buffers'

function openDirty(): void {
  const { id } = useDocumentTabsStore.getState().openDocumentTab('s1', { kind: 'file', path: 'a.md' }, { activate: false })
  putBuffer('s1', id, { state: null, read: () => 'mine', baseText: 'base', hash: 'h1' })
}

beforeEach(() => {
  saveBuffer.mockReset().mockResolvedValue('saved')
  loadPreview.mockReset().mockResolvedValue(undefined)
  announce.mockReset()
  useDocumentTabsStore.setState({ bySession: {} })
  useConflictStore.setState({ byKey: {} })
  openDirty()
})

describe('disk change answers', () => {
  it('Reload drops the buffer, the conflict and the dirty flag after reading the disk', async () => {
    setConflict('s1', 'file:a.md', { diskHash: 'h2' })
    await reloadFromDisk('s1', 'file:a.md', 'a.md')
    expect(loadPreview).toHaveBeenCalledWith('s1', 'a.md')
    expect(getBuffer('s1', 'file:a.md')).toBeUndefined()
    expect(useDocumentTabsStore.getState().bySession.s1?.tabs[0]?.dirty).toBe(false)
    expect(Object.values(useConflictStore.getState().byKey).filter(Boolean)).toHaveLength(0)
  })

  it('Keep mine keeps the text and takes the fresh disk hash as the next expectedHash', async () => {
    setConflict('s1', 'file:a.md', { diskHash: 'h2' })
    await keepMine('s1', 'file:a.md', 'a.md')
    const buffer = getBuffer('s1', 'file:a.md')
    expect(buffer?.read()).toBe('mine')
    expect(buffer?.hash).toBe('h2')
    expect(useDocumentTabsStore.getState().bySession.s1?.tabs[0]?.dirty).toBe(true)
    expect(Object.values(useConflictStore.getState().byKey).filter(Boolean)).toHaveLength(0)
  })

  it('Save as writes with a null expectedHash so a deleted file is recreated', async () => {
    await saveAsNew('s1', 'file:a.md', 'a.md')
    expect(getBuffer('s1', 'file:a.md')?.hash).toBeNull()
    expect(saveBuffer).toHaveBeenCalledExactlyOnceWith('s1', 'file:a.md', 'a.md')
  })

  it('Compare returns the disk text beside the unsaved text and changes nothing', async () => {
    expect(await readComparison('s1', 'file:a.md', 'a.md')).toEqual({ disk: 'disk', mine: 'mine' })
    expect(getBuffer('s1', 'file:a.md')?.read()).toBe('mine')
  })
})

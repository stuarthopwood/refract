import { beforeEach, describe, expect, it } from 'vitest'
import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { bufferKey, dirtyTabIds, dropBuffer, getBuffer, isDirty, putBuffer, setConflict, useConflictStore, type EditorBuffer } from './editor-buffers'

const tab = (path: string) => ({ kind: 'file' as const, path })
const tabOf = (id: string) => useDocumentTabsStore.getState().bySession.s1?.tabs.find((t) => t.id === id)

// `text` stands in for the editor's current document; `read` is what a save would write.
function bufferOver(initial: string) {
  const live = { text: initial }
  const buffer: EditorBuffer = { state: null, read: () => live.text, baseText: initial, hash: 'h0' }
  return { live, buffer }
}

beforeEach(() => {
  useDocumentTabsStore.setState({ bySession: {} })
  useConflictStore.setState({ byKey: {} })
  for (const id of ['file:a.md', 'file:b.md']) dropBuffer('s1', id)
  useDocumentTabsStore.getState().openDocumentTab('s1', tab('a.md'), { activate: true })
  useDocumentTabsStore.getState().openDocumentTab('s1', tab('b.md'), { activate: false })
})

describe('isDirty', () => {
  it('is false until the text differs from what the file held', () => {
    const { live, buffer } = bufferOver('# Title\n')
    expect(isDirty(buffer)).toBe(false)
    live.text = '# Title\nmore\n'
    expect(isDirty(buffer)).toBe(true)
    live.text = '# Title\n'
    expect(isDirty(buffer)).toBe(false)
  })

  it('compares bytes, so a line-break-only difference is dirty', () => {
    const { live, buffer } = bufferOver('a\r\nb')
    live.text = 'a\nb'
    expect(isDirty(buffer)).toBe(true)
  })
})

describe('putBuffer', () => {
  it('stores the buffer under the session and tab and leaves a clean tab clean', () => {
    const { buffer } = bufferOver('x')
    putBuffer('s1', 'file:a.md', buffer)
    expect(getBuffer('s1', 'file:a.md')).toBe(buffer)
    expect(getBuffer('s2', 'file:a.md')).toBeUndefined()
    expect(tabOf('file:a.md')?.dirty).toBeFalsy()
  })

  it('marks the tab dirty when stored with unsaved edits, and clean again when re-stored after they are undone', () => {
    const { live, buffer } = bufferOver('x')
    live.text = 'xy'
    putBuffer('s1', 'file:a.md', buffer)
    expect(tabOf('file:a.md')?.dirty).toBe(true)
    live.text = 'x'
    putBuffer('s1', 'file:a.md', buffer)
    expect(tabOf('file:a.md')?.dirty).toBe(false)
  })

  it('keeps one buffer per tab', () => {
    const a = bufferOver('a')
    const b = bufferOver('b')
    b.live.text = 'bb'
    putBuffer('s1', 'file:a.md', a.buffer)
    putBuffer('s1', 'file:b.md', b.buffer)
    expect(dirtyTabIds('s1')).toEqual(['file:b.md'])
  })
})

describe('dirtyTabIds', () => {
  it('lists only the tabs with unsaved edits, and nothing for an unknown session', () => {
    useDocumentTabsStore.getState().markDirty('s1', 'file:a.md', true)
    expect(dirtyTabIds('s1')).toEqual(['file:a.md'])
    expect(dirtyTabIds('nope')).toEqual([])
  })
})

describe('closing a tab', () => {
  it('forgets its buffer and its conflict', () => {
    const { live, buffer } = bufferOver('x')
    live.text = 'y'
    putBuffer('s1', 'file:a.md', buffer)
    setConflict('s1', 'file:a.md', { diskHash: 'h9' })
    useDocumentTabsStore.getState().closeDocumentTab('s1', 'file:a.md')
    expect(getBuffer('s1', 'file:a.md')).toBeUndefined()
    expect(useConflictStore.getState().byKey[bufferKey('s1', 'file:a.md')]).toBeUndefined()
  })

  it('keeps the buffers of the tabs that stay open', () => {
    const { buffer } = bufferOver('x')
    putBuffer('s1', 'file:b.md', buffer)
    useDocumentTabsStore.getState().closeDocumentTab('s1', 'file:a.md')
    expect(getBuffer('s1', 'file:b.md')).toBe(buffer)
  })
})

describe('conflicts', () => {
  it('sets and clears a disk conflict for one tab only', () => {
    const key = (id: string) => useConflictStore.getState().byKey[bufferKey('s1', id)]
    setConflict('s1', 'file:a.md', { diskHash: 'h9' })
    expect(key('file:a.md')).toEqual({ diskHash: 'h9' })
    expect(key('file:b.md')).toBeUndefined()
    setConflict('s1', 'file:a.md', null)
    expect(key('file:a.md')).toBeUndefined()
  })

  it('clearing a conflict removes the key instead of storing undefined', () => {
    setConflict('s1', 'file:a.md', { diskHash: 'h9' })
    setConflict('s1', 'file:a.md', null)
    expect(Object.keys(useConflictStore.getState().byKey)).toEqual([])
  })
})

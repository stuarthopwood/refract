import { beforeEach, describe, expect, it, vi } from 'vitest'

const saveBuffer = vi.hoisted(() => vi.fn())
vi.mock('../documents/markdown-editor/save-markdown', () => ({ saveBuffer }))

import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { cancelClose, closeWithoutSaving, requestClose, saveAndClose, useClosePromptStore } from './document-close-flow'

const store = () => useDocumentTabsStore.getState()
const prompt = () => useClosePromptStore.getState()

function open(path: string, dirty: boolean): string {
  const { id } = store().openDocumentTab('s1', { kind: 'file', path }, { activate: false })
  if (dirty) store().markDirty('s1', id, true)
  return id
}

beforeEach(() => {
  saveBuffer.mockReset()
  useDocumentTabsStore.setState({ bySession: {} })
  useClosePromptStore.setState({ pending: null, busy: false, error: null })
})

describe('requestClose', () => {
  it('closes at once when no tab in the close holds unsaved edits', () => {
    const proceed = vi.fn()
    requestClose('s1', [open('a.md', false)], proceed)
    expect(proceed).toHaveBeenCalledOnce()
    expect(prompt().pending).toBeNull()
  })

  it('asks first, naming only the unsaved tabs among those closing', () => {
    const proceed = vi.fn()
    const ids = [open('a.md', true), open('b.md', false), open('c.md', true)]
    requestClose('s1', ids.slice(0, 2), proceed)
    expect(proceed).not.toHaveBeenCalled()
    expect(prompt().pending?.documents).toEqual([{ tabId: 'file:a.md', path: 'a.md' }])
  })

  it('ignores a second request while saves are running', () => {
    const proceed = vi.fn()
    useClosePromptStore.setState({ busy: true })
    requestClose('s1', [open('a.md', true)], proceed)
    expect(prompt().pending).toBeNull()
    expect(proceed).not.toHaveBeenCalled()
  })
})

describe('the answers', () => {
  it('Cancel closes nothing and drops the question', () => {
    const proceed = vi.fn()
    requestClose('s1', [open('a.md', true)], proceed)
    cancelClose()
    expect(prompt().pending).toBeNull()
    expect(proceed).not.toHaveBeenCalled()
    expect(saveBuffer).not.toHaveBeenCalled()
  })

  it("Don't save closes without writing", () => {
    const proceed = vi.fn()
    requestClose('s1', [open('a.md', true)], proceed)
    closeWithoutSaving()
    expect(proceed).toHaveBeenCalledOnce()
    expect(saveBuffer).not.toHaveBeenCalled()
    expect(prompt().pending).toBeNull()
  })

  it('Save writes every unsaved tab, then closes', async () => {
    const proceed = vi.fn()
    requestClose('s1', [open('a.md', true), open('b.md', true)], proceed)
    saveBuffer.mockImplementation(async (sessionId: string, tabId: string) => {
      store().markDirty(sessionId, tabId, false)
      return 'saved'
    })
    await saveAndClose()
    expect(saveBuffer.mock.calls.map((call) => call.slice(1))).toEqual([
      ['file:a.md', 'a.md'],
      ['file:b.md', 'b.md']
    ])
    expect(proceed).toHaveBeenCalledOnce()
    expect(prompt().pending).toBeNull()
  })

  it('keeps the question open and the tabs open when a save conflicts or fails', async () => {
    const proceed = vi.fn()
    requestClose('s1', [open('a.md', true), open('b.md', true)], proceed)
    saveBuffer.mockResolvedValueOnce('conflict').mockResolvedValueOnce('failed')
    await saveAndClose()
    expect(proceed).not.toHaveBeenCalled()
    expect(prompt()).toMatchObject({ busy: false, error: expect.stringContaining('2 files could not be saved') })
    expect(prompt().pending?.documents).toHaveLength(2)
  })

  it('a tab edited again while its write ran counts as unsaved and the tab stays open', async () => {
    const proceed = vi.fn()
    requestClose('s1', [open('a.md', true)], proceed)
    // 'saved' for the text written, but the tab is still dirty: more typing landed during the write.
    saveBuffer.mockResolvedValue('saved')
    await saveAndClose()
    expect(proceed).not.toHaveBeenCalled()
    expect(prompt().error).toBe("1 file could not be saved. Cancel to keep it open, or choose Don't save.")
    expect(prompt().pending?.documents).toEqual([{ tabId: 'file:a.md', path: 'a.md' }])
  })

  it('is inert while a save is running', async () => {
    const proceed = vi.fn()
    requestClose('s1', [open('a.md', true)], proceed)
    let finish: (outcome: string) => void = () => {}
    saveBuffer.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)))
    const saving = saveAndClose()
    cancelClose()
    closeWithoutSaving()
    expect(prompt().pending).not.toBeNull()
    expect(proceed).not.toHaveBeenCalled()
    store().markDirty('s1', 'file:a.md', false)
    finish('saved')
    await saving
    expect(proceed).toHaveBeenCalledOnce()
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

const saveBuffer = vi.hoisted(() => vi.fn())
vi.mock('./markdown-editor/save-markdown', () => ({ saveBuffer }))

import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { cancelQuit, handleCloseRequested, listDirtyDocuments, quitWithoutSaving, saveAllAndQuit, useQuitPromptStore } from './quit-flow'

const answerClose = vi.fn()

function openDirty(sessionId: string, path: string): void {
  const store = useDocumentTabsStore.getState()
  const { id } = store.openDocumentTab(sessionId, { kind: 'file', path }, { activate: false })
  store.markDirty(sessionId, id, true)
}

const prompt = () => useQuitPromptStore.getState()

beforeEach(() => {
  answerClose.mockReset().mockResolvedValue({ ok: true, value: undefined })
  saveBuffer.mockReset()
  vi.stubGlobal('window', { refract: { window: { answerClose } } })
  useDocumentTabsStore.setState({ bySession: {} })
  useQuitPromptStore.setState({ closeId: null, documents: [], busy: false, error: null })
})

describe('listDirtyDocuments', () => {
  it('gathers the unsaved tabs of every Session and skips clean ones', () => {
    openDirty('s1', 'a.md')
    openDirty('s2', 'docs/b.md')
    useDocumentTabsStore.getState().openDocumentTab('s2', { kind: 'file', path: 'clean.md' }, { activate: false })
    expect(listDirtyDocuments()).toEqual([
      { sessionId: 's1', tabId: 'file:a.md', path: 'a.md' },
      { sessionId: 's2', tabId: 'file:docs/b.md', path: 'docs/b.md' }
    ])
  })
})

describe('handleCloseRequested', () => {
  it('allows the close at once when nothing is unsaved', () => {
    handleCloseRequested(7)
    expect(answerClose).toHaveBeenCalledExactlyOnceWith(7, 'allow')
    expect(prompt().closeId).toBeNull()
  })

  it('shows the prompt and tells the backend a person is deciding when edits are unsaved', () => {
    openDirty('s1', 'a.md')
    handleCloseRequested(7)
    expect(answerClose).toHaveBeenCalledExactlyOnceWith(7, 'prompting')
    expect(prompt()).toMatchObject({ closeId: 7, busy: false, error: null })
    expect(prompt().documents).toHaveLength(1)
  })

  it('survives the answer call being rejected', async () => {
    answerClose.mockRejectedValue(new Error('ipc down'))
    handleCloseRequested(7)
    await Promise.resolve()
    expect(answerClose).toHaveBeenCalled()
  })
})

describe('the prompt choices', () => {
  beforeEach(() => {
    openDirty('s1', 'a.md')
    handleCloseRequested(7)
    answerClose.mockClear()
  })

  it("Don't save allows the close and leaves the edits untouched", () => {
    quitWithoutSaving()
    expect(answerClose).toHaveBeenCalledExactlyOnceWith(7, 'allow')
    expect(saveBuffer).not.toHaveBeenCalled()
    expect(listDirtyDocuments()).toHaveLength(1)
    expect(prompt().closeId).toBeNull()
  })

  it('Cancel keeps the window open', () => {
    cancelQuit()
    expect(answerClose).toHaveBeenCalledExactlyOnceWith(7, 'cancel')
    expect(prompt().closeId).toBeNull()
  })

  it('Save all allows the close once every tab saved', async () => {
    saveBuffer.mockImplementation(async (sessionId: string, tabId: string) => {
      useDocumentTabsStore.getState().markDirty(sessionId, tabId, false)
      return 'saved'
    })
    await saveAllAndQuit()
    expect(saveBuffer).toHaveBeenCalledWith('s1', 'file:a.md', 'a.md')
    expect(answerClose).toHaveBeenCalledExactlyOnceWith(7, 'allow')
    expect(prompt().closeId).toBeNull()
  })

  it.each(['conflict', 'failed'])('a %s save keeps the prompt open and never allows the close', async (outcome) => {
    saveBuffer.mockResolvedValue(outcome)
    await saveAllAndQuit()
    expect(answerClose).not.toHaveBeenCalled()
    expect(prompt()).toMatchObject({ closeId: 7, busy: false })
    expect(prompt().error).toBe("1 file could not be saved. Cancel to fix them, or choose Don't save.")
  })

  it('a save that throws leaves the prompt usable', async () => {
    saveBuffer.mockRejectedValue(new Error('boom'))
    await expect(saveAllAndQuit()).rejects.toThrow('boom')
    expect(prompt()).toMatchObject({ closeId: 7, busy: false })
    expect(answerClose).not.toHaveBeenCalled()
  })

  it('ignores Cancel and Don\'t save while the writes run', async () => {
    let finish: (outcome: string) => void = () => undefined
    // The web tsconfig's lib predates Promise.withResolvers.
    saveBuffer.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)))
    const saving = saveAllAndQuit()
    expect(prompt().busy).toBe(true)
    cancelQuit()
    quitWithoutSaving()
    expect(answerClose).not.toHaveBeenCalled()
    finish('failed')
    await saving
    expect(prompt().busy).toBe(false)
  })

  it('a newer close request during Save all is not answered with the old id', async () => {
    let finish: (outcome: string) => void = () => undefined
    saveBuffer.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)))
    const saving = saveAllAndQuit()
    handleCloseRequested(8)
    answerClose.mockClear()
    useDocumentTabsStore.getState().markDirty('s1', 'file:a.md', false)
    finish('saved')
    await saving
    expect(answerClose).not.toHaveBeenCalledWith(7, expect.anything())
    expect(prompt().closeId).toBe(8)
  })

  it('edits made while the write ran keep the window open', async () => {
    saveBuffer.mockImplementation(async () => 'saved')
    await saveAllAndQuit()
    expect(answerClose).not.toHaveBeenCalled()
    expect(prompt().error).toBe("1 file could not be saved. Cancel to fix them, or choose Don't save.")
  })
})

describe('a newer close request during saveAllAndQuit', () => {
  it("does not answer the old id, and a successful old save can't allow the new close", async () => {
    openDirty('s1', 'a.md')
    handleCloseRequested(7)
    answerClose.mockClear()
    let finish: (outcome: string) => void = () => undefined
    saveBuffer.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)))
    const saving = saveAllAndQuit()
    // The backend asks again (the user closed once more); the tab is still unsaved.
    handleCloseRequested(8)
    useDocumentTabsStore.getState().markDirty('s1', 'file:a.md', false)
    finish('saved')
    await saving
    expect(answerClose).not.toHaveBeenCalledWith(7, expect.anything())
    expect(answerClose).not.toHaveBeenCalledWith(8, 'allow')
    expect(prompt()).toMatchObject({ closeId: 8, busy: false })
  })
})

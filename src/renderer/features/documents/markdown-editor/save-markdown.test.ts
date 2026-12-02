import { beforeEach, describe, expect, it, vi } from 'vitest'

const announce = vi.hoisted(() => vi.fn())
const toastError = vi.hoisted(() => vi.fn())
const writeFile = vi.hoisted(() => vi.fn())
vi.mock('@/state/agent-announcement-store', () => ({ useAgentAnnouncementStore: { getState: () => ({ announce }) } }))
vi.mock('sonner', () => ({ toast: { error: toastError } }))

import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { bufferKey, dropBuffer, getBuffer, putBuffer, useConflictStore } from './editor-buffers'
import { saveBuffer } from './save-markdown'
import { createDocState, serializeDoc } from './serializeDoc'

const TAB = 'file:docs/a.md'
const CRLF_TEXT = '# Title\r\n\r\nFirst paragraph.\r\n'

const tab = () => useDocumentTabsStore.getState().bySession.s1?.tabs.find((t) => t.id === TAB)
const conflict = () => useConflictStore.getState().byKey[bufferKey('s1', TAB)]

// A real editor state so `read` is exactly what the editor chunk wires: `serializeDoc(state)`.
function openEdited(): { editedBytes: string } {
  let state = createDocState(CRLF_TEXT)
  const from = state.doc.toString().indexOf('First')
  state = state.update({ changes: { from, to: from + 5, insert: 'Second' } }).state
  putBuffer('s1', TAB, { state, read: () => serializeDoc(state), baseText: CRLF_TEXT, hash: 'h0' })
  return { editedBytes: serializeDoc(state) }
}

beforeEach(() => {
  announce.mockReset()
  toastError.mockReset()
  writeFile.mockReset()
  vi.stubGlobal('window', { refract: { fileExplorer: { writeFile } } })
  useDocumentTabsStore.setState({ bySession: {} })
  useConflictStore.setState({ byKey: {} })
  dropBuffer('s1', TAB)
  useDocumentTabsStore.getState().openDocumentTab('s1', { kind: 'file', path: 'docs/a.md' }, { activate: true })
})

describe('saveBuffer', () => {
  it('sends the bytes serializeDoc gives, CRLF intact, with the hash the text was based on', async () => {
    const { editedBytes } = openEdited()
    writeFile.mockResolvedValue({ ok: true, value: { status: 'written', hash: 'h1', size: editedBytes.length } })
    await saveBuffer('s1', TAB, 'docs/a.md')
    expect(writeFile).toHaveBeenCalledWith('s1', 'docs/a.md', editedBytes, 'h0')
    expect(editedBytes).toBe('# Title\r\n\r\nSecond paragraph.\r\n')
  })

  it('on success the buffer becomes the new base, takes the new hash and the tab goes clean', async () => {
    const { editedBytes } = openEdited()
    expect(tab()?.dirty).toBe(true)
    writeFile.mockResolvedValue({ ok: true, value: { status: 'written', hash: 'h1', size: editedBytes.length } })
    await expect(saveBuffer('s1', TAB, 'docs/a.md')).resolves.toBe('saved')
    expect(getBuffer('s1', TAB)).toMatchObject({ baseText: editedBytes, hash: 'h1' })
    expect(tab()?.dirty).toBe(false)
    expect(announce).toHaveBeenCalledWith('Saved a.md')
  })

  it('a second save after the first sends the new hash', async () => {
    openEdited()
    writeFile.mockResolvedValue({ ok: true, value: { status: 'written', hash: 'h1', size: 1 } })
    await saveBuffer('s1', TAB, 'docs/a.md')
    await saveBuffer('s1', TAB, 'docs/a.md')
    expect(writeFile.mock.calls[1]?.[3]).toBe('h1')
  })

  it('a hash conflict is refused: nothing is marked saved and the tab stays dirty', async () => {
    openEdited()
    writeFile.mockResolvedValue({ ok: true, value: { status: 'conflict', diskHash: 'h9' } })
    await expect(saveBuffer('s1', TAB, 'docs/a.md')).resolves.toBe('conflict')
    expect(getBuffer('s1', TAB)).toMatchObject({ baseText: CRLF_TEXT, hash: 'h0' })
    expect(tab()?.dirty).toBe(true)
    expect(conflict()).toEqual({ diskHash: 'h9' })
    expect(announce).toHaveBeenCalledWith('a.md changed on disk, so it was not saved')
  })

  it('records a conflict for a deleted file as a null disk hash', async () => {
    openEdited()
    writeFile.mockResolvedValue({ ok: true, value: { status: 'conflict', diskHash: null } })
    await saveBuffer('s1', TAB, 'docs/a.md')
    expect(conflict()).toEqual({ diskHash: null })
  })

  it('a successful save clears an earlier conflict', async () => {
    openEdited()
    useConflictStore.setState({ byKey: { [bufferKey('s1', TAB)]: { diskHash: 'h9' } } })
    writeFile.mockResolvedValue({ ok: true, value: { status: 'written', hash: 'h1', size: 1 } })
    await saveBuffer('s1', TAB, 'docs/a.md')
    expect(conflict()).toBeUndefined()
  })

  it.each([
    ['an error result', () => writeFile.mockResolvedValue({ ok: false, error: { code: 'write-failed', message: 'disk full' } })],
    ['a rejected call', () => writeFile.mockRejectedValue(new Error('ipc down'))]
  ])('%s keeps the tab dirty, leaves the base alone and tells the user', async (_name, arrange) => {
    openEdited()
    arrange()
    await expect(saveBuffer('s1', TAB, 'docs/a.md')).resolves.toBe('failed')
    expect(tab()?.dirty).toBe(true)
    expect(getBuffer('s1', TAB)).toMatchObject({ baseText: CRLF_TEXT, hash: 'h0' })
    expect(toastError).toHaveBeenCalledWith("Couldn't save a.md")
    expect(announce).toHaveBeenCalledWith("Couldn't save a.md")
  })

  it('fails without writing when the tab has no buffer', async () => {
    await expect(saveBuffer('s1', TAB, 'docs/a.md')).resolves.toBe('failed')
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('leaves the tab dirty when more typing lands while the write is in flight', async () => {
    const live = { text: CRLF_TEXT + 'edit' }
    putBuffer('s1', TAB, { state: null, read: () => live.text, baseText: CRLF_TEXT, hash: 'h0' })
    writeFile.mockImplementation(async (_s: string, _p: string, content: string) => {
      live.text = `${content}typed during the write`
      return { ok: true, value: { status: 'written', hash: 'h1', size: content.length } }
    })
    await saveBuffer('s1', TAB, 'docs/a.md')
    expect(getBuffer('s1', TAB)?.baseText).toBe(CRLF_TEXT + 'edit')
    expect(tab()?.dirty).toBe(true)
  })

  it('a second save while one is writing joins it: one write, one outcome, no false conflict', async () => {
    openEdited()
    let finish: (value: unknown) => void = () => undefined
    writeFile.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const first = saveBuffer('s1', TAB, 'docs/a.md')
    const second = saveBuffer('s1', TAB, 'docs/a.md')
    expect(second).toBe(first)
    finish({ ok: true, value: { status: 'written', hash: 'h1', size: 1 } })
    await expect(Promise.all([first, second])).resolves.toEqual(['saved', 'saved'])
    expect(writeFile).toHaveBeenCalledOnce()
  })

  it('once a save settles the next one writes again', async () => {
    openEdited()
    writeFile.mockResolvedValue({ ok: false, error: { code: 'write-failed', message: 'disk full' } })
    await saveBuffer('s1', TAB, 'docs/a.md')
    await saveBuffer('s1', TAB, 'docs/a.md')
    expect(writeFile).toHaveBeenCalledTimes(2)
  })
})

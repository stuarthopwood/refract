// Unsaved Markdown text outlives its React view: a tab that is switched away from keeps its edits, undo history and caret
// here (FR-041), and a close or quit prompt can save it without the editor mounted. This file must not import
// CodeMirror at runtime: it is in the startup chunk (FR-046, SC-008), and the editor chunk owns the `EditorState`.
import { create } from 'zustand'
import { useDocumentTabsStore } from '@/state/document-tabs-store'

export interface EditorBuffer {
  /** The editor chunk's `EditorState`, opaque here. */
  state: unknown
  /** The bytes a save would write: the editor's `serializeDoc(state)` (FR-039). */
  read: () => string
  /** What the file held at the last load or save; the buffer is dirty when `read()` differs. */
  baseText: string
  /** `expectedHash` for the next save: the disk hash the text was based on; null recreates a deleted file. */
  hash: string | null
}

const buffers = new Map<string, EditorBuffer>()

export const bufferKey = (sessionId: string, tabId: string): string => `${sessionId}\u0000${tabId}`

export const getBuffer = (sessionId: string, tabId: string): EditorBuffer | undefined => buffers.get(bufferKey(sessionId, tabId))

/** Stores the buffer and keeps the tab's dirty flag (dot, close prompt, eviction) in step with it. */
export function putBuffer(sessionId: string, tabId: string, buffer: EditorBuffer): void {
  buffers.set(bufferKey(sessionId, tabId), buffer)
  useDocumentTabsStore.getState().markDirty(sessionId, tabId, isDirty(buffer))
}

export const isDirty = (buffer: EditorBuffer): boolean => buffer.read() !== buffer.baseText

/** The tab's dirty flag as the store holds it: kept in step with the buffer by `putBuffer` and `saveBuffer`. */
export const isTabDirty = (sessionId: string, tabId: string): boolean =>
  useDocumentTabsStore.getState().bySession[sessionId]?.tabs.find((tab) => tab.id === tabId)?.dirty === true

/** A save that lost to a newer disk version, or a disk change seen while dirty; cleared by Reload and Keep mine (FR-042). */
export interface DiskConflict {
  diskHash: string | null
}

export const useConflictStore = create<{ byKey: Record<string, DiskConflict | undefined> }>(() => ({ byKey: {} }))

export function setConflict(sessionId: string, tabId: string, conflict: DiskConflict | null): void {
  const key = bufferKey(sessionId, tabId)
  useConflictStore.setState((state) => {
    if (conflict) return { byKey: { ...state.byKey, [key]: conflict } }
    if (!(key in state.byKey)) return state
    const byKey = { ...state.byKey }
    delete byKey[key]
    return { byKey }
  })
}

export function dropBuffer(sessionId: string, tabId: string): void {
  buffers.delete(bufferKey(sessionId, tabId))
  setConflict(sessionId, tabId, null)
}

/** The ids of a Session's tabs holding unsaved edits. */
export function dirtyTabIds(sessionId: string): string[] {
  return (useDocumentTabsStore.getState().bySession[sessionId]?.tabs ?? []).filter((tab) => tab.dirty).map((tab) => tab.id)
}

// A closed tab forgets its text; the store only ever closes a dirty one after the prompt answered Don't save or saved it.
useDocumentTabsStore.subscribe((state, prev) => {
  for (const [sessionId, before] of Object.entries(prev.bySession)) {
    const open = new Set((state.bySession[sessionId]?.tabs ?? []).map((tab) => tab.id))
    for (const tab of before.tabs) if (!open.has(tab.id)) dropBuffer(sessionId, tab.id)
  }
})

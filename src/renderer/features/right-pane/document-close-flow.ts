// The Save / Don't save / Cancel question every document close path asks when a tab holds unsaved edits (FR-041).
// A close is handed in as a `proceed` callback so each path (close button, Delete, middle-click, the bulk closes) keeps
// its own bookkeeping and only gains the question; nothing closes until the user has answered.
import { create } from 'zustand'
import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { saveBuffer } from '../documents/markdown-editor/save-markdown'

export interface ClosingDocument {
  tabId: string
  path: string
}

interface PendingClose {
  sessionId: string
  documents: ClosingDocument[]
  proceed: () => void
}

interface ClosePromptState {
  pending: PendingClose | null
  /** Saves are running: the dialog ignores every answer until they settle. */
  busy: boolean
  error: string | null
}

const IDLE: ClosePromptState = { pending: null, busy: false, error: null }

export const useClosePromptStore = create<ClosePromptState>(() => IDLE)

function dirtyAmong(sessionId: string, tabIds: readonly string[]): ClosingDocument[] {
  const wanted = new Set(tabIds)
  return (useDocumentTabsStore.getState().bySession[sessionId]?.tabs ?? []).filter((tab) => wanted.has(tab.id) && tab.dirty).map((tab) => ({ tabId: tab.id, path: tab.path }))
}

/** Runs `proceed` now when none of the tabs holds unsaved edits; otherwise raises the prompt and runs it on Save or Don't save. */
export function requestClose(sessionId: string, tabIds: readonly string[], proceed: () => void): void {
  if (useClosePromptStore.getState().busy) return
  const documents = dirtyAmong(sessionId, tabIds)
  if (documents.length === 0) {
    proceed()
    return
  }
  useClosePromptStore.setState({ pending: { sessionId, documents, proceed }, busy: false, error: null })
}

/** Saves every unsaved tab in the question; the close goes ahead only if all of them saved. */
export async function saveAndClose(): Promise<void> {
  const { pending, busy } = useClosePromptStore.getState()
  if (!pending || busy) return
  useClosePromptStore.setState({ busy: true, error: null })
  const failed: ClosingDocument[] = []
  try {
    for (const document of pending.documents) {
      if ((await saveBuffer(pending.sessionId, document.tabId, document.path)) !== 'saved') failed.push(document)
    }
  } finally {
    // Cancel is inert while busy, so the question is still the one asked; a replaced one is left alone.
    if (useClosePromptStore.getState().pending === pending) {
      const left = dirtyAmong(pending.sessionId, failed.map((document) => document.tabId))
      if (failed.length === 0) {
        useClosePromptStore.setState(IDLE)
        pending.proceed()
      } else {
        const noun = failed.length === 1 ? 'file' : 'files'
        useClosePromptStore.setState({
          pending: { ...pending, documents: left.length > 0 ? left : failed },
          busy: false,
          error: `${failed.length} ${noun} could not be saved. Cancel to keep ${failed.length === 1 ? 'it' : 'them'} open, or choose Don't save.`
        })
      }
    }
  }
}

export function closeWithoutSaving(): void {
  const { pending, busy } = useClosePromptStore.getState()
  if (!pending || busy) return
  useClosePromptStore.setState(IDLE)
  pending.proceed()
}

export function cancelClose(): void {
  const { pending, busy } = useClosePromptStore.getState()
  if (!pending || busy) return
  useClosePromptStore.setState(IDLE)
}

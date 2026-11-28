// Window close with unsaved Markdown edits (spec 137 FR-041, #878): the backend holds the close back and
// asks; this answers `allow` only once nothing unsaved is left or the user chose Don't save, so a
// failed save or an unanswered prompt can never end the app with edits lost.
import { create } from 'zustand'
import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { dirtyTabIds } from './markdown-editor/editor-buffers'
import { couldNotSaveMessage, saveAllChecked } from './markdown-editor/save-all'

export interface DirtyDocument {
  sessionId: string
  tabId: string
  path: string
}

export interface QuitPromptState {
  /** The backend's id for the close being decided; null while no prompt is up. */
  closeId: number | null
  documents: DirtyDocument[]
  busy: boolean
  error: string | null
}

const IDLE: QuitPromptState = { closeId: null, documents: [], busy: false, error: null }

export const useQuitPromptStore = create<QuitPromptState>(() => IDLE)

/** Every Session's tabs holding unsaved edits. */
export function listDirtyDocuments(): DirtyDocument[] {
  const { bySession } = useDocumentTabsStore.getState()
  return Object.keys(bySession).flatMap((sessionId) =>
    dirtyTabIds(sessionId).flatMap((tabId) => {
      const tab = bySession[sessionId]?.tabs.find((candidate) => candidate.id === tabId)
      return tab ? [{ sessionId, tabId, path: tab.path }] : []
    })
  )
}

function answer(closeId: number, value: 'prompting' | 'allow' | 'cancel'): void {
  // A lost answer is safe: the backend treats silence as "keep the window open".
  void window.refract.window.answerClose(closeId, value).catch(() => undefined)
}

/** The backend asked whether the window may close. */
export function handleCloseRequested(closeId: number): void {
  const documents = listDirtyDocuments()
  if (documents.length === 0) {
    answer(closeId, 'allow')
    return
  }
  useQuitPromptStore.setState({ closeId, documents, busy: false, error: null })
  answer(closeId, 'prompting')
}

/** Saves every unsaved tab; the window closes only if all of them saved. */
export async function saveAllAndQuit(): Promise<void> {
  const { closeId, busy } = useQuitPromptStore.getState()
  if (closeId === null || busy) return
  useQuitPromptStore.setState({ busy: true, error: null })
  let failed: DirtyDocument[] = []
  try {
    failed = await saveAllChecked(listDirtyDocuments())
  } finally {
    // Any tab dirty now counts, including ones edited while the writes ran.
    const left = listDirtyDocuments()
    // The user may have cancelled or the close been replaced while the writes ran.
    if (useQuitPromptStore.getState().closeId === closeId) {
      if (left.length === 0 && failed.length === 0) {
        useQuitPromptStore.setState(IDLE)
        answer(closeId, 'allow')
      } else {
        const count = Math.max(left.length, failed.length)
        useQuitPromptStore.setState({ documents: left, busy: false, error: couldNotSaveMessage(count, "Cancel to fix them, or choose Don't save.") })
      }
    }
  }
}

export function quitWithoutSaving(): void {
  const { closeId, busy } = useQuitPromptStore.getState()
  if (closeId === null || busy) return
  useQuitPromptStore.setState(IDLE)
  answer(closeId, 'allow')
}

export function cancelQuit(): void {
  const { closeId, busy } = useQuitPromptStore.getState()
  if (closeId === null || busy) return
  useQuitPromptStore.setState(IDLE)
  answer(closeId, 'cancel')
}

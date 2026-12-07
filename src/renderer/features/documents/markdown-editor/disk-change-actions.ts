// The three answers the disk-change bar offers (FR-042) and Save as for a deleted file (FR-035). Each reads the disk first, so
// the choice is made against what is there now, not against the preview the bar was raised on.
import { fileName } from '@/components/document-path'
import { useAgentAnnouncementStore } from '@/state/agent-announcement-store'
import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { useFileExplorerStore } from '@/state/file-explorer-store'
import { dropBuffer, getBuffer, setConflict } from './editor-buffers'
import { saveBuffer, type SaveOutcome } from './save-markdown'

const announce = (message: string) => useAgentAnnouncementStore.getState().announce(message)
const reloadPreview = (sessionId: string, path: string) => useFileExplorerStore.getState().loadPreview(sessionId, path)

/** Drops the edits and takes the disk text. The caller remounts the pane: with unchanged disk text it has nothing else to react to. */
export async function reloadFromDisk(sessionId: string, tabId: string, path: string): Promise<void> {
  await reloadPreview(sessionId, path)
  dropBuffer(sessionId, tabId)
  useDocumentTabsStore.getState().markDirty(sessionId, tabId, false)
  announce(`Reloaded ${fileName(path)} from disk, your unsaved changes were dropped`)
}

/** The next save overwrites what is on disk now: the freshly read hash becomes the `expectedHash`. */
export async function keepMine(sessionId: string, tabId: string, path: string): Promise<void> {
  const buffer = getBuffer(sessionId, tabId)
  if (!buffer) return
  await reloadPreview(sessionId, path)
  const fresh = useFileExplorerStore.getState().previews[sessionId]?.[path]?.preview
  buffer.hash = fresh?.kind === 'markdown' ? (fresh.hash ?? null) : null
  setConflict(sessionId, tabId, null)
  announce(`Keeping your changes to ${fileName(path)}, the next save overwrites the disk version`)
}

/** Recreates a deleted file from the kept text: a null `expectedHash` is the write that expects no file. */
export async function saveAsNew(sessionId: string, tabId: string, path: string): Promise<SaveOutcome> {
  const buffer = getBuffer(sessionId, tabId)
  if (!buffer) return 'failed'
  buffer.hash = null
  const outcome = await saveBuffer(sessionId, tabId, path)
  await reloadPreview(sessionId, path)
  return outcome
}

export interface DiskComparison {
  disk: string
  mine: string
}

/** The disk text and the unsaved text, for the diff the Compare button shows (disk against yours). */
export async function readComparison(sessionId: string, tabId: string, path: string): Promise<DiskComparison | null> {
  await reloadPreview(sessionId, path)
  const preview = useFileExplorerStore.getState().previews[sessionId]?.[path]?.preview
  const buffer = getBuffer(sessionId, tabId)
  if (!buffer || preview?.kind !== 'markdown') return null
  return { disk: preview.content ?? '', mine: buffer.read() }
}

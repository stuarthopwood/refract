// Saves a Markdown tab's buffer through `fileExplorer.writeFile` (FR-039, FR-040, FR-042). No CodeMirror import: the
// buffer's `read()` already goes through `serializeDoc`, and a close prompt saves tabs whose editor is not mounted.
import { toast } from 'sonner'
import { fileName } from '@/components/document-path'
import { useAgentAnnouncementStore } from '@/state/agent-announcement-store'
import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { bufferKey, getBuffer, isDirty, setConflict } from './editor-buffers'

export type SaveOutcome = 'saved' | 'conflict' | 'failed'

const announce = (message: string) => useAgentAnnouncementStore.getState().announce(message)

// A second save for the same tab while one is writing joins it: a second write would carry the old hash and report a false conflict.
const inFlight = new Map<string, Promise<SaveOutcome>>()

export function saveBuffer(sessionId: string, tabId: string, path: string): Promise<SaveOutcome> {
  const key = bufferKey(sessionId, tabId)
  const running = inFlight.get(key)
  if (running) return running
  const started = writeBuffer(sessionId, tabId, path).finally(() => inFlight.delete(key))
  inFlight.set(key, started)
  return started
}

async function writeBuffer(sessionId: string, tabId: string, path: string): Promise<SaveOutcome> {
  const buffer = getBuffer(sessionId, tabId)
  if (!buffer) return 'failed'
  const content = buffer.read()
  const name = fileName(path)
  let result
  try {
    result = await window.refract.fileExplorer.writeFile(sessionId, path, content, buffer.hash)
  } catch {
    result = null
  }
  if (!result?.ok) {
    announce(`Couldn't save ${name}`)
    toast.error(`Couldn't save ${name}`)
    return 'failed'
  }
  if (result.value.status === 'conflict') {
    setConflict(sessionId, tabId, { diskHash: result.value.diskHash })
    announce(`${name} changed on disk, so it was not saved`)
    return 'conflict'
  }
  buffer.baseText = content
  buffer.hash = result.value.hash
  setConflict(sessionId, tabId, null)
  // Typing during the write leaves the tab dirty against the text just saved.
  useDocumentTabsStore.getState().markDirty(sessionId, tabId, isDirty(buffer))
  announce(`Saved ${name}`)
  return 'saved'
}

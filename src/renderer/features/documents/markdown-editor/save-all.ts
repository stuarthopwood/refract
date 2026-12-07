// The save step both "Save" prompts share (document close, window quit): write every target, then re-check dirtiness,
// because typing during a write leaves the tab dirty even though `saveBuffer` reported 'saved'.
import { isTabDirty } from './editor-buffers'
import { saveBuffer } from './save-markdown'

export interface SaveTarget {
  sessionId: string
  tabId: string
  path: string
}

/** Saves each target in turn and returns those that did not end up clean: not written, or edited again meanwhile. */
export async function saveAllChecked<T extends SaveTarget>(targets: readonly T[]): Promise<T[]> {
  const notSaved = new Set<T>()
  for (const target of targets) {
    if ((await saveBuffer(target.sessionId, target.tabId, target.path)) !== 'saved') notSaved.add(target)
  }
  return targets.filter((target) => notSaved.has(target) || isTabDirty(target.sessionId, target.tabId))
}

/** "N file(s) could not be saved." followed by what the user can do about it. */
export function couldNotSaveMessage(count: number, advice: string): string {
  return `${count} ${count === 1 ? 'file' : 'files'} could not be saved. ${advice}`
}

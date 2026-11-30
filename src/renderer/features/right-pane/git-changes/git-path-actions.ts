import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { useGitChangesStore } from '@/state'
import type { GitChangesGroupKind } from '../../../../shared/model'
import { focusNearestGroupTrigger } from './focus'

const noun = (count: number): string => `${count} ${count === 1 ? 'file' : 'files'}`

/** Stage or unstage a set of file paths from a bar or folder header, announcing progress once and moving focus off the vanished rows. */
export async function runPathAction(
  sessionId: string,
  action: 'stage' | 'unstage',
  paths: readonly string[],
  group: GitChangesGroupKind
): Promise<boolean> {
  if (paths.length === 0) return false
  const announce = useChatAreaAnnouncer.getState().announce
  const verbs = action === 'stage' ? ['Staging', 'Staged'] : ['Unstaging', 'Unstaged']
  announce(`${verbs[0]} ${noun(paths.length)}…`)
  const store = useGitChangesStore.getState()
  const result = await (action === 'stage' ? store.stage(sessionId, [...paths]) : store.unstage(sessionId, [...paths]))
  if (!result.ok) return false
  announce(`${verbs[1]} ${noun(paths.length)}`)
  focusNearestGroupTrigger(sessionId, group)
  return true
}

import type { LeftoverWorktree } from '../../../shared/ipc-worktree-hygiene'
import { formatByteSize } from '@/lib/formatBytes'

/** Identifies a row across refreshes; a Project never lists one name twice. */
export function leftoverKey(leftover: LeftoverWorktree): string {
  return `${leftover.projectId}:${leftover.kind}:${leftover.name}`
}

/** The row's first line: the folder path, or the branch name when there is no folder. */
export function leftoverTitle(leftover: LeftoverWorktree): string {
  return leftover.path ?? leftover.name
}

/** The row's second line; a size that could not be measured is left out rather than guessed. */
export function leftoverDetail(leftover: LeftoverWorktree): string {
  const parts = [leftover.kind === 'folder' ? 'Worktree folder' : 'Branch', leftover.projectName]
  if (leftover.sizeBytes !== null) parts.push(formatByteSize(leftover.sizeBytes))
  return parts.join(' · ')
}

export type LeftoverWorkMarker = 'uncommitted' | 'unpushed'

const MARKER_TEXT: Record<LeftoverWorkMarker, string> = {
  uncommitted: 'Has uncommitted changes',
  unpushed: 'Has commits that were not pushed'
}

/** The work Remove would lose, in the order the Delete dialog lists it. */
export function leftoverMarkers(leftover: LeftoverWorktree): { marker: LeftoverWorkMarker; text: string }[] {
  const markers: LeftoverWorkMarker[] = []
  if (leftover.hasUncommittedWork) markers.push('uncommitted')
  if (leftover.hasUnpushedWork) markers.push('unpushed')
  return markers.map((marker) => ({ marker, text: MARKER_TEXT[marker] }))
}

/** Same wording as the Session Delete dialog; the scan reports whether work exists, not how much. */
export function removeConfirmCopy(leftover: LeftoverWorktree): { title: string; description: string; losses: string[] } {
  const noun = leftover.kind === 'folder' ? 'worktree folder' : 'branch'
  const base = `No Session uses this ${noun}, so Remove deletes it${leftover.kind === 'folder' ? ' and its git entry' : ''}.`
  const losses: string[] = []
  if (leftover.hasUncommittedWork) losses.push('Uncommitted files will be lost')
  if (leftover.hasUnpushedWork) losses.push('Commits not pushed will be lost')
  return {
    title: `Remove ${noun} ${leftover.name}?`,
    description: losses.length > 0 ? base : `${base} Nothing uncommitted or unpushed was found.`,
    losses
  }
}

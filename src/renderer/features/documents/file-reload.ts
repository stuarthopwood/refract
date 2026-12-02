import type { GitChangesSnapshot } from '../../../shared/model'
import { entrySignature, findLiveEntry } from '../right-pane/git-changes/git-diff-state'
import { GROUP_ORDER } from '../right-pane/git-changes/focus'

const snapshotStamps = new WeakMap<GitChangesSnapshot, number>()
let nextStamp = 0

/** A number that is the same for one snapshot object and different for every other one. */
function stampOf(snapshot: GitChangesSnapshot): number {
  let stamp = snapshotStamps.get(snapshot)
  if (stamp === undefined) {
    stamp = ++nextStamp
    snapshotStamps.set(snapshot, stamp)
  }
  return stamp
}

/**
 * Changes whenever the Session's git snapshot says this file changed, so an open file tab reloads. Empty for a file in no group,
 * so the snapshot arriving for an untouched file does not trigger a second read. The entry only holds the mark and the add/delete
 * counts, so an edit with the counts of the last one reads the same: a dirty tab, whose disk-change bar depends on seeing it, also
 * changes with every snapshot that arrives.
 */
export function fileChangeSignature(snapshot: GitChangesSnapshot | null | undefined, path: string, dirty = false): string {
  const entries = GROUP_ORDER.map((group) => {
    const entry = findLiveEntry(snapshot, group, path)
    return entry ? `${group}:${entrySignature(entry)}` : ''
  }).join('|')
  return dirty ? `${entries}#${snapshot ? stampOf(snapshot) : 'none'}` : entries
}

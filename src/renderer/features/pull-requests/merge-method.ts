import type { MergeMethod } from '../../../shared/github'

/**
 * The method the Merge dialog starts on (FR-262): GitHub's default for the viewer when this repository
 * allows it, else squash when allowed, else the first allowed method (the fixed merge/squash/rebase order from main).
 */
export function initialMergeMethod(allowed: MergeMethod[], viewerDefault: MergeMethod | null): MergeMethod {
  if (viewerDefault !== null && allowed.includes(viewerDefault)) return viewerDefault
  if (allowed.includes('squash')) return 'squash'
  return allowed[0] ?? 'merge'
}

/**
 * The method the dialog opens on: the one chosen in the merge card's menu when the repository allows
 * it, otherwise `initialMergeMethod`, so the card and the dialog never disagree.
 */
export function openingMergeMethod(allowed: MergeMethod[], viewerDefault: MergeMethod | null, chosen: MergeMethod | null | undefined): MergeMethod {
  if (chosen && allowed.includes(chosen)) return chosen
  return initialMergeMethod(allowed, viewerDefault)
}

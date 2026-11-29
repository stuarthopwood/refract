import type { MergeMethod } from '../../../shared/github'

/**
 * The method the Merge dialog starts on: GitHub's default for the viewer when this repository allows
 * it, otherwise the first allowed method (the fixed merge/squash/rebase order from main).
 */
export function initialMergeMethod(allowed: MergeMethod[], viewerDefault: MergeMethod | null): MergeMethod {
  if (viewerDefault !== null && allowed.includes(viewerDefault)) return viewerDefault
  return allowed[0] ?? 'merge'
}

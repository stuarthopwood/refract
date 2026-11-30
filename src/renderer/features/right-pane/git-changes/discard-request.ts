export type DiscardGroup = 'changes' | 'staged' | 'untracked'

export interface DiscardPart {
  group: DiscardGroup
  paths: readonly string[]
}

export interface DiscardRequest extends DiscardPart {
  /** Further groups discarded under the same confirmation: an Explorer folder can hold files from several groups. */
  rest?: readonly DiscardPart[]
}

export const discardParts = (request: DiscardRequest): DiscardPart[] => [
  { group: request.group, paths: request.paths },
  ...(request.rest ?? [])
]

export const discardCount = (request: DiscardRequest): number => discardParts(request).reduce((sum, part) => sum + part.paths.length, 0)

/** Back to one request; `parts` is never empty here because the caller only keeps parts that have not run. */
export function requestFromParts(parts: readonly DiscardPart[]): DiscardRequest {
  const [first, ...rest] = parts
  return { group: first!.group, paths: first!.paths, rest }
}

const fileNoun = (count: number): string => (count === 1 ? 'file' : 'files')

const GROUP_ADJECTIVE: Record<DiscardGroup, string> = { changes: 'edited', staged: 'staged', untracked: 'untracked' }

/** Says which part failed and what had already been discarded, since a multi-part discard is not all-or-nothing. */
export function discardFailureMessage(parts: readonly DiscardPart[], failedIndex: number, reason: string): string {
  const failed = parts[failedIndex]!
  const done = parts.slice(0, failedIndex).reduce((sum, part) => sum + part.paths.length, 0)
  if (parts.length === 1) return `Couldn't discard: ${reason}`
  const which = `the ${failed.paths.length} ${GROUP_ADJECTIVE[failed.group]} ${fileNoun(failed.paths.length)}`
  return done > 0 ? `Discarded ${done} ${fileNoun(done)}, but couldn't discard ${which}: ${reason}` : `Couldn't discard ${which}: ${reason}`
}

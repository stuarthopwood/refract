/** The row kinds Find reads, in the order the results list names them. */
export type FindKind = 'user' | 'agent' | 'tool' | 'notice' | 'ask' | 'subagents'

export const FIND_KIND_LABEL: Record<FindKind, string> = {
  user: 'You',
  agent: 'Agent',
  tool: 'Tool',
  notice: 'Notice',
  ask: 'Ask',
  subagents: 'Subagents'
}

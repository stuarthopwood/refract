import { CircleCheckIcon, CircleDotIcon, CircleHelpIcon, type LucideIcon } from 'lucide-react'
import type { TouchedRef } from '../../../../shared/model'

/** The one issue-state icon choice; the pill, the hover card header and the pickers all take it from here (#2469). */
export function issueStateIcon(state: TouchedRef['state']): LucideIcon {
  return state === 'closed' ? CircleCheckIcon : state === 'unknown' ? CircleHelpIcon : CircleDotIcon
}

/** State icon for an issue; a superset state type so linked issues and touched refs share it. */
export function IssueIcon({ state }: { state: TouchedRef['state'] }) {
  const Icon = issueStateIcon(state)
  return <Icon aria-hidden className="size-4" />
}

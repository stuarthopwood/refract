import * as React from 'react'
import { SessionRefText } from '@/components/SessionRefText'
import { extractTaskGoalPreview } from './stageMeta'

/** The task's goal preview, clamped to 3 lines; the task is untrusted agent text, so it is plain apart from item references (#1077, #1864). */
export function SubagentGoalPreview({ task, sessionId = null }: { task: string; sessionId?: string | null }) {
  const goalPreview = React.useMemo(() => extractTaskGoalPreview(task), [task])
  if (goalPreview == null) return null
  return (
    <p className="line-clamp-3 text-xs whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">
      <SessionRefText text={goalPreview} sessionId={sessionId} />
    </p>
  )
}

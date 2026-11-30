import { ApprovalModePill } from './ApprovalModePill'
import { GoalPrewalkMenu } from './GoalPrewalkMenu'
import { WorkingModeMenu } from './WorkingModeMenu'

/** The composer's per-Session mode controls: working mode, Goal and Prewalk, then the app-wide Approval mode. */
export function ComposerModePills({ sessionId }: { sessionId: string }) {
  return (
    <>
      <WorkingModeMenu sessionId={sessionId} />
      <GoalPrewalkMenu sessionId={sessionId} />
      <ApprovalModePill sessionId={sessionId} />
    </>
  )
}

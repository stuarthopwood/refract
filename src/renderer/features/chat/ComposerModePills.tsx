import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ApprovalModePill, useApprovalControl } from './ApprovalModePill'
import { composerControlVisibility, pillVisibilityAnnouncement, type PillPresence } from './composerControls.model'
import { focusComposerTarget } from './composerFocus'
import { GoalObjectiveDialog } from './GoalObjectiveDialog'
import { GoalPrewalkMenuView, chooseGoalPrewalk, useGoalEnded, useGoalPrewalkContext } from './GoalPrewalkMenu'
import { currentChoice, goalPrewalkTriggerLabel } from './GoalPrewalkMenu.model'
import { WorkingModeMenu } from './WorkingModeMenu'

/** Wraps a conditional pill so that when it unmounts holding focus, focus moves to the merged mode pill or the composer instead of falling to the page. */
function ReturnFocusOnHide({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    // Runs before the node is removed, so `activeElement` is still inside it. A pane that goes with the pill keeps the focus it had.
    return () => {
      if (!el?.contains(document.activeElement)) return
      const root = el.closest('[data-session-pane]') ?? el.parentElement
      queueMicrotask(() => {
        if (root?.isConnected) focusComposerTarget(root)
      })
    }
  }, [])
  return (
    <span ref={ref} className="contents">
      {children}
    </span>
  )
}

/** Says, politely, when a conditional pill appears or hides; the message stays until the next change. */
function usePillAnnouncement(presence: PillPresence, liveGoal: boolean, text: { approval: string; goal: string }): string {
  const [before, setBefore] = useState({ ...presence, liveGoal })
  const [message, setMessage] = useState('')
  if (before.approval !== presence.approval || before.goal !== presence.goal) {
    setBefore({ ...presence, liveGoal })
    // A goal that was live and is gone is an ending, not a plain hide.
    setMessage(pillVisibilityAnnouncement(before, presence, { ...text, goalEnded: before.liveGoal && !liveGoal }))
  } else if (before.liveGoal !== liveGoal) {
    setBefore({ ...presence, liveGoal })
  }
  return message
}

/**
 * The composer's per-Session mode controls: the working mode, plus an Approval pill and a Goal / Prewalk pill that show only when they apply.
 * Always mounted, so it owns the goal objective dialog and the announcements that must outlive a hidden pill.
 */
export function ComposerModePills({ sessionId }: { sessionId: string }) {
  const approval = useApprovalControl(sessionId)
  const { ctx, workingMode } = useGoalPrewalkContext(sessionId)
  const goalEnded = useGoalEnded(ctx.goal !== null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const visibility = composerControlVisibility({ workingMode, approvalChanged: approval.changed, goalChoice: currentChoice(ctx) })
  const message = usePillAnnouncement({ approval: visibility.approvalPill, goal: visibility.goalPill }, ctx.goal !== null, {
    approval: approval.items.find((item) => item.value === approval.value)?.label ?? approval.value,
    goal: goalPrewalkTriggerLabel(ctx) ?? ''
  })

  return (
    <>
      <WorkingModeMenu sessionId={sessionId} />
      {visibility.goalPill && (
        <ReturnFocusOnHide>
          <GoalPrewalkMenuView
            sessionId={sessionId}
            ctx={ctx}
            goalEnded={goalEnded}
            triggerRef={triggerRef}
            onChoose={(choice) => chooseGoalPrewalk(sessionId, ctx, choice, () => triggerRef.current?.focus())}
          />
        </ReturnFocusOnHide>
      )}
      {visibility.approvalPill && (
        <ReturnFocusOnHide>
          <ApprovalModePill sessionId={sessionId} control={approval} />
        </ReturnFocusOnHide>
      )}
      <span role="status" className="sr-only">
        {message}
      </span>
      <GoalObjectiveDialog sessionId={sessionId} />
    </>
  )
}

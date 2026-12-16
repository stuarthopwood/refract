import { useEffect, useState, type RefObject } from 'react'
import { PauseIcon, PlayIcon, XIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { ModePill, type ModePillSection } from '@/components/ModePill'
import { useSessionsStore } from '@/state'
import { liveGoal, useGoalStore } from '@/state/goal-store'
import { usePrewalkStore } from '@/state/prewalk-store'
import type { WorkingMode } from '../../../shared/workingMode'
import { goalArmingBlockedReason, isHandsOnMode } from './composerControls.model'
import { focusComposerTarget } from './composerFocus'
import { askForGoalObjective } from './goalDialogStore'
import {
  applyChoice,
  currentChoice,
  goalButtonLabel,
  goalButtons,
  goalPrewalkAnnouncement,
  goalPrewalkItems,
  goalPrewalkTriggerLabel,
  runGoalOp,
  type GoalButton,
  type GoalPrewalkChoice,
  type GoalPrewalkContext
} from './GoalPrewalkMenu.model'

const GOAL_ENDED_MS = 4000

const BUTTON_ICONS: Record<GoalButton['op'], typeof PauseIcon> = { pause: PauseIcon, resume: PlayIcon, drop: XIcon }

/**
 * Beside the pill, never inside its trigger: a button in a button is invalid. A blocked one stays focusable so its reason is read.
 * `onExited` runs once OMP accepts the exit: the button unmounts with the goal, so focus must move off it.
 */
export function GoalButtons({ sessionId, ctx, onExited }: { sessionId: string; ctx: GoalPrewalkContext; onExited: () => void }) {
  return goalButtons(ctx).map((button) => {
    const Icon = BUTTON_ICONS[button.op]
    return (
      <IconButton
        key={button.key}
        label={goalButtonLabel(button)}
        aria-disabled={button.blockedReason ? true : undefined}
        onClick={() => {
          if (button.blockedReason) return
          void runGoalOp(sessionId, button.op).then((accepted) => {
            if (accepted && button.op === 'drop') onExited()
          })
        }}
      >
        <Icon aria-hidden className="size-4" />
      </IconButton>
    )
  })
}

/** The Goal / Prewalk pill's body; split from the store reads because a static server render only sees the stores' initial state. */
export function GoalPrewalkMenuView({
  sessionId,
  ctx,
  goalEnded,
  triggerRef,
  onChoose
}: {
  sessionId: string
  ctx: GoalPrewalkContext
  goalEnded: boolean
  triggerRef: RefObject<HTMLButtonElement | null>
  onChoose: (choice: GoalPrewalkChoice) => void
}) {
  return (
    <>
      <ModePill
        scope={sessionId}
        noun="goal and prewalk"
        items={goalPrewalkItems(ctx)}
        value={currentChoice(ctx)}
        triggerLabel={goalPrewalkTriggerLabel(ctx)}
        announcement={goalPrewalkAnnouncement(ctx, goalEnded)}
        triggerRef={triggerRef}
        onSelect={onChoose}
      />
      <GoalButtons sessionId={sessionId} ctx={ctx} onExited={() => focusComposerTarget(triggerRef.current?.closest('[data-session-pane]') ?? null)} />
    </>
  )
}

/** True for a few seconds after the goal goes away, so the status region can say it ended instead of going blank. */
export function useGoalEnded(hasGoal: boolean): boolean {
  const [ended, setEnded] = useState(false)
  const [hadGoal, setHadGoal] = useState(hasGoal)
  if (hadGoal !== hasGoal) {
    setHadGoal(hasGoal)
    setEnded(!hasGoal)
  }
  useEffect(() => {
    if (!ended) return
    const timer = setTimeout(() => setEnded(false), GOAL_ENDED_MS)
    return () => clearTimeout(timer)
  }, [ended])
  return ended
}

/** What OMP last reported for a Session's goal and prewalk, with the working mode's limits on arming them. */
export function useGoalPrewalkContext(sessionId: string): { ctx: GoalPrewalkContext; workingMode: WorkingMode } {
  const session = useSessionsStore((state) => state.sessions.find((candidate) => candidate.id === sessionId))
  const goal = liveGoal(useGoalStore((state) => state.bySession[sessionId]))
  const prewalk = usePrewalkStore((state) => state.bySession[sessionId] ?? 'unknown')
  const workingMode = session?.workingMode ?? 'interactive'
  const ctx: GoalPrewalkContext = {
    goal,
    prewalk,
    plan: workingMode === 'plan',
    stopped: session?.status === 'stopped',
    armingBlockedReason: goalArmingBlockedReason(workingMode)
  }
  return { ctx, workingMode }
}

/** The one handler behind the pill and the menu section. `returnFocus` is where the objective dialog hands focus back on close. */
export function chooseGoalPrewalk(sessionId: string, ctx: GoalPrewalkContext, choice: GoalPrewalkChoice, returnFocus?: () => void): void {
  applyChoice(sessionId, choice, ctx, () => askForGoalObjective(sessionId, returnFocus))
}

/** The Goal / Prewalk section of the merged mode menu, or null where Goal and Prewalk have no home (Director, Away). Shares its items and handler with the standalone pill. */
export function useGoalPrewalkSection(sessionId: string): ModePillSection | null {
  const { ctx, workingMode } = useGoalPrewalkContext(sessionId)
  if (!isHandsOnMode(workingMode)) return null
  return {
    label: 'Goal / Prewalk',
    items: goalPrewalkItems(ctx),
    value: currentChoice(ctx),
    onSelect: (choice: GoalPrewalkChoice) => chooseGoalPrewalk(sessionId, ctx, choice)
  }
}
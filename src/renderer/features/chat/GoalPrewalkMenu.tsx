import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { PauseIcon, PlayIcon, XIcon } from 'lucide-react'
import { FieldLabel } from '@/components/FieldLabel'
import { IconButton } from '@/components/IconButton'
import { ModePill } from '@/components/ModePill'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useSessionsStore } from '@/state'
import { liveGoal, useGoalStore } from '@/state/goal-store'
import { usePrewalkStore } from '@/state/prewalk-store'
import {
  applyChoice,
  createGoal,
  currentChoice,
  goalButtonLabel,
  goalButtons,
  goalFormState,
  goalPrewalkAnnouncement,
  goalPrewalkItems,
  goalPrewalkTriggerLabel,
  runGoalOp,
  type GoalButton,
  type GoalPrewalkChoice,
  type GoalPrewalkContext
} from './GoalPrewalkMenu.model'

const GOAL_ENDED_MS = 4000

function GoalObjectiveDialog({
  sessionId,
  open,
  returnFocusTo,
  onOpenChange
}: {
  sessionId: string
  open: boolean
  returnFocusTo: RefObject<HTMLButtonElement | null>
  onOpenChange: (open: boolean) => void
}) {
  const [objective, setObjective] = useState('')
  const [budget, setBudget] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const form = goalFormState(objective, budget)

  function handleOpenChange(next: boolean): void {
    onOpenChange(next)
    if (!next) {
      setObjective('')
      setBudget('')
    }
  }
  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!form.create) return
    setSubmitting(true)
    const created = await createGoal(sessionId, form.create.objective, form.create.tokenBudget)
    setSubmitting(false)
    if (created) handleOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        // The menu item that opened this dialog has unmounted, so Radix has nothing to return focus to.
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          returnFocusTo.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>Set a goal</DialogTitle>
          <DialogDescription>The agent keeps working across turns until the objective is met.</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={(event) => void handleSubmit(event)}>
          <div className="flex flex-col gap-2">
            <FieldLabel htmlFor="goal-objective">Objective</FieldLabel>
            <Textarea id="goal-objective" autoFocus value={objective} onChange={(event) => setObjective(event.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <FieldLabel htmlFor="goal-token-budget">Token budget (optional)</FieldLabel>
            <Input
              id="goal-token-budget"
              inputMode="numeric"
              value={budget}
              onChange={(event) => setBudget(event.target.value)}
              aria-invalid={!form.budgetValid}
              aria-describedby="goal-token-budget-hint"
            />
            <p id="goal-token-budget-hint" aria-live="polite" className="text-xs text-muted-foreground">
              {form.budgetValid ? 'Leave blank for no limit.' : 'Enter a whole number of tokens above zero, or leave blank.'}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!form.create || submitting}>
              {submitting ? 'Starting…' : 'Start goal'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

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
      <GoalButtons sessionId={sessionId} ctx={ctx} onExited={() => triggerRef.current?.focus()} />
    </>
  )
}

/** True for a few seconds after the goal goes away, so the status region can say it ended instead of going blank. */
function useGoalEnded(hasGoal: boolean): boolean {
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

/** Per-Session Goal and Prewalk picker. What it shows is what OMP last reported through the goal and prewalk stores. */
export function GoalPrewalkMenu({ sessionId }: { sessionId: string }) {
  const session = useSessionsStore((state) => state.sessions.find((candidate) => candidate.id === sessionId))
  const goal = liveGoal(useGoalStore((state) => state.bySession[sessionId]))
  const prewalk = usePrewalkStore((state) => state.bySession[sessionId] ?? 'unknown')
  const [asking, setAsking] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const goalEnded = useGoalEnded(goal !== null)
  const ctx: GoalPrewalkContext = { goal, prewalk, plan: session?.workingMode === 'plan', stopped: session?.status === 'stopped' }

  return (
    <>
      <GoalPrewalkMenuView
        sessionId={sessionId}
        ctx={ctx}
        goalEnded={goalEnded}
        triggerRef={triggerRef}
        onChoose={(choice) => applyChoice(sessionId, choice, ctx, () => setAsking(true))}
      />
      <GoalObjectiveDialog sessionId={sessionId} open={asking} returnFocusTo={triggerRef} onOpenChange={setAsking} />
    </>
  )
}

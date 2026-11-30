import { useState, type FormEvent } from 'react'
import { PauseIcon, PlayIcon, XIcon } from 'lucide-react'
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
  goalPrewalkAnnouncement,
  goalPrewalkItems,
  goalPrewalkTriggerLabel,
  parseTokenBudget,
  runGoalOp,
  type GoalButton,
  type GoalPrewalkChoice,
  type GoalPrewalkContext
} from './GoalPrewalkMenu.model'

function GoalObjectiveDialog({ sessionId, open, onOpenChange }: { sessionId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [objective, setObjective] = useState('')
  const [budget, setBudget] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const parsedBudget = parseTokenBudget(budget)

  function handleOpenChange(next: boolean): void {
    onOpenChange(next)
    if (!next) {
      setObjective('')
      setBudget('')
    }
  }
  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const text = objective.trim()
    if (!text || !parsedBudget.ok) return
    setSubmitting(true)
    const created = await createGoal(sessionId, text, parsedBudget.value)
    setSubmitting(false)
    if (created) handleOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Set a goal</DialogTitle>
          <DialogDescription>The agent keeps working across turns until the objective is met.</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={(event) => void handleSubmit(event)}>
          <div className="flex flex-col gap-2">
            <label htmlFor="goal-objective" className="text-sm">
              Objective
            </label>
            <Textarea id="goal-objective" autoFocus value={objective} onChange={(event) => setObjective(event.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="goal-token-budget" className="text-sm">
              Token budget (optional)
            </label>
            <Input
              id="goal-token-budget"
              inputMode="numeric"
              value={budget}
              onChange={(event) => setBudget(event.target.value)}
              aria-invalid={!parsedBudget.ok}
              aria-describedby="goal-token-budget-hint"
            />
            <p id="goal-token-budget-hint" className="text-xs text-muted-foreground">
              {parsedBudget.ok ? 'Leave blank for no limit.' : 'Enter a whole number of tokens above zero, or leave blank.'}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!objective.trim() || !parsedBudget.ok || submitting}>
              {submitting ? 'Starting…' : 'Start goal'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const BUTTON_ICONS: Record<GoalButton['op'], typeof PauseIcon> = { pause: PauseIcon, resume: PlayIcon, drop: XIcon }

/** Beside the pill, never inside its trigger: a button in a button is invalid. A blocked one stays focusable so its reason is read. */
export function GoalButtons({ sessionId, ctx }: { sessionId: string; ctx: GoalPrewalkContext }) {
  return goalButtons(ctx).map((button) => {
    const Icon = BUTTON_ICONS[button.op]
    return (
      <IconButton
        key={button.key}
        label={goalButtonLabel(button)}
        aria-disabled={button.blockedReason ? true : undefined}
        onClick={() => {
          if (!button.blockedReason) void runGoalOp(sessionId, button.op)
        }}
      >
        <Icon aria-hidden className="size-4" />
      </IconButton>
    )
  })
}

/** The Goal / Prewalk pill's body; split from the store reads because a static server render only sees the stores' initial state. */
export function GoalPrewalkMenuView({ sessionId, ctx, onChoose }: { sessionId: string; ctx: GoalPrewalkContext; onChoose: (choice: GoalPrewalkChoice) => void }) {
  return (
    <>
      <ModePill
        scope={sessionId}
        noun="goal and prewalk"
        items={goalPrewalkItems(ctx)}
        value={currentChoice(ctx)}
        triggerLabel={goalPrewalkTriggerLabel(ctx)}
        announcement={goalPrewalkAnnouncement(ctx)}
        onSelect={onChoose}
      />
      <GoalButtons sessionId={sessionId} ctx={ctx} />
    </>
  )
}

/** Per-Session Goal and Prewalk picker. What it shows is what OMP last reported through the goal and prewalk stores. */
export function GoalPrewalkMenu({ sessionId }: { sessionId: string }) {
  const session = useSessionsStore((state) => state.sessions.find((candidate) => candidate.id === sessionId))
  const goal = liveGoal(useGoalStore((state) => state.bySession[sessionId]))
  const prewalk = usePrewalkStore((state) => state.bySession[sessionId] ?? 'unknown')
  const [asking, setAsking] = useState(false)
  const ctx: GoalPrewalkContext = { goal, prewalk, plan: session?.workingMode === 'plan', stopped: session?.status === 'stopped' }

  return (
    <>
      <GoalPrewalkMenuView sessionId={sessionId} ctx={ctx} onChoose={(choice) => applyChoice(sessionId, choice, ctx, () => setAsking(true))} />
      <GoalObjectiveDialog sessionId={sessionId} open={asking} onOpenChange={setAsking} />
    </>
  )
}

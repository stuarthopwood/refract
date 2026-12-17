import { useState, type FormEvent } from 'react'
import { FieldLabel } from '@/components/FieldLabel'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { focusSessionComposer } from './composerFocus'
import { goalFormState, createGoal } from './GoalPrewalkMenu.model'
import { useGoalDialogStore } from './goalDialogStore'

/** The "Set a goal" dialog for one Session; open state comes from `useGoalDialogStore`, so any menu can ask for it. */
export function GoalObjectiveDialog({ sessionId }: { sessionId: string }) {
  const open = useGoalDialogStore((state) => state.askingSessionId === sessionId)
  const [objective, setObjective] = useState('')
  const [budget, setBudget] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const form = goalFormState(objective, budget)

  function handleOpenChange(next: boolean): void {
    if (next) return
    useGoalDialogStore.getState().close()
    setObjective('')
    setBudget('')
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
          const back = useGoalDialogStore.getState().returnFocus
          if (back) back()
          else focusSessionComposer(sessionId)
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

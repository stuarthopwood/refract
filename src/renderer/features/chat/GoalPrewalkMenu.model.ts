import { BanIcon, FootprintsIcon, TargetIcon } from 'lucide-react'
import type { ModePillItem } from '@/components/ModePill'
import { setPrewalk } from '@/features/sessions/prewalkActions'
import { notify } from '@/state'
import type { PrewalkState } from '@/state/prewalk-store'
import { GOAL_PLAN_REFUSAL, type GoalView } from '../../../shared/ipc-goal'

/** The pill is single-choice (spec 142): what it shows is what OMP last reported, never what was clicked. */
export type GoalPrewalkChoice = 'none' | 'goal' | 'prewalk'

export interface GoalPrewalkContext {
  /** OMP's live goal (`liveGoal`), or null. */
  goal: GoalView | null
  prewalk: PrewalkState
  plan: boolean
  /** No OMP process to talk to; the pill keeps the last known state and its actions wait for a start. */
  stopped: boolean
  /** Why Goal and Prewalk cannot be armed in this working mode (Director, Away); a live goal's own controls stay usable. */
  armingBlockedReason?: string
}

export type GoalOp = 'pause' | 'resume' | 'drop'

export const GOAL_STOPPED_REASON = 'Start the agent to use Goal and Prewalk.'
export const PREWALK_BLOCKED_BY_GOAL_REASON = 'Exit the goal to arm Prewalk.'

/** A goal outranks Prewalk: they coexist in OMP, but the pill has one slot. */
export function currentChoice({ goal, prewalk }: GoalPrewalkContext): GoalPrewalkChoice {
  if (goal) return 'goal'
  return prewalk === 'armed' ? 'prewalk' : 'none'
}

export function goalPrewalkItems(ctx: GoalPrewalkContext): ModePillItem<GoalPrewalkChoice>[] {
  const goalReason = ctx.armingBlockedReason ?? (ctx.plan ? GOAL_PLAN_REFUSAL : ctx.stopped ? GOAL_STOPPED_REASON : undefined)
  const prewalkReason = ctx.armingBlockedReason ?? (ctx.stopped ? GOAL_STOPPED_REASON : ctx.goal ? PREWALK_BLOCKED_BY_GOAL_REASON : undefined)
  return [
    { value: 'none', label: 'None', hint: 'No goal and no prewalk.', icon: BanIcon },
    {
      value: 'goal',
      label: 'Goal',
      hint: 'Keeps working across turns until the objective is met.',
      icon: TargetIcon,
      disabled: goalReason !== undefined,
      disabledReason: goalReason
    },
    {
      value: 'prewalk',
      label: 'Prewalk',
      hint: 'Hands off to a cheaper model at the first edit.',
      icon: FootprintsIcon,
      disabled: prewalkReason !== undefined,
      disabledReason: prewalkReason
    }
  ]
}

/** The trigger text when the state is richer than the item name; the full text is also the tooltip and accessible name. */
export function goalPrewalkTriggerLabel({ goal, prewalk }: GoalPrewalkContext): string | undefined {
  if (goal) return `Goal${goal.status === 'paused' ? ' (paused)' : ''}: ${goal.objective}`
  return prewalk === 'armed' ? 'Prewalk armed' : undefined
}

export const GOAL_ENDED_ANNOUNCEMENT = 'Goal ended'

/** What the `role="status"` region says: the state text, "Goal ended" while that is fresh, otherwise nothing. */
export function goalPrewalkAnnouncement(ctx: GoalPrewalkContext, goalEnded = false): string {
  return goalPrewalkTriggerLabel(ctx) ?? (goalEnded ? GOAL_ENDED_ANNOUNCEMENT : '')
}

export interface GoalButton {
  key: 'toggle' | 'exit'
  op: GoalOp
  label: string
  /** Why the button does nothing right now; it stays focusable so the reason is read. */
  blockedReason?: string
}

/** The pause or resume button and the exit button shown beside the pill while a goal exists. */
export function goalButtons(ctx: GoalPrewalkContext): GoalButton[] {
  const { goal } = ctx
  if (!goal) return []
  const paused = goal.status === 'paused'
  const toggleReason = ctx.stopped ? GOAL_STOPPED_REASON : paused && ctx.plan ? GOAL_PLAN_REFUSAL : undefined
  return [
    { key: 'toggle', op: paused ? 'resume' : 'pause', label: paused ? 'Resume goal' : 'Pause goal', blockedReason: toggleReason },
    { key: 'exit', op: 'drop', label: 'Exit goal', blockedReason: ctx.stopped ? GOAL_STOPPED_REASON : undefined }
  ]
}

/** The accessible name and tooltip of a button: its action, plus why it is blocked when it is. */
export function goalButtonLabel(button: GoalButton): string {
  return button.blockedReason ? `${button.label}. ${button.blockedReason}` : button.label
}

export type TokenBudgetInput = { ok: true; value: number | undefined } | { ok: false }

/** The optional budget field: blank means none; anything else must be a positive whole number of tokens. */
export function parseTokenBudget(raw: string): TokenBudgetInput {
  const text = raw.trim()
  if (text === '') return { ok: true, value: undefined }
  if (!/^\d+$/.test(text)) return { ok: false }
  const value = Number(text)
  return Number.isSafeInteger(value) && value > 0 ? { ok: true, value } : { ok: false }
}

export interface GoalFormState {
  /** False while the budget field holds something other than blank or a positive whole number. */
  budgetValid: boolean
  /** The `goal.create` arguments, or null while the dialog cannot be submitted: an empty objective or an invalid budget. */
  create: { objective: string; tokenBudget: number | undefined } | null
}

/** The objective dialog's one submit rule, shared by the disabled state and the submit handler. */
export function goalFormState(objective: string, budgetRaw: string): GoalFormState {
  const budget = parseTokenBudget(budgetRaw)
  const text = objective.trim()
  return { budgetValid: budget.ok, create: text && budget.ok ? { objective: text, tokenBudget: budget.value } : null }
}

/** `success:false` replies arrive as an error Result; their text is the notice. True when OMP accepted the op; the pill itself only follows OMP's update. */
export async function runGoalOp(sessionId: string, op: GoalOp): Promise<boolean> {
  const result = await window.refract.goal[op](sessionId)
  if (!result.ok) notify(result.error)
  return result.ok
}

/** True when OMP accepted the goal; on false the notice is already shown. */
export async function createGoal(sessionId: string, objective: string, tokenBudget?: number): Promise<boolean> {
  const result = await window.refract.goal.create(sessionId, objective, tokenBudget)
  if (!result.ok) notify(result.error)
  return result.ok
}

/** Carries out a pill choice. Goal only asks for the objective; the goal itself is created by the dialog. */
export function applyChoice(sessionId: string, choice: GoalPrewalkChoice, ctx: GoalPrewalkContext, askObjective: () => void): void {
  if (choice === 'goal') {
    if (!ctx.goal) askObjective()
    return
  }
  if (choice === 'prewalk') {
    if (ctx.prewalk !== 'armed') void setPrewalk(sessionId, true)
    return
  }
  if (ctx.goal) void runGoalOp(sessionId, 'drop')
  if (ctx.prewalk === 'armed') void setPrewalk(sessionId, false)
}

// What the suggested-prewalk question does (#2563, FR-601, FR-602). The row component only renders; the policy is here.
import { notify, useDraftStore } from '@/state'
import { usePrewalkStore } from '@/state/prewalk-store'
import type { TranscriptItem } from '../../../shared/model'
import { setPrewalk } from '../sessions/prewalkActions'
import { GOAL_STOPPED_REASON, PREWALK_BLOCKED_BY_GOAL_REASON } from './GoalPrewalkMenu.model'
import { precedingUser, resendableText } from './resendablePrompt'
import { restoreQueuedMessages } from './restoreQueue'

export const TURN_FINISHED_REASON = 'That turn has already finished.'
export const REATTACH_REASON = 'Re-attach and resend from the composer.'

export interface SuggestAskContext {
  /** No running OMP process for the Session. */
  stopped: boolean
  /** A live Goal exists. */
  goal: boolean
  /** The Session status is `working`. */
  working: boolean
  items: readonly TranscriptItem[]
  /** Index of the notice item the question belongs to. */
  index: number
}

/** The first reason the question cannot run, in the order of FR-602, or undefined when it can. */
export function suggestAskDisabledReason({ stopped, goal, working, items, index }: SuggestAskContext): string | undefined {
  if (stopped) return GOAL_STOPPED_REASON
  if (goal) return PREWALK_BLOCKED_BY_GOAL_REASON
  if (!working || items.slice(index + 1).some((item) => item.kind === 'user')) return TURN_FINISHED_REASON
  const prompt = precedingUser(items, index)
  return prompt && resendableText(prompt) !== null ? undefined : REATTACH_REASON
}

/** The prompt the notice answers, when it can be resent unchanged. */
export function resendablePrompt(items: readonly TranscriptItem[], index: number): string | null {
  const prompt = precedingUser(items, index)
  return prompt ? resendableText(prompt) : null
}

export interface PlanFirstSteps {
  stop(): Promise<boolean>
  /** Skipped when Prewalk is already armed. */
  arm(): Promise<boolean>
  send(): Promise<boolean>
  /** Puts the prompt back in the composer draft after the turn was stopped. */
  restorePrompt(): void
}

/** Stop, arm, resend, in that order; a failing step ends the run. `onStopped` fires once the stop has succeeded. Resolves true when the prompt was resent. */
export async function runPlanFirst(steps: PlanFirstSteps, alreadyArmed: boolean, onStopped: () => void): Promise<boolean> {
  if (!(await steps.stop())) return false
  onStopped()
  if (!alreadyArmed && !(await steps.arm())) {
    steps.restorePrompt()
    return false
  }
  if (!(await steps.send())) {
    steps.restorePrompt()
    return false
  }
  return true
}

/** The Yes path: interrupt the turn as Stop does, arm Prewalk like the pill, resend `prompt` unchanged. Never moves focus. */
export function planFirst(sessionId: string, prompt: string, onStopped: () => void): Promise<boolean> {
  return runPlanFirst(
    {
      async stop() {
        const result = await window.refract.chat.stop(sessionId)
        if (!result.ok) {
          notify(result.error, sessionId)
          return false
        }
        restoreQueuedMessages(sessionId, result.value)
        return true
      },
      arm: () => setPrewalk(sessionId, true),
      async send() {
        const result = await window.refract.chat.send(sessionId, prompt)
        if (!result.ok) notify(result.error, sessionId)
        return result.ok
      },
      restorePrompt() {
        const store = useDraftStore.getState()
        const existing = store.bySession[sessionId]?.text ?? ''
        store.setText(sessionId, [existing.trimEnd(), prompt].filter((part) => part !== '').join('\n\n'))
      }
    },
    usePrewalkStore.getState().bySession[sessionId] === 'armed',
    onStopped
  )
}

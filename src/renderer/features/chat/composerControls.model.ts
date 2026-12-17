import type { ApprovalMode } from '../../../shared/model'
import type { WorkingMode } from '../../../shared/workingMode'
import type { GoalPrewalkChoice } from './GoalPrewalkMenu.model'

/** The Approval mode a fresh install starts in; a pill that shows it would only repeat the default. */
export const DEFAULT_APPROVAL_MODE: ApprovalMode = 'ask'

/** Director and Away run unattended, so Approval and Goal / Prewalk have no home in their menus. */
const HANDS_ON_MODES: readonly WorkingMode[] = ['interactive', 'plan', 'grill']

const UNATTENDED_LABELS: Partial<Record<WorkingMode, string>> = { director: 'Director', away: 'Away' }

export interface ComposerControlInput {
  workingMode: WorkingMode
  /** The Approval mode is not the default: the launched or the pending mode differs from `ask`. */
  approvalChanged: boolean
  /** What the Goal / Prewalk pill would show: `goal` for a live goal, `prewalk` while armed. */
  goalChoice: GoalPrewalkChoice
}

export interface ComposerControlVisibility {
  /** Standalone Approval pill. */
  approvalPill: boolean
  /** Standalone Goal / Prewalk pill; stays for a live goal in every mode so Pause, Resume and Exit stay reachable. */
  goalPill: boolean
  /** Approval section in the merged mode menu. */
  approvalSection: boolean
  /** Goal / Prewalk section in the merged mode menu. */
  goalSection: boolean
}

/** True while Approval and Goal / Prewalk can be set: Interactive, Plan and Grill. */
export function isHandsOnMode(mode: WorkingMode): boolean {
  return HANDS_ON_MODES.includes(mode)
}

/** The launched or queued Approval mode is something other than the default. */
export function approvalChanged(launched: ApprovalMode, pending: ApprovalMode | null): boolean {
  return launched !== DEFAULT_APPROVAL_MODE || (pending !== null && pending !== DEFAULT_APPROVAL_MODE)
}

/** Which conditional controls the composer shows: the standalone pills and the merged-menu sections. */
export function composerControlVisibility({ workingMode, approvalChanged: changed, goalChoice }: ComposerControlInput): ComposerControlVisibility {
  const handsOn = isHandsOnMode(workingMode)
  return { approvalPill: handsOn && changed, goalPill: goalChoice !== 'none', approvalSection: handsOn, goalSection: handsOn }
}

/** Why Goal and Prewalk cannot be armed in this working mode, or undefined when they can. */
export function goalArmingBlockedReason(mode: WorkingMode): string | undefined {
  const label = UNATTENDED_LABELS[mode]
  return label ? `Not available in ${label} mode` : undefined
}

export interface PillPresence {
  approval: boolean
  goal: boolean
}

export interface PillAnnouncementText {
  /** The Approval mode's name, for "pill shown". */
  approval: string
  /** The Goal / Prewalk state, for "pill shown". */
  goal: string
  /** The goal went away just now, so its pill going is a goal ending. */
  goalEnded: boolean
}

/** What the polite status region says when a conditional pill appears or hides; empty when neither changed. */
export function pillVisibilityAnnouncement(before: PillPresence, after: PillPresence, text: PillAnnouncementText): string {
  const parts: string[] = []
  if (after.approval !== before.approval) parts.push(after.approval ? `Approval mode pill shown: ${text.approval}` : 'Approval mode pill hidden')
  if (after.goal !== before.goal) {
    if (after.goal) parts.push(`Goal and prewalk pill shown: ${text.goal}`)
    else parts.push(text.goalEnded ? 'Goal ended' : 'Goal and prewalk pill hidden')
  }
  return parts.join('. ')
}

/** Where focus lands when a focused conditional pill hides: the merged mode pill, else the composer's text field. */
export function findComposerFocusTarget(root: Pick<ParentNode, 'querySelector'>): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-composer-mode-trigger]') ?? root.querySelector<HTMLElement>('[data-composer-input]')
}

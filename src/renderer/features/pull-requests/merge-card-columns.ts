import { CheckCircle2Icon, CircleAlertIcon, CircleDashedIcon, MessageSquareIcon, XCircleIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import type { CheckOutcome, PullRequestDetail, ReviewerVerdictKind } from '../../../shared/github'
import { CHECK_STATE_DISPLAY } from './check-display'

/** One of the card's three summary columns: a state word and a count, never colour alone. */
export interface ColumnSummary {
  id: 'checks' | 'comments' | 'approvals'
  title: string
  state: string
  /** Empty when there is nothing to count. */
  count: string
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  colorClass: string
  /** False when the list would be empty, so the column shows "None" and is not a disclosure. */
  expandable: boolean
}

const SUCCESS = 'text-severity-success'
const WARNING = 'text-severity-warning'
const ERROR = 'text-severity-error'
const MUTED = 'text-muted-foreground'

export const REVIEWER_VERDICT_LABEL: Record<ReviewerVerdictKind, string> = {
  approved: 'Approved',
  'changes-requested': 'Changes requested',
  commented: 'Commented',
  pending: 'Pending'
}

const CHECK_STATE_WORD: Record<PullRequestDetail['checkState'], string> = {
  passed: 'Passed',
  failed: 'Failing',
  pending: 'Running',
  none: 'None'
}

/** Neutral and skipped checks do not hold a merge up, so they count as passing next to the roll-up state. */
const PASSING_OUTCOME: Record<CheckOutcome, boolean> = {
  'action-required': false,
  failing: false,
  pending: false,
  successful: true,
  neutral: true,
  skipped: true
}

export function checksColumn(detail: Pick<PullRequestDetail, 'checks' | 'checkState'>): ColumnSummary {
  const display = CHECK_STATE_DISPLAY[detail.checkState]
  const total = detail.checks.length
  const passing = detail.checks.filter((check) => PASSING_OUTCOME[check.outcome]).length
  return {
    id: 'checks',
    title: 'Checks',
    state: CHECK_STATE_WORD[detail.checkState],
    count: total === 0 ? '' : `${passing} of ${total} passing`,
    icon: display.icon,
    colorClass: display.colorClass,
    expandable: total > 0
  }
}

export function commentsColumn(detail: Pick<PullRequestDetail, 'timeline'>): ColumnSummary {
  const threads = detail.timeline.flatMap((entry) => (entry.kind === 'review-thread' ? [entry.thread] : []))
  if (threads.length === 0) {
    return { id: 'comments', title: 'Comments', state: 'None', count: '', icon: CircleDashedIcon, colorClass: MUTED, expandable: false }
  }
  const unresolved = threads.filter((thread) => !thread.resolved).length
  return {
    id: 'comments',
    title: 'Comments',
    state: unresolved > 0 ? 'Unresolved' : 'Resolved',
    count: `${unresolved} of ${threads.length} unresolved`,
    icon: unresolved > 0 ? MessageSquareIcon : CheckCircle2Icon,
    colorClass: unresolved > 0 ? WARNING : SUCCESS,
    expandable: true
  }
}

const DECISION_DISPLAY: Record<NonNullable<PullRequestDetail['reviewDecision']>, Pick<ColumnSummary, 'state' | 'icon' | 'colorClass'>> = {
  approved: { state: 'Approved', icon: CheckCircle2Icon, colorClass: SUCCESS },
  'changes-requested': { state: 'Changes requested', icon: XCircleIcon, colorClass: ERROR },
  'review-required': { state: 'Review required', icon: CircleAlertIcon, colorClass: WARNING }
}

export function approvalsColumn(detail: Pick<PullRequestDetail, 'reviewDecision' | 'reviewerVerdicts'>): ColumnSummary {
  const reviewers = detail.reviewerVerdicts.length
  const approvals = detail.reviewerVerdicts.filter((entry) => entry.verdict === 'approved').length
  const display = detail.reviewDecision ? DECISION_DISPLAY[detail.reviewDecision] : { state: 'None', icon: CircleDashedIcon, colorClass: MUTED }
  return {
    id: 'approvals',
    title: 'Approvals',
    ...display,
    count: reviewers === 0 ? '' : `${approvals} of ${reviewers} approved`,
    expandable: reviewers > 0
  }
}

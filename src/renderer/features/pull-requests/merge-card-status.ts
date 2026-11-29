import {
  ArrowDownToLineIcon,
  BanIcon,
  CheckCircle2Icon,
  GitPullRequestDraftIcon,
  MessageSquareWarningIcon,
  TriangleAlertIcon,
  XCircleIcon
} from 'lucide-react'
import type { ComponentType } from 'react'
import { Spinner } from '@/components/ui/spinner'
import type { PullRequestDetail } from '../../../shared/github'

export type MergeCardStatusId =
  | 'draft'
  | 'conflicting'
  | 'checks-failing'
  | 'changes-requested'
  | 'review-required'
  | 'behind'
  | 'blocked'
  | 'checking'
  | 'checks-pending'
  | 'ready'

/** The card header: an icon, a headline and a one-line reason, so the status never rests on colour alone. */
export interface MergeCardStatus {
  id: MergeCardStatusId
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  headline: string
  reason: string
  colorClass: string
}

export type MergeCardStatusInput = Pick<
  PullRequestDetail,
  'state' | 'mergeableState' | 'checkState' | 'reviewDecision' | 'behindBase' | 'mergeDisabledReason'
>

const ERROR = 'text-severity-error'
const WARNING = 'text-severity-warning'

/**
 * The card's status, first match wins: draft, conflicting, checks failing, changes requested or review
 * required, behind, blocked by GitHub for another reason, still checking, checks pending, ready.
 * `null` for a merged or closed pull request, which shows no card.
 */
export function mergeCardStatus(detail: MergeCardStatusInput): MergeCardStatus | null {
  if (detail.state === 'merged' || detail.state === 'closed') return null
  if (detail.state === 'draft') {
    return {
      id: 'draft',
      icon: GitPullRequestDraftIcon,
      headline: 'Draft pull request',
      reason: 'Mark it ready for review before it can merge.',
      colorClass: 'text-muted-foreground'
    }
  }
  if (detail.mergeableState === 'conflicting') {
    return {
      id: 'conflicting',
      icon: TriangleAlertIcon,
      headline: 'Merge conflicts',
      reason: 'Resolve the conflicts with the base branch before merging.',
      colorClass: ERROR
    }
  }
  if (detail.checkState === 'failed') {
    return { id: 'checks-failing', icon: XCircleIcon, headline: 'Checks failing', reason: 'One or more checks have failed.', colorClass: ERROR }
  }
  if (detail.reviewDecision === 'changes-requested') {
    return {
      id: 'changes-requested',
      icon: MessageSquareWarningIcon,
      headline: 'Changes requested',
      reason: 'A reviewer has asked for changes.',
      colorClass: ERROR
    }
  }
  if (detail.reviewDecision === 'review-required') {
    return {
      id: 'review-required',
      icon: MessageSquareWarningIcon,
      headline: 'Review required',
      reason: 'An approving review is needed before this can merge.',
      colorClass: WARNING
    }
  }
  if (detail.behindBase) {
    return {
      id: 'behind',
      icon: ArrowDownToLineIcon,
      headline: 'Branch is behind',
      reason: 'Update the branch with the latest changes from the base branch.',
      colorClass: WARNING
    }
  }
  if (detail.mergeDisabledReason !== null) {
    return { id: 'blocked', icon: BanIcon, headline: 'Merging is blocked', reason: detail.mergeDisabledReason, colorClass: ERROR }
  }
  // GitHub reports `unknown` while it computes mergeability; that is not a conflict.
  if (detail.mergeableState === 'unknown') {
    return {
      id: 'checking',
      icon: Spinner,
      headline: 'Still checking',
      reason: 'GitHub is still checking whether this pull request can merge.',
      colorClass: WARNING
    }
  }
  if (detail.checkState === 'pending') {
    return { id: 'checks-pending', icon: Spinner, headline: 'Checks running', reason: 'Waiting for the checks to finish.', colorClass: WARNING }
  }
  return { id: 'ready', icon: CheckCircle2Icon, headline: 'Ready to merge', reason: 'All requirements are met.', colorClass: 'text-severity-success' }
}

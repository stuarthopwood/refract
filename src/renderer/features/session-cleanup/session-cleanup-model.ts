// Pure wording and counting for Session cleanup (#476, FR-274, FR-275, FR-277): the period choices, the
// skip reasons as text, the dialog's counts and the notice a run posts. No React, so it is tested directly.
import { formatByteSize } from '@/lib/formatBytes'
import type { IpcError } from '../../../shared/ipc'
import type { SessionCleanupSettings } from '../../../shared/model'
import type { CleanupPlan, CleanupSkipReason, CleanupSummary } from '../../../shared/session-cleanup'

/** Mirrors the Rust allow-lists (FR-269); main rejects any other value as `invalid-argument`. */
export const ARCHIVE_PERIOD_DAYS: readonly (number | null)[] = [null, 1, 3, 7, 14, 30]
export const DELETE_PERIOD_DAYS: readonly (number | null)[] = [null, 7, 14, 30, 60, 90]

export type CleanupPeriodField = 'archiveAfterDays' | 'deleteAfterDays'

const NEVER_VALUE = 'never'

export function periodLabel(days: number | null): string {
  if (days === null) return 'Never'
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

/** Radix Select forbids an empty value and has no `null`, so Never is a word. */
export function periodToValue(days: number | null): string {
  return days === null ? NEVER_VALUE : String(days)
}

export function valueToPeriod(value: string): number | null {
  return value === NEVER_VALUE ? null : Number(value)
}

/** The whole-row write for changing one select: the other field keeps its stored value. */
export function periodChange(current: Pick<SessionCleanupSettings, CleanupPeriodField>, field: CleanupPeriodField, days: number | null): Pick<SessionCleanupSettings, CleanupPeriodField> {
  return { archiveAfterDays: current.archiveAfterDays, deleteAfterDays: current.deleteAfterDays, [field]: days }
}

export const SKIP_REASON_LABELS: Record<CleanupSkipReason, string> = {
  personal: 'This is the Personal Agent',
  deleting: 'Already being deleted',
  running: 'Running now',
  'needs-you': 'Waiting for you',
  'open-in-pane': 'Open in a pane',
  'has-children': 'Has Child Sessions that are still live',
  'pr-unavailable': 'Could not check its pull request',
  uncommitted: 'Has uncommitted changes',
  unpushed: 'Has unpushed commits',
  holder: 'Its folder is in use by another program',
  failed: 'Cleanup failed'
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

export interface PlanRow {
  id: string
  action: 'archive' | 'delete'
  title: string
  branch: string
  dateLabel: string
}

export type DateFormatter = (iso: string) => string

const defaultDate: DateFormatter = (iso) => new Date(iso).toLocaleDateString()

/** One row per Session to act on: archives first, then the deletions (oldest archive first, as main sent them). */
export function planRows(plan: CleanupPlan, formatDate: DateFormatter = defaultDate): PlanRow[] {
  return [
    ...plan.archive.map((row): PlanRow => ({ id: row.sessionId, action: 'archive', title: row.title, branch: row.branch, dateLabel: `PR #${row.prNumber} merged ${formatDate(row.prMergedAt)}` })),
    ...plan.delete.map((row): PlanRow => ({ id: row.sessionId, action: 'delete', title: row.title, branch: row.branch, dateLabel: `Archived ${formatDate(row.archivedAt)}` }))
  ]
}

/** `sessions.cleanupRun` rejects more than this many ids per list; the rest wait for the next cleanup. */
const RUN_ID_LIMIT = 200

/** `cleanup-running` is shown as the plain sentence it means; any other failure keeps main's own message. */
export function cleanupErrorText(error: IpcError): string {
  return error.code === 'cleanup-running' ? 'A cleanup is already running. Try again when it finishes.' : error.message
}

export interface PlanDescription {
  archive: number
  delete: number
  skipped: number
  /** The ids a confirmed run sends: every listed row that is still ticked. */
  archiveIds: string[]
  deleteIds: string[]
  confirmLabel: string
  /** The `aria-live` text after the listing loads. */
  announcement: string
}

/** Counts are of the ticked rows, so the confirm button always names exactly what it will do. */
export function describePlan(plan: CleanupPlan, unticked: readonly string[] = []): PlanDescription {
  const keep = (id: string): boolean => !unticked.includes(id)
  const archiveIds = plan.archive.map((row) => row.sessionId).filter(keep).slice(0, RUN_ID_LIMIT)
  const deleteIds = plan.delete.map((row) => row.sessionId).filter(keep).slice(0, RUN_ID_LIMIT)
  const archive = archiveIds.length
  const remove = deleteIds.length
  const confirmLabel = archive > 0 && remove > 0 ? `Archive ${archive} and delete ${remove}` : archive > 0 ? `Archive ${archive}` : remove > 0 ? `Delete ${remove}` : 'Nothing selected'
  const listed = plan.archive.length + plan.delete.length
  const parts = [`${plural(plan.archive.length, 'session', 'sessions')} to archive`, `${plural(plan.delete.length, 'session', 'sessions')} to delete`, `${plan.skipped.length} skipped`]
  return {
    archive,
    delete: remove,
    skipped: plan.skipped.length,
    archiveIds,
    deleteIds,
    confirmLabel,
    announcement: listed === 0 && plan.skipped.length === 0 ? 'Nothing to clean up.' : `${parts.join(', ')}.`
  }
}

export function deleteCappedNote(plan: CleanupPlan): string | null {
  if (plan.deleteCapped <= 0) return null
  return `${plural(plan.deleteCapped, 'more archived session is', 'more archived sessions are')} ready to delete. At most 10 are deleted per cleanup, so they wait for the next one.`
}

/** The one quiet notice for a run (FR-275); `null` when there is nothing worth saying. */
export function summaryNotice(summary: CleanupSummary): string | null {
  const parts: string[] = []
  if (summary.archived > 0) {
    parts.push(`Archived ${plural(summary.archived, 'session whose pull request', 'sessions whose pull requests')} merged`)
  }
  if (summary.deleted > 0) {
    const freed = summary.freedBytes === null ? '' : `, freed ${formatByteSize(summary.freedBytes)}`
    parts.push(`Deleted ${plural(summary.deleted, 'archived session', 'archived sessions')}${freed}`)
  }
  if (summary.readyToDelete > 0) {
    parts.push(`${summary.readyToDelete} archived ${summary.readyToDelete === 1 ? 'session is' : 'sessions are'} ready to delete`)
  }
  if (summary.failed.length > 0) {
    parts.push(`${plural(summary.failed.length, 'session', 'sessions')} could not be cleaned up`)
  }
  return parts.length === 0 ? null : parts.join('. ')
}

/** The Settings "Last cleanup" line; space freed is claimed only when it was measured. */
export function lastCleanupLine(summary: CleanupSummary | null, formatWhen: DateFormatter = (iso) => new Date(iso).toLocaleString()): string {
  if (summary === null) return 'Last cleanup: none yet.'
  const parts: string[] = []
  if (summary.archived > 0) parts.push(`archived ${summary.archived}`)
  if (summary.deleted > 0) parts.push(`deleted ${summary.deleted}${summary.freedBytes === null ? '' : `, freed ${formatByteSize(summary.freedBytes)}`}`)
  if (summary.readyToDelete > 0) parts.push(`${summary.readyToDelete} ready to delete`)
  if (summary.skipped.length > 0) parts.push(`${summary.skipped.length} skipped`)
  if (summary.failed.length > 0) parts.push(`${summary.failed.length} failed`)
  return `Last cleanup, ${formatWhen(summary.finishedAt)}: ${parts.length === 0 ? 'nothing to do' : parts.join(', ')}.`
}

/** The skipped and failed Sessions of a run with their reasons, one text line each. */
export function lastCleanupDetails(summary: CleanupSummary | null): string[] {
  if (summary === null) return []
  return [...summary.skipped.map((row) => `${row.title}: ${SKIP_REASON_LABELS[row.reason]}`), ...summary.failed.map((row) => `${row.title}: ${row.message}`)]
}

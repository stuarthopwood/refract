// Settings > Sessions > Session cleanup > Clean up now (#476, FR-274, FR-277, SC-059). The dialog always
// shows the dry-run listing first and sends only the rows left ticked; main re-checks every id.
// `SessionCleanupDialogView` is presentational (tested by walking its element tree); the container owns
// the bridge calls and focus.
import { useCallback, useEffect, useReducer, useRef, type RefObject } from 'react'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { InlineStatus } from '@/components/InlineStatus'
import { RetryButton } from '@/components/RetryButton'
import { SortableTable, type SortableColumn } from '@/components/SortableTable'
import { CHECKBOX_BOX_ONLY_CLASS, CheckboxIndicator, CheckboxItem } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'
import { CLOSED, cleanupDialogReducer, type CleanupDialogState } from './session-cleanup-dialog-state'
import {
  SKIP_REASON_LABELS,
  cleanupErrorText,
  deleteCappedNote,
  describePlan,
  lastCleanupDetails,
  planRows,
  summaryNotice,
  type PlanRow
} from './session-cleanup-model'
import type { CleanupPlan, CleanupSkippedRow } from '../../../shared/session-cleanup'

const NO_SORT = { key: '', dir: 'asc' as const }
const noSortChange = (): void => undefined
const TICK_CLASS = cn(CHECKBOX_BOX_ONLY_CLASS, 'relative after:absolute after:-inset-1 after:content-[""]')

const SKIPPED_COLUMNS: SortableColumn<CleanupSkippedRow>[] = [
  { key: 'title', header: 'Session', render: (row) => row.title },
  { key: 'action', header: 'Would have', render: (row) => (row.action === 'archive' ? 'Archived' : 'Deleted') },
  { key: 'reason', header: 'Why it was skipped', render: (row) => SKIP_REASON_LABELS[row.reason] }
]

function planColumns(unticked: readonly string[], locked: boolean, onToggle: (id: string) => void): SortableColumn<PlanRow>[] {
  return [
    {
      key: 'include',
      header: 'Include',
      render: (row) => (
        <CheckboxItem
          checked={!unticked.includes(row.id)}
          aria-disabled={locked}
          aria-label={`${row.action === 'archive' ? 'Archive' : 'Delete'} ${row.title}`}
          className={TICK_CLASS}
          onCheckedChange={() => !locked && onToggle(row.id)}
        >
          <CheckboxIndicator />
        </CheckboxItem>
      )
    },
    { key: 'action', header: 'Action', render: (row) => (row.action === 'archive' ? 'Archive' : 'Delete') },
    { key: 'title', header: 'Session', render: (row) => row.title },
    { key: 'branch', header: 'Branch', render: (row) => row.branch },
    { key: 'date', header: 'Date', render: (row) => row.dateLabel }
  ]
}

function descriptionFor(state: CleanupDialogState): string {
  if (state.phase === 'loading') return 'Looking for sessions to clean up.'
  if (state.phase === 'done') return 'The cleanup has finished.'
  if (state.phase === 'error') return 'The list could not be loaded.'
  return 'Untick a session to keep it. Archiving is reversible; deleting removes the worktree and cannot be undone.'
}

function PlanBody({ plan, unticked, locked, onToggle }: { plan: CleanupPlan; unticked: readonly string[]; locked: boolean; onToggle: (id: string) => void }) {
  const rows = planRows(plan)
  const capped = deleteCappedNote(plan)
  return (
    <>
      {rows.length === 0 ? (
        <InlineStatus density="compact">Nothing to clean up</InlineStatus>
      ) : (
        <SortableTable
          caption="Sessions to archive or delete"
          columns={planColumns(unticked, locked, onToggle)}
          rows={rows}
          rowKey={(row) => `${row.action}:${row.id}`}
          sort={NO_SORT}
          onSortChange={noSortChange}
        />
      )}
      {capped && <InlineStatus density="compact">{capped}</InlineStatus>}
      {plan.skipped.length > 0 && (
        <SortableTable caption="Skipped sessions" columns={SKIPPED_COLUMNS} rows={plan.skipped} rowKey={(row) => `${row.action}:${row.sessionId}`} sort={NO_SORT} onSortChange={noSortChange} />
      )}
    </>
  )
}

export interface SessionCleanupDialogViewProps {
  state: CleanupDialogState
  cancelRef: RefObject<HTMLButtonElement | null>
  onToggle(id: string): void
  onRetry(): void
  onConfirm(): void
  onCancel(): void
  onCloseAutoFocus(): void
}

export function SessionCleanupDialogView({ state, cancelRef, onToggle, onRetry, onConfirm, onCancel, onCloseAutoFocus }: SessionCleanupDialogViewProps) {
  const plan = state.phase === 'ready' || state.phase === 'running' ? state.plan : null
  const unticked = state.phase === 'ready' || state.phase === 'running' ? state.unticked : []
  const described = plan ? describePlan(plan, unticked) : null
  const busy = state.phase === 'running'
  const doneText = state.phase === 'done' ? (summaryNotice(state.summary) ?? 'Nothing was changed.') : ''
  const announcement = described && state.phase === 'ready' ? described.announcement : doneText
  const details = state.phase === 'done' ? lastCleanupDetails(state.summary) : []
  const error = state.phase === 'error' ? state.message : state.phase === 'ready' ? state.error : null
  return (
    <ConfirmAlertDialog
      open={state.phase !== 'closed'}
      busy={busy}
      size="md"
      title="Clean up now"
      description={descriptionFor(state)}
      confirmLabel={described ? described.confirmLabel : undefined}
      busyLabel="Cleaning up…"
      tone={described && described.delete > 0 ? 'destructive' : 'default'}
      confirmDisabled={described !== null && described.archive + described.delete === 0}
      cancelLabel={state.phase === 'done' ? 'Close' : undefined}
      cancelRef={cancelRef}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {state.phase === 'loading' && <InlineStatus tone="loading" density="compact">Loading sessions…</InlineStatus>}
      {state.phase === 'error' && <RetryButton busy={false} onRetry={onRetry} handoffTo={cancelRef} />}
      {plan && <PlanBody plan={plan} unticked={unticked} locked={busy} onToggle={onToggle} />}
      {state.phase === 'done' && (
        <>
          <InlineStatus density="compact">{doneText}</InlineStatus>
          {details.length > 0 && (
            <ul className="list-disc pl-4 text-xs text-muted-foreground">
              {details.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </ConfirmAlertDialog>
  )
}

export function SessionCleanupDialog({ open, onClose, returnFocusRef }: { open: boolean; onClose(): void; returnFocusRef: RefObject<HTMLElement | null> }) {
  const [state, dispatch] = useReducer(cleanupDialogReducer, CLOSED)
  const cancelRef = useRef<HTMLButtonElement>(null)
  // A listing that returns after the dialog was closed and reopened must not land on the newer one.
  const request = useRef(0)

  const load = useCallback(async () => {
    const mine = ++request.current
    dispatch({ type: 'open' })
    const result = await window.refract.sessions.cleanupPreview()
    if (mine !== request.current) return
    dispatch(result.ok ? { type: 'loaded', plan: result.value } : { type: 'load-failed', message: cleanupErrorText(result.error) })
  }, [])

  useEffect(() => {
    if (open) void load()
    else {
      request.current++
      dispatch({ type: 'close' })
    }
  }, [open, load])

  // The confirm button is gone once the run is done; focus would fall to the page.
  useEffect(() => {
    if (state.phase === 'done') cancelRef.current?.focus()
  }, [state.phase])

  const confirm = async (): Promise<void> => {
    if (state.phase !== 'ready') return
    const { archiveIds, deleteIds } = describePlan(state.plan, state.unticked)
    dispatch({ type: 'run' })
    const result = await window.refract.sessions.cleanupRun({ archiveIds, deleteIds })
    dispatch(result.ok ? { type: 'ran', summary: result.value } : { type: 'run-failed', message: cleanupErrorText(result.error) })
  }

  return (
    <SessionCleanupDialogView
      state={state}
      cancelRef={cancelRef}
      onToggle={(id) => dispatch({ type: 'toggle', id })}
      onRetry={() => void load()}
      onConfirm={() => void confirm()}
      onCancel={onClose}
      onCloseAutoFocus={() => returnFocusRef.current?.focus()}
    />
  )
}

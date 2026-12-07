// Settings > Sessions > Session cleanup > Clean up now (#476, FR-274, FR-277, SC-059). The dialog always
// shows the dry-run listing first and sends only the rows left ticked; main re-checks every id.
// `SessionCleanupDialogView` is presentational (tested by walking its element tree); the container owns
// the bridge calls and focus.
import { Trash2Icon } from 'lucide-react'
import { useCallback, useEffect, useReducer, useRef, type RefObject } from 'react'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { InlineStatus } from '@/components/InlineStatus'
import { RetryButton } from '@/components/RetryButton'
import { SortableTable, type SortableColumn } from '@/components/SortableTable'
import { CHECKBOX_BOX_ONLY_CLASS, CheckboxIndicator, CheckboxItem } from '@/components/ui/checkbox'
import { INSET_FOCUS_OUTLINE_CLASS } from '@/components/ui/focus-classes'
import { cn } from '@/lib/utils'
import { usePersonalAgentName } from '@/features/personal-agent/usePersonalAgentName'
import { CleanupDetailList } from './CleanupDetailList'
import { CLOSED, cleanupDialogReducer, type CleanupDialogState } from './session-cleanup-dialog-state'
import {
  DELETE_CONSENT_NOTE,
  cleanupErrorText,
  skipReasonLabel,
  deleteCappedNote,
  describePlan,
  dialogTitle,
  heldBackNote,
  lastCleanupDetails,
  planRows,
  summaryNotice,
  type PlanDescription,
  type PlanRow
} from './session-cleanup-model'
import type { CleanupPlan, CleanupSkippedRow } from '../../../shared/session-cleanup'

const NO_SORT = { key: '', dir: 'asc' as const }
const noSortChange = (): void => undefined
const TICK_CLASS = cn(CHECKBOX_BOX_ONLY_CLASS, 'relative after:absolute after:-inset-1 after:content-[""]')
const HEADING_CLASS = 'flex items-center gap-1 text-sm font-medium'

function skippedColumns(personalAgentName: string): SortableColumn<CleanupSkippedRow>[] {
  return [
    { key: 'title', header: 'Session', render: (row) => row.title },
    { key: 'action', header: 'Action', render: (row) => (row.action === 'archive' ? 'Archive' : 'Delete') },
    { key: 'reason', header: 'Why it was skipped', render: (row) => skipReasonLabel(row.reason, personalAgentName) }
  ]
}

// Branch sits under the title and the date carries the action's own timestamp, so three columns fit `md`.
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
    {
      key: 'title',
      header: 'Session',
      render: (row) => (
        <span className="flex min-w-0 flex-col">
          <span>{row.title}</span>
          <span className="text-muted-foreground">{row.branch}</span>
        </span>
      )
    },
    { key: 'when', header: 'When', render: (row) => row.dateLabel }
  ]
}

function descriptionFor(state: CleanupDialogState, described: PlanDescription | null, plan: CleanupPlan | null): string {
  if (state.phase === 'loading') return 'Looking for Sessions to clean up.'
  if (state.phase === 'done') return 'The cleanup has finished.'
  if (state.phase === 'error') return 'The list could not be loaded.'
  if (described !== null && described.listed === 0) return 'No Session is waiting to be archived or deleted.'
  const untick = 'Untick a Session to skip it in this cleanup.'
  return plan && plan.archive.length > 0 ? `${untick} Archiving is reversible.` : untick
}

interface PlanSectionProps {
  headingId: string
  heading: string
  caption: string
  rows: PlanRow[]
  unticked: readonly string[]
  locked: boolean
  destructive?: boolean
  onToggle: (id: string) => void
}

function PlanSection({ headingId, heading, caption, rows, unticked, locked, destructive = false, onToggle }: PlanSectionProps) {
  if (rows.length === 0) return null
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h3 id={headingId} className={cn(HEADING_CLASS, destructive && 'text-destructive')}>
        {destructive && <Trash2Icon aria-hidden className="size-4" />}
        {heading}
      </h3>
      <SortableTable caption={caption} columns={planColumns(unticked, locked, onToggle)} rows={rows} rowKey={(row) => `${row.action}:${row.id}`} sort={NO_SORT} onSortChange={noSortChange} />
    </section>
  )
}

function PlanBody({ plan, unticked, locked, personalAgentName, onToggle }: { plan: CleanupPlan; unticked: readonly string[]; locked: boolean; personalAgentName: string; onToggle: (id: string) => void }) {
  const rows = planRows(plan)
  if (rows.length === 0 && plan.skipped.length === 0) return <InlineStatus density="compact">Nothing to clean up</InlineStatus>
  const archiveRows = rows.filter((row) => row.action === 'archive')
  const deleteRows = rows.filter((row) => row.action === 'delete')
  const notes = [deleteCappedNote(plan), heldBackNote(describePlan(plan, unticked).heldBack)]
  // Bounded so the footer buttons stay on screen with a long list; focusable so the keyboard can scroll it.
  return (
    <div role="region" aria-label="Sessions to clean up" tabIndex={0} className={cn('flex max-h-60 flex-col gap-2 overflow-y-auto', INSET_FOCUS_OUTLINE_CLASS)}>
      <PlanSection headingId="session-cleanup-archive-heading" heading={`Archive (${archiveRows.length})`} caption="Sessions to archive" rows={archiveRows} unticked={unticked} locked={locked} onToggle={onToggle} />
      <PlanSection
        headingId="session-cleanup-delete-heading"
        heading={`Delete (${deleteRows.length}), cannot be undone`}
        caption="Sessions to delete"
        rows={deleteRows}
        unticked={unticked}
        locked={locked}
        destructive
        onToggle={onToggle}
      />
      {notes.map((note) => note && <InlineStatus key={note} density="compact">{note}</InlineStatus>)}
      {plan.skipped.length > 0 && (
        <section aria-labelledby="session-cleanup-skipped-heading" className="flex flex-col gap-1">
          <h3 id="session-cleanup-skipped-heading" className={cn(HEADING_CLASS, 'text-muted-foreground')}>
            Skipped ({plan.skipped.length})
          </h3>
          <SortableTable caption="Skipped Sessions" columns={skippedColumns(personalAgentName)} rows={plan.skipped} rowKey={(row) => `${row.action}:${row.sessionId}`} sort={NO_SORT} onSortChange={noSortChange} />
        </section>
      )}
    </div>
  )
}

export interface SessionCleanupDialogViewProps {
  state: CleanupDialogState
  personalAgentName: string
  cancelRef: RefObject<HTMLButtonElement | null>
  onToggle(id: string): void
  onRetry(): void
  onConfirm(): void
  onCancel(): void
  onCloseAutoFocus(): void
}

export function SessionCleanupDialogView({ state, personalAgentName, cancelRef, onToggle, onRetry, onConfirm, onCancel, onCloseAutoFocus }: SessionCleanupDialogViewProps) {
  const plan = state.phase === 'ready' || state.phase === 'running' ? state.plan : null
  const unticked = state.phase === 'ready' || state.phase === 'running' ? state.unticked : []
  const described = plan ? describePlan(plan, unticked) : null
  const busy = state.phase === 'running'
  const doneText = state.phase === 'done' ? (summaryNotice(state.summary) ?? 'Nothing was changed.') : ''
  const announcement = described && state.phase === 'ready' ? described.announcement : doneText
  const details = state.phase === 'done' ? lastCleanupDetails(state.summary, personalAgentName) : []
  const error = state.phase === 'error' ? state.message : state.phase === 'ready' ? state.error : null
  return (
    <ConfirmAlertDialog
      open={state.phase !== 'closed'}
      busy={busy}
      size="md"
      title={dialogTitle(described)}
      description={descriptionFor(state, described, plan)}
      // An empty listing has nothing to confirm, so Close is the only button; all-unticked keeps a disabled confirm.
      confirmLabel={described && described.listed > 0 ? described.confirmLabel : undefined}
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
      {state.phase === 'loading' && <InlineStatus tone="loading" density="compact">Loading Sessions…</InlineStatus>}
      {state.phase === 'error' && <RetryButton busy={false} onRetry={onRetry} handoffTo={cancelRef} />}
      {plan && plan.delete.length > 0 && <p className="text-xs text-muted-foreground">{DELETE_CONSENT_NOTE}</p>}
      {plan && <PlanBody plan={plan} unticked={unticked} locked={busy} personalAgentName={personalAgentName} onToggle={onToggle} />}
      {state.phase === 'done' && (
        <>
          <InlineStatus density="compact">{doneText}</InlineStatus>
          <CleanupDetailList details={details} />
        </>
      )}
    </ConfirmAlertDialog>
  )
}

export function SessionCleanupDialog({ open, onClose, returnFocusRef }: { open: boolean; onClose(): void; returnFocusRef: RefObject<HTMLElement | null> }) {
  const [state, dispatch] = useReducer(cleanupDialogReducer, CLOSED)
  const personalAgentName = usePersonalAgentName()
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
      personalAgentName={personalAgentName}
      cancelRef={cancelRef}
      onToggle={(id) => dispatch({ type: 'toggle', id })}
      onRetry={() => void load()}
      onConfirm={() => void confirm()}
      onCancel={onClose}
      onCloseAutoFocus={() => returnFocusRef.current?.focus()}
    />
  )
}

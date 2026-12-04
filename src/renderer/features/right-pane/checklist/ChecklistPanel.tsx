import { useCallback, useEffect, useRef, type FocusEvent } from 'react'
import { ListChecksIcon } from 'lucide-react'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { selectSessionChecklist, useChecklistStore, type ItemRefusal } from '@/state/checklist-store'
import { useSessionsStore } from '@/state/sessions-store'
import { FilterTabs } from '@/components/FilterTabs'
import { DependencyGraph } from '@/components/DependencyGraph'
import type { Checklist } from '../../../../shared/checklist'
import type { ChecklistView } from '../../../../shared/checklistView'
import { ChecklistRow } from './ChecklistRow'
import { blurLeavesRegion, containsFocus, shouldRefocus } from './checklist-focus'
import { loadErrorCopy, TOOL_UNAVAILABLE_COPY } from './checklist-load-error'
import { useRevealRequest } from './reveal'
import { isHiddenByView, orderedItems, orderedRuns } from './checklist-view'
import { useChecklistView } from './useChecklistView'
import { useChecklistClock } from './useChecklistClock'
import { useChecklistClockStore } from '@/state/checklist-clock'
import { useChecklistAnnouncer } from './useChecklistAnnouncer'

const VIEW_TABS: ReadonlyArray<{ value: ChecklistView; label: string }> = [
  { value: 'todo', label: 'To do' },
  { value: 'all', label: 'All' },
  { value: 'graph', label: 'Graph' }
]

interface ChecklistListProps {
  sessionId: string
  checklist: Checklist
  view: ChecklistView
  agentRunning: boolean
  pending: Record<string, true>
  refusals: Record<string, ItemRefusal>
  onTick: (itemId: string) => void
  /** The shared clock's `now`, read by the panel so the list's order follows it. */
  now: number
}

/** The active checklist's rows for the chosen view, keyed by item id so a row keeps its focus and state across updates. */
export function ChecklistList({ sessionId, checklist, view, agentRunning, pending, refusals, now, onTick }: ChecklistListProps) {
  // The graph shows every item whatever the filter; a node opens its row, which a reveal request brings up under **All**.
  if (view === 'graph') {
    return <DependencyGraph items={orderedItems(checklist.items, view, now)} onOpenItem={(itemId) => useChecklistStore.getState().requestReveal({ sessionId, checklistId: checklist.id, itemId })} />
  }
  const runs = orderedRuns(checklist.items, view, now)
  if (runs.every((run) => run.items.length === 0)) return <InlineStatus>All items are complete.</InlineStatus>
  return (
    // Item ids restart at i1 per checklist, so a replace must remount the rows past the memo.
    <div key={checklist.id}>
      {runs.map((run) => (
        <div key={run.heading ?? 'plain'}>
          {run.heading !== null && <h4 className="px-2 pt-2 text-xs font-medium text-muted-foreground">{run.heading}</h4>}
          <ol aria-label={run.heading ?? (runs.length === 1 ? checklist.title : 'Complete')}>
            {run.items.map((item) => (
              <ChecklistRow
                key={item.id}
                item={item}
                sessionId={sessionId}
                checklistId={checklist.id}
                agentRunning={agentRunning}
                pending={pending[item.id] === true}
                refusal={refusals[item.id]}
                onTick={onTick}
              />
            ))}
          </ol>
        </div>
      ))}
    </div>
  )
}

interface EmptyStateProps {
  sessionId: string | null
  loaded: boolean
}

/** One persistent status wrapper, so loading turning into empty is announced as a text change. */
function NoChecklist({ sessionId, loaded }: EmptyStateProps) {
  return (
    <div role="status" className="flex min-h-0 flex-1 flex-col">
      {sessionId !== null && !loaded ? (
        <InlineStatus tone="loading">Loading checklist…</InlineStatus>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ListChecksIcon aria-hidden />
            </EmptyMedia>
            <EmptyTitle>{sessionId === null ? 'No Session open' : 'No checklist yet'}</EmptyTitle>
            <EmptyDescription>
              {sessionId === null ? 'Open a Session to see its checklist.' : 'When the agent creates a checklist for this session, it appears here.'}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  )
}

/** The Checklist right-pane panel: the Session's active checklist, never an unexplained blank. */
export function ChecklistPanel({ sessionId }: { sessionId: string | null }) {
  const state = useChecklistStore((s) => selectSessionChecklist(s, sessionId))
  const line = useChecklistAnnouncer(sessionId)
  const regionRef = useRef<HTMLElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const { checklist, toolUnavailable, loaded, error, errorCode, pending, refusals } = state
  useChecklistClock(checklist?.items)
  const now = useChecklistClockStore((s) => s.now)
  const agentRunning = useSessionsStore((s) => (s.sessions.find((x) => x.id === sessionId)?.status ?? 'stopped') !== 'stopped')

  const focusInside = useRef(false)
  const previousSession = useRef(sessionId)
  // Judged after commit: an unmounted focused item has already dropped focus to the body.
  useEffect(() => {
    const sameSession = previousSession.current === sessionId
    previousSession.current = sessionId
    const region = regionRef.current
    if (!sameSession) focusInside.current = false
    if (region === null) return
    if (shouldRefocus({ sameSession, focusWasInside: focusInside.current, focusStillInside: containsFocus(region, region.ownerDocument.activeElement) })) region.focus()
  }, [sessionId, checklist])

  const [view, setView] = useChecklistView()
  const showAll = useCallback(() => void setView('all'), [setView])
  const isHidden = useCallback(
    (itemId: string) => {
      const item = checklist?.items.find((candidate) => candidate.id === itemId)
      return item !== undefined && isHiddenByView(item, view)
    },
    [checklist, view]
  )
  useRevealRequest({ sessionId, checklistId: checklist?.id ?? null, loaded }, scrollerRef, { isHidden, showAll })

  const onTick = useCallback(
    (itemId: string) => {
      if (sessionId !== null) void useChecklistStore.getState().mutateItem(sessionId, itemId)
    },
    [sessionId]
  )
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (blurLeavesRegion(event.currentTarget, event.relatedTarget, event.target)) focusInside.current = false
  }

  const itemCount = checklist?.items.length ?? 0
  const done = checklist?.items.filter((item) => item.status === 'complete').length ?? 0
  const loadError = error !== null ? loadErrorCopy(errorCode, checklist !== null) : null
  return (
    <section
      ref={regionRef}
      tabIndex={-1}
      aria-label="Checklist"
      onFocus={() => {
        focusInside.current = true
      }}
      onBlur={onBlur}
      className="flex min-h-0 flex-1 flex-col focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
    >
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        <span key={line.serial}>{line.message}</span>
      </div>
      {loadError !== null && (
        <div className="no-drag-region flex shrink-0 items-center gap-2 border-b border-divider px-2 py-1">
          <InlineStatus tone="error" density="compact" className="min-w-0 flex-1 break-words p-0">
            {loadError.message}
          </InlineStatus>
          {loadError.retryable && sessionId !== null && (
            <Button type="button" variant="outline" size="xs" onClick={() => void useChecklistStore.getState().hydrate(sessionId)}>
              Retry
            </Button>
          )}
        </div>
      )}
      {toolUnavailable && (
        <InlineStatus tone="notice" density="compact" className="shrink-0 border-b border-divider">
          {TOOL_UNAVAILABLE_COPY}
        </InlineStatus>
      )}
      {checklist !== null && (
        <div className="flex shrink-0 flex-col gap-2 border-b border-divider px-2 py-2">
          <div>
            <h3 className="break-words text-sm font-medium">{checklist.title}</h3>
            {itemCount > 0 && (
              <p className="text-xs text-muted-foreground">
                {done} of {itemCount} {itemCount === 1 ? 'item' : 'items'} complete
              </p>
            )}
          </div>
          {itemCount > 0 && <FilterTabs ariaLabel="Checklist view" tabs={VIEW_TABS} value={view} onValueChange={(next) => void setView(next)} />}
        </div>
      )}
      <div ref={scrollerRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2">
        {checklist !== null ? (
          itemCount === 0 ? (
            <InlineStatus>This checklist has no items yet.</InlineStatus>
          ) : (
            sessionId !== null && (
              <ChecklistList sessionId={sessionId} checklist={checklist} view={view} agentRunning={agentRunning} pending={pending} refusals={refusals} now={now} onTick={onTick} />
            )
          )
        ) : (
          error === null && !toolUnavailable && <NoChecklist sessionId={sessionId} loaded={loaded} />
        )}
      </div>
    </section>
  )
}

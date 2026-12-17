import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent } from 'react'
import { ListChecksIcon } from 'lucide-react'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { Toggle } from '@/components/ui/toggle'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { selectSessionChecklist, useChecklistStore, type ItemRefusal } from '@/state/checklist-store'
import { assigneeLabel } from './checklist-assignee'
import { useSessionsStore } from '@/state/sessions-store'
import { FilterTabs } from '@/components/FilterTabs'
import { DependencyGraph } from '@/components/DependencyGraph'
import { StepCard } from '@/components/StepCard'
import { ParallelBracket } from '@/components/ParallelBracket'
import type { Checklist, ChecklistItem } from '../../../../shared/checklist'
import type { ChecklistView } from '../../../../shared/checklistView'
import { useRepositoryAvatarUrl } from '../../chat/useRepositoryAvatarUrl'
import { useRepositoryUserName } from '../../chat/useRepositoryUserName'
import { computeNextId } from './checklist-next'
import { graphView } from './graph-cards'
import { itemTargetSession } from './item-controls'
import { ChecklistRow } from './ChecklistRow'
import { ChecklistProgress } from './ChecklistProgress'
import { blurLeavesRegion, containsFocus, shouldRefocus } from './checklist-focus'
import { loadErrorCopy, TOOL_UNAVAILABLE_COPY } from './checklist-load-error'
import { useRevealRequest } from './reveal'
import { groupSections, listSections } from './checklist-order'
import { isHiddenByView } from './checklist-view'
import { useChecklistShowCompleted, useChecklistView } from './useChecklistView'
import { useOrderingNow } from './useOrderingNow'
import { useChecklistAnnouncer } from './useChecklistAnnouncer'
import { useKeepRowFocus } from './useKeepRowFocus'

const NO_ITEMS: readonly ChecklistItem[] = []
// The agent has no avatar of its own yet, so its owner avatar is a bot icon named for the product.
const AGENT_NAME = 'Refract'
const VIEW_TABS: ReadonlyArray<{ value: ChecklistView; label: string }> = [
  { value: 'todo', label: 'To do' },
  { value: 'mine', label: 'Mine' },
  { value: 'all', label: 'All' },
  { value: 'graph', label: 'Graph' }
]

interface ChecklistListProps {
  sessionId: string
  checklist: Checklist
  view: ChecklistView
  agentRunning: boolean
  userName?: string
  userAvatarUrl?: string
  pending: Record<string, true>
  refusals: Record<string, ItemRefusal>
  onTick: (itemId: string) => void
  /** The clock's `now` for the sort, from `useOrderingNow`, so it changes only when a step moves to another time group. */
  now: number
  /** Whether Mine and All list completed steps. */
  showCompleted: boolean
  /** One step the view would hide, listed for a reveal. */
  pinnedId: string | null
}

/** The active checklist's rows for the chosen view in dependency order under their time headings, keyed by item id so a row keeps its focus and state across updates. */
export function ChecklistList({ sessionId, checklist, view, agentRunning, userName, userAvatarUrl, pending, refusals, now, showCompleted, pinnedId, onTick }: ChecklistListProps) {
  const sessions = useSessionsStore((state) => state.sessions)
  // Memoised so a refusal elsewhere never re-sorts the list, and `now` moves only when a step changes time group; the graph draws its own layers.
  const sections = useMemo(() => (view === 'graph' ? [] : listSections(checklist.items, view, showCompleted, now, pinnedId)), [checklist.items, view, showCompleted, now, pinnedId])
  const groups = useMemo(() => groupSections(sections), [sections])
  // Computed once per snapshot over the whole checklist, whatever the filter hides.
  const nextId = useMemo(() => computeNextId(checklist.items), [checklist.items])
  // Cards, node states and split group names are built once per snapshot, and only for the Graph.
  const graph = useMemo(() => {
    if (view !== 'graph') return null
    // A step's turn goes to its assignee, so "agent working" follows that Session, not the open panel's.
    const isRunning = (item: ChecklistItem) => {
      const targetId = itemTargetSession(item, sessionId)
      return targetId === sessionId ? agentRunning : (sessions.find((s) => s.id === targetId)?.status ?? 'stopped') !== 'stopped'
    }
    return graphView(checklist.items, isRunning, nextId)
  }, [view, checklist.items, agentRunning, sessions, sessionId, nextId])
  const listRef = useRef<HTMLDivElement>(null)
  const focusKeeper = useKeepRowFocus(listRef, checklist.id, sections)
  // The graph shows every item whatever the filter; a node or a card's id opens its row, which a reveal request brings up under **All**.
  if (graph !== null) {
    const open = (itemId: string) => useChecklistStore.getState().requestReveal({ sessionId, checklistId: checklist.id, itemId })
    const cards = (
      <div className="flex flex-col gap-2">
        {graph.cards.map((card, index) => (
          // Keyed by position: a real group may be labelled "Other steps" or "plain", which would collide with a heading-based key.
          <StepCard key={index} heading={card.heading} rows={card.rows} groups={card.groups} onOpen={open} />
        ))}
        {graph.splitGroups.map((name) => (
          <p key={name} className="px-1 text-xs text-muted-foreground">
            {name}
          </p>
        ))}
      </div>
    )
    return <DependencyGraph items={checklist.items} nextId={nextId} stateOf={(id) => graph.states.get(id) ?? 'open'} onOpenItem={open} cards={cards} />
  }
  if (sections.length === 0) {
    if (view === 'mine') return <InlineStatus>{checklist.items.some((item) => item.owner !== 'agent') ? 'All of your steps are complete.' : 'None of the steps are yours.'}</InlineStatus>
    return <InlineStatus>All items are complete.</InlineStatus>
  }
  const renderRow = (item: Checklist['items'][number]) => (
    <ChecklistRow
      key={item.id}
      item={item}
      sessionId={sessionId}
      checklistId={checklist.id}
      agentRunning={agentRunning}
      isNext={item.id === nextId}
      userName={userName}
      userAvatarUrl={userAvatarUrl}
      agentName={AGENT_NAME}
      assigneeName={item.assignee === undefined ? undefined : assigneeLabel(item.assignee, sessions)}
      pending={pending[item.id] === true}
      refusal={refusals[item.id]}
      onTick={onTick}
    />
  )
  return (
    // Item ids restart at i1 per checklist, so a replace must remount the rows past the memo.
    <div ref={listRef} key={checklist.id} onFocus={focusKeeper.onFocus} onBlur={focusKeeper.onBlur}>
      {groups.map((group, groupIndex) => (
        // Keyed by position: a real group may be labelled "Other steps" or "plain", which would collide with a heading-based key.
        <div key={groupIndex}>
          {group.heading !== null && <h4 className="break-words px-2 pt-4 text-sm font-medium">{group.heading}</h4>}
          {group.sections.map((section) => {
            const timeClass = group.heading === null ? 'px-2 pb-1 pt-4 text-xs font-medium text-accent-secondary' : 'px-2 pb-1 pt-2 text-xs font-medium text-accent-secondary'
            const TimeHeading = group.heading === null ? 'h4' : 'h5'
            const label = [group.heading, section.heading ?? (group.sections.length > 1 ? 'Complete' : null)].filter((part) => part !== null).join(', ')
            return (
              <div key={section.heading ?? 'plain'}>
                {section.heading !== null && <TimeHeading className={timeClass}>{section.heading}</TimeHeading>}
                <ol aria-label={label === '' ? checklist.title : label} className={section.heading === null && group.heading === null ? 'px-2 pt-2' : 'px-2'}>
                  {section.segments.map((segment) =>
                    segment.kind === 'row' ? (
                      renderRow(segment.item)
                    ) : (
                      <li key={`group-${segment.ids[0]}`} className="mb-2 last:mb-0">
                        <ParallelBracket list ids={segment.ids}>
                          {segment.items.map(renderRow)}
                        </ParallelBracket>
                      </li>
                    )
                  )}
                </ol>
              </div>
            )
          })}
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
  const now = useOrderingNow(checklist?.items ?? NO_ITEMS)
  const agentRunning = useSessionsStore((s) => (s.sessions.find((x) => x.id === sessionId)?.status ?? 'stopped') !== 'stopped')
  const repositoryId = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.repositoryId ?? null)
  const userName = useRepositoryUserName(repositoryId)
  const userAvatarUrl = useRepositoryAvatarUrl(repositoryId)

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
  const [showCompleted, setShowCompleted] = useChecklistShowCompleted()
  // A reveal of a completed step the toggle hides lists that one step until the user changes the view or the toggle; the toggle itself stays as it was.
  const [pinned, setPinned] = useState<{ sessionId: string | null; checklistId: string; itemId: string } | null>(null)
  const pinnedId = pinned !== null && pinned.sessionId === sessionId && pinned.checklistId === checklist?.id ? pinned.itemId : null
  const showAll = useCallback(
    (itemId: string) => {
      const item = checklist?.items.find((candidate) => candidate.id === itemId)
      if (item?.status === 'complete' && !showCompleted) setPinned({ sessionId, checklistId: checklist!.id, itemId })
      void setView('all')
    },
    [checklist, sessionId, showCompleted, setView]
  )
  const isHidden = useCallback(
    (itemId: string) => {
      const item = checklist?.items.find((candidate) => candidate.id === itemId)
      return item !== undefined && itemId !== pinnedId && isHiddenByView(item, view, showCompleted)
    },
    [checklist, view, showCompleted, pinnedId]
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
            {itemCount > 0 && <ChecklistProgress complete={done} total={itemCount} />}
          </div>
          {itemCount > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <div className="min-w-0 flex-[1_1_14rem]">
                <FilterTabs
                  ariaLabel="Checklist view"
                  tabs={VIEW_TABS}
                  value={view}
                  onValueChange={(next) => {
                    setPinned(null)
                    void setView(next)
                  }}
                />
              </div>
              {(view === 'mine' || view === 'all') && (
                <Toggle
                  variant="subtle"
                  size="sm"
                  pressed={showCompleted}
                  onPressedChange={(next) => {
                    setPinned(null)
                    setShowCompleted(next)
                  }}
                  className="shrink-0"
                >
                  Show completed
                </Toggle>
              )}
            </div>
          )}
        </div>
      )}
      <div ref={scrollerRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2">
        {checklist !== null ? (
          itemCount === 0 ? (
            <InlineStatus>This checklist has no items yet.</InlineStatus>
          ) : (
            sessionId !== null && (
              <ChecklistList sessionId={sessionId} checklist={checklist} view={view} agentRunning={agentRunning} userName={userName} userAvatarUrl={userAvatarUrl} pending={pending} refusals={refusals} now={now} showCompleted={showCompleted} pinnedId={pinnedId} onTick={onTick} />
            )
          )
        ) : (
          error === null && !toolUnavailable && <NoChecklist sessionId={sessionId} loaded={loaded} />
        )}
      </div>
    </section>
  )
}

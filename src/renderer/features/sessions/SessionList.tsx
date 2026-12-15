import { useEffect, useId, useRef } from 'react'
import { ListRowsSkeleton } from '@/components/LoadingSkeletons'
import { SectionHeading } from '@/components/SectionHeading'
import { Separator } from '@/components/ui/separator'
import { ChevronsDownUpIcon, ChevronsUpDownIcon, SearchXIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useClearedAnnouncement } from '@/lib/use-cleared-announcement'
import { FilterToggleButton } from '@/components/FilterToggleButton'
import { effectiveFilterQuery } from '@/components/filterQueryRule'
import { SearchField } from '@/components/SearchField'
import { AddProjectMenu } from '@/features/sessions/AddProjectMenu'
import { ViewsNavGroup } from './ViewsNavGroup'
import { TOOLBAR_BUTTON_CLASS } from '@/components/toolbarButtonClass'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { useRepositoriesStore, useSessionListStore, useSessionsStore } from '@/state'
import { useFilterBarOpen } from '@/state/filter-bar-store'
import { isProjectSession } from '../../../shared/model'
import { PersonalAgentRow } from './PersonalAgentRow'
import { CharacterSlot } from './CharacterSlot'
import { ArchivedGroup } from './ArchivedGroup'
import { RepositoryGroup } from './RepositoryGroup'
import { ShowHiddenToggle } from './ShowHiddenToggle'
import { SessionSortMenu } from './SessionSortMenu'
import { expandableProjectIds, searchSessions, showingCountLabel, visibleProjectEntries } from './sessionDisplay'
import { createdSessionAnnouncement, newSessionAnnouncements, wasHiddenByFilter } from './createdSessionAnnouncement'
import { SESSION_FILTER_TOGGLE_ATTR, SESSION_SEARCH_INPUT_ATTR, focusSessionSearch } from './sessionSearchSelector'

/** The session list: a collapsible group per Repository, plus one cross-repository Archived group; its header is part of the merged top row. */
export function SessionList() {
  const repositories = useRepositoriesStore((state) => state.repositories)
  const sessions = useSessionsStore((state) => state.sessions)
  // `restored` gates the toolbar and groups so nothing paints open then snaps shut once persisted state loads (#735).
  const restored = useSessionListStore((state) => state.restored)
  const query = useSessionListStore((state) => state.query)
  const setQuery = useSessionListStore((state) => state.setQuery)
  const trimmedQuery = effectiveFilterQuery(query).toLowerCase()
  const hasQuery = trimmedQuery !== ''
  // Issue #748: Show hidden; a hidden Session is listed only while it is on (or a search matches it).
  const showHidden = useSessionListStore((state) => state.showHidden)
  const collapseAllReasonId = useId()
  const expandAllReasonId = useId()
  const repositoriesById = new Map(repositories.map((repository) => [repository.id, repository]))
  // Archived counts toward "all" only while shown, and is computed from the unfiltered list since a search-hidden group still counts (#735).
  const archivedSessions = sessions.filter(
    (session) => session.archivedAt && isProjectSession(session) && repositoriesById.has(session.repositoryId) && (!session.hiddenAt || showHidden)
  )
  const archivedVisible = archivedSessions.length > 0
  // `searchSessions` is the one place that computes query matches, shared with the debounced announcement so they cannot disagree.
  // A group renders only when one of its non-archived Sessions matches (#559).
  const { matchingByRepository, matchingArchived, shownCount, totalCount } = searchSessions(sessions, repositories, query, showHidden)
  const visibleRepositoryEntries = visibleProjectEntries(repositories, sessions, matchingByRepository, hasQuery, showHidden)
  const visibleArchivedSessions = matchingArchived
  const noMatches = hasQuery && shownCount === 0
  const expandableIds = expandableProjectIds(visibleRepositoryEntries)
  const groupCount = expandableIds.length + (archivedVisible ? 1 : 0)
  // Use the store's `isGroupOpen`/`isArchivedGroupOpen` selectors so the open rule has one definition; returns a number to limit re-renders.
  // Empty Projects cannot open, so they count toward neither "all collapsed" nor "all expanded".
  const collapsedCount = useSessionListStore(
    (state) =>
      expandableIds.filter((id) => !state.isGroupOpen(id)).length +
      (archivedVisible && !state.isArchivedGroupOpen() ? 1 : 0)
  )
  // With zero groups both are vacuously true, so both buttons read as a no-op.
  const allCollapsed = collapsedCount === groupCount
  const allExpanded = collapsedCount === 0
  function handleCollapseAll(): void {
    if (allCollapsed) return
    useSessionListStore.getState().collapseAll(expandableIds, archivedVisible)
    // One polite announcement for Collapse/Expand all; `useChatAreaAnnouncer` survives the view swapping to Settings.
    useChatAreaAnnouncer.getState().announce('All groups collapsed')
  }
  function handleExpandAll(): void {
    if (allExpanded) return
    useSessionListStore.getState().expandAll(expandableIds, archivedVisible)
    useChatAreaAnnouncer.getState().announce('All groups expanded')
  }
  // The search input ref (Ctrl+N's fallback focuses it) and a debounced polite result-count announcement.
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [searchAnnouncement, announceSearch] = useClearedAnnouncement()
  // Start from the current query, not `''`, so a remount that keeps a query does not re-announce.
  const previousTrimmedQueryRef = useRef(trimmedQuery)
  useEffect(() => {
    const previous = previousTrimmedQueryRef.current
    previousTrimmedQueryRef.current = trimmedQuery
    if (trimmedQuery === previous) return
    if (trimmedQuery === '') {
      announceSearch('Filter cleared')
      return
    }
    const timer = setTimeout(() => {
      // Re-read live state at fire time so a Session that finished mid-debounce is reflected.
      const live = searchSessions(
        useSessionsStore.getState().sessions,
        useRepositoriesStore.getState().repositories,
        trimmedQuery,
        useSessionListStore.getState().showHidden
      )
      announceSearch(live.shownCount === 0 ? 'No sessions match' : showingCountLabel(live.shownCount, live.totalCount))
    }, 500)
    return () => clearTimeout(timer)
  }, [trimmedQuery])
  function handleClearSearch(): void {
    setQuery('')
    focusSessionSearch()
  }
  const [searchOpen, setSearchOpen] = useFilterBarOpen('session-list')
  const searchPanelId = useId()
  const filterToggleRef = useRef<HTMLButtonElement>(null)
  // Opening the panel puts focus in the field; it is skipped on mount, when the panel starts closed.
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])
  function closeSearch(): void {
    setSearchOpen(false)
    filterToggleRef.current?.focus()
  }
  // A Session created while a query is active may land outside the filter, and a child is announced under its parent (FR-012); neither reveals the row or moves focus (#559).
  // Detected from the Session list changing, so every creation path is covered.
  const previousSessionIdsRef = useRef(new Set(sessions.map((session) => session.id)))
  useEffect(() => {
    const previousIds = previousSessionIdsRef.current
    previousSessionIdsRef.current = new Set(sessions.map((session) => session.id))
    const messages = newSessionAnnouncements(
      previousIds,
      sessions,
      (parentId) => !useSessionListStore.getState().isParentOpen(parentId),
      // `createdSessionAnnouncement` already decides the match via `searchSessions`.
      (session) => hasQuery && wasHiddenByFilter(createdSessionAnnouncement(session))
    )
    if (messages.length > 0) useChatAreaAnnouncer.getState().announce(messages.join('. '))
  }, [sessions, hasQuery, trimmedQuery])
  return (
    <nav
      aria-label="Sessions"
      tabIndex={-1}
      className="flex h-full flex-col overflow-hidden bg-sidebar text-sidebar-foreground focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
    >
      <ViewsNavGroup />
      {restored && (
        <>
          {/* Pinned outside the ScrollArea and outside search and filters, which govern only the Project groups below. */}
          <div className="mt-4 flex shrink-0 flex-col gap-2 px-2">
            <PersonalAgentRow />
            <div className="px-2">
              <Separator className="bg-divider" />
            </div>
            {/* One row: the heading takes the slack, the toolbar keeps its 24px buttons; add a button inside the toolbar group. */}
            <div className="flex items-center gap-1">
              <SectionHeading count={visibleRepositoryEntries.length} className="min-w-0 flex-1">
                Projects
              </SectionHeading>
              {/* Pinned above the ScrollArea; no border, fill or `role="toolbar"` (#567 rules out arrow-key roving). */}
              <div className="flex shrink-0 items-center gap-1 pe-2">
                <FilterToggleButton
                  ref={filterToggleRef}
                  size="icon-xs"
                  tooltipSide="right"
                  label={hasQuery ? 'Filter sessions, filter active' : 'Filter sessions'}
                  open={searchOpen}
                  active={hasQuery}
                  panelId={searchPanelId}
                  onToggle={() => setSearchOpen((open) => !open)}
                  className={TOOLBAR_BUTTON_CLASS}
                  {...{ [SESSION_FILTER_TOGGLE_ATTR]: '' }}
                />
                <SessionSortMenu />
                <ShowHiddenToggle />
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Collapse all groups"
                      data-collapse-all-groups=""
                      aria-disabled={allCollapsed || undefined}
                      aria-describedby={allCollapsed ? collapseAllReasonId : undefined}
                      className={TOOLBAR_BUTTON_CLASS}
                      onClick={handleCollapseAll}
                    >
                      <ChevronsDownUpIcon aria-hidden />
                      {/* The `aria-describedby` target stays mounted even when the tooltip is closed. */}
                      {allCollapsed && (
                        <span id={collapseAllReasonId} className="sr-only">
                          All groups are collapsed
                        </span>
                      )}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right">
                    <div className="flex flex-col gap-1">
                      <span>Collapse all groups</span>
                      {allCollapsed && <span aria-hidden>All groups are collapsed</span>}
                    </div>
                  </TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Expand all groups"
                      aria-disabled={allExpanded || undefined}
                      aria-describedby={allExpanded ? expandAllReasonId : undefined}
                      className={TOOLBAR_BUTTON_CLASS}
                      onClick={handleExpandAll}
                    >
                      <ChevronsUpDownIcon aria-hidden />
                      {allExpanded && (
                        <span id={expandAllReasonId} className="sr-only">
                          All groups are expanded
                        </span>
                      )}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right">
                    <div className="flex flex-col gap-1">
                      <span>Expand all groups</span>
                      {allExpanded && <span aria-hidden>All groups are expanded</span>}
                    </div>
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>
          </div>
          {/* Always mounted, so the result count is announced whether or not the filter panel is open. */}
          <div aria-live="polite" aria-atomic="true" data-session-search-announcer="" className="sr-only">
            {searchAnnouncement}
          </div>
          {searchOpen && (
            // `role="search"` lives here, not in `SearchField`, so a shared toolbar can embed the field without nesting a landmark (#559).
            <div id={searchPanelId} role="search" aria-label="Sessions" className="mx-2 mt-2 shrink-0">
              <SearchField
                inputRef={searchInputRef}
                value={query}
                onValueChange={setQuery}
                label="Filter sessions by name, branch or project"
                placeholder="Filter sessions…"
                tooltipSide="right"
                // Escape in an empty field closes the panel; with text it keeps `SearchField`'s clear.
                onEscape={query === '' ? closeSearch : undefined}
                // A stable hook on the input, not a descendant lookup a `ListToolbar` embedding could break.
                inputProps={{ [SESSION_SEARCH_INPUT_ATTR]: '' }}
              />
            </div>
          )}
          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-2 p-2">
              {noMatches ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="default">
                      <SearchXIcon aria-hidden className="size-4 text-muted-foreground" />
                    </EmptyMedia>
                    <EmptyTitle>No sessions match</EmptyTitle>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleClearSearch}
                      // Same offset as the field's Input and clear button; `Button` already sets the forced-colours outline.
                      className="forced-colors:focus-visible:outline-offset-1"
                    >
                      Clear filter
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : (
                <>
                  {visibleRepositoryEntries.map(({ repository, sessions }) => (
                    <RepositoryGroup key={repository.id} repository={repository} sessions={sessions} />
                  ))}
                  <ArchivedGroup sessions={visibleArchivedSessions} repositoriesById={repositoriesById} />
                </>
              )}
            </div>
          </ScrollArea>
        </>
      )}
      {!restored && (
        <div role="status" data-slot="session-list-skeleton" className="mt-4 min-h-0 flex-1 px-2">
          <span className="sr-only">Loading sessions…</span>
          <ListRowsSkeleton rows={4} className="divide-y-0" />
        </div>
      )}
      {/* The one persistent footer for adding a repository; its divider is inset like the Views separator (#1385). */}
      <div className="shrink-0">
        <div aria-hidden className="mx-2 border-t border-divider" />
        <div className="flex flex-col gap-2 p-2">
          <CharacterSlot placement="footer" />
          <AddProjectMenu variant="footer" />
        </div>
      </div>
    </nav>
  )
}

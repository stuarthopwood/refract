
import { BellRingIcon, CircleCheckIcon, CircleStopIcon, MessageSquareTextIcon, MoonIcon, PauseIcon } from 'lucide-react'
import { isProjectSession, type Repository } from '../../../shared/model'
import { AgentSpinner } from '@/components/brand/AgentSpinner'
import { compactNumber } from '@/lib/compactNumber'
import { effectiveFilterQuery } from '@/components/filterQueryRule'
import { cn } from '@/lib/utils'
import { useSettingsStore } from '@/state'
import { StatusDot } from './StatusDot'
import type { DiffStat, SessionSummary } from '../../../shared/ipc'
import { deriveActivity } from '../../../shared/activity'
import type { SessionStatus } from '../../../shared/model'
import type { StatusStyle } from '../../../shared/statusStyle'

/** Issue #731: a display-only status, never stored -- `idle` plus an unseen reply (`unread`) reads as **Unread response** instead of Idle. `sleeping` (#846) is a `stopped` Session whose agent the idle reaper stopped. */
export type SessionDisplayStatus = SessionStatus | 'unread-response' | 'paused' | 'sleeping'

/** `#735` (collapsed group header) and `#748` (Show hidden badge) will also read this, not the raw fields. */
export function displayStatus(s: Pick<SessionSummary, 'status' | 'unread' | 'pause' | 'stopReason'>): SessionDisplayStatus {
  if (s.pause === 'paused') return 'paused'
  if (s.status === 'stopped' && s.stopReason === 'idle-timeout') return 'sleeping'
  return s.status === 'idle' && s.unread ? 'unread-response' : s.status
}

/** The word for a Session's displayed status: "Pausing…" while a pause waits on a running turn. */
export function displayLabel(s: Pick<SessionSummary, 'status' | 'unread' | 'pause' | 'stopReason'>): string {
  return s.pause === 'pausing' && s.status !== 'needs-you' ? 'Pausing…' : STATUS_LABEL[displayStatus(s)]
}

/** The one definition of "needs you" for Home's section and the nav's Home count: a live (not archived or hidden) Session waiting on the user. */
export function isNeedsYouSession(s: Pick<SessionSummary, 'status' | 'archivedAt' | 'hiddenAt'>): boolean {
  return s.status === 'needs-you' && !s.archivedAt && !s.hiddenAt
}

/** A live (not archived or hidden) Session that is working and not paused; a pausing one still works, so it counts. */
export function isWorkingSession(s: Pick<SessionSummary, 'status' | 'pause' | 'archivedAt' | 'hiddenAt'>): boolean {
  return s.status === 'working' && s.pause !== 'paused' && !s.archivedAt && !s.hiddenAt
}

/** A Session whose agent process is alive (anything but `stopped`): the ones archive-with-children stops, so the dialog names them (#1862). */
export function isRunning(s: Pick<SessionSummary, 'status'>): boolean {
  return s.status !== 'stopped'
}

/** A Session Home lists: a project Session that is neither archived nor hidden. */
export function isHomeLiveSession(s: SessionSummary): boolean {
  return isProjectSession(s) && !s.archivedAt && !s.hiddenAt
}

export const STATUS_LABEL: Record<SessionDisplayStatus, string> = {
  working: 'Working',
  idle: 'Idle',
  'needs-you': 'Needs you',
  stopped: 'Stopped',
  'unread-response': 'Unread response',
  paused: 'Paused',
  sleeping: 'Sleeping'
}

/** Issue #559 decision 12 (reused by `manageSessionsHelpers.ts`'s `filterAndSortSessions`, spec 008 so neither file has its own copy of this substring check): does `session`'s name OR branch contain `query`, case-insensitively? */
export function matchesNameOrBranch(session: Pick<SessionSummary, 'name' | 'branch'>, query: string): boolean {
  if (!query) return true
  return session.name.toLowerCase().includes(query) || (session.branch ?? '').toLowerCase().includes(query)
}

/** Issue #559 decision 12: the session list's own, strictly broader search -- name OR branch (above) OR the Session's own Project name. */
export function matchesSessionSearch(session: Pick<SessionSummary, 'name' | 'branch'>, repositoryName: string, query: string): boolean {
  if (!query) return true
  return matchesNameOrBranch(session, query) || repositoryName.toLowerCase().includes(query)
}

/** The filtered-result announcement: "Showing X of N sessions", singular "session" when the UNFILTERED total itself is 1 (the thing actually being enumerated). */
export function showingCountLabel(shown: number, total: number): string {
  return `Showing ${shown} of ${total} ${total === 1 ? 'session' : 'sessions'}`
}

export interface SearchedSessions {
  // Already excludes archived Sessions, so a caller never needs its own second
  // `!session.archivedAt` filter on top of this.
  matchingByRepository: Map<string, SessionSummary[]>
  // Matching archived Sessions, Project-resolvable only (#527's own invariant).
  matchingArchived: SessionSummary[]
  totalCount: number
  shownCount: number
}

/** `query` is raw (not yet trimmed/lower-cased) -- this does that once, internally. */
export function searchSessions(sessions: SessionSummary[], repositories: Repository[], query: string, showHidden = false): SearchedSessions {
  const repositoriesById = new Map(repositories.map((repository) => [repository.id, repository]))
  const trimmed = effectiveFilterQuery(query).toLowerCase()
  const matches = (session: SessionSummary): boolean =>
    matchesSessionSearch(session, (session.repositoryId ? repositoriesById.get(session.repositoryId)?.name : undefined) ?? '', trimmed)
  // Issue #748: a hidden Session is listed while Show hidden is on, and ALWAYS matches a search.
  const listed = (session: SessionSummary): boolean => !session.hiddenAt || showHidden || trimmed !== ''
  const matchingByRepository = new Map<string, SessionSummary[]>()
  for (const repository of repositories) {
    matchingByRepository.set(
      repository.id,
      sessions.filter((session) => session.repositoryId === repository.id && !session.archivedAt && listed(session) && matches(session))
    )
  }
  const matchingArchived = sessions.filter(
    (session) => session.archivedAt && isProjectSession(session) && repositoriesById.has(session.repositoryId) && listed(session) && matches(session)
  )
  const totalCount = sessions.filter((session) => isProjectSession(session) && repositoriesById.has(session.repositoryId) && listed(session)).length
  const shownCount = trimmed
    ? [...matchingByRepository.values()].reduce((sum, list) => sum + list.length, 0) + matchingArchived.length
    : totalCount
  return { matchingByRepository, matchingArchived, totalCount, shownCount }
}

/** Why a Project with no active Session cannot open; it names the header trigger and its tooltip. */
export const EMPTY_PROJECT_REASON = 'No active sessions'

/** A Project with no active Session has nothing to show, so it renders closed whatever the saved choice says. */
export function projectGroupOpen(activeCount: number, savedOpen: boolean): boolean {
  return activeCount > 0 && savedOpen
}

/** The open state a toggle should save, or null when the Project is empty and ignores toggles. */
export function openChangeWrite(activeCount: number, next: boolean): boolean | null {
  return activeCount > 0 ? next : null
}

/** The ids Collapse all and Expand all act on: Projects with an active Session, since an empty one cannot open. */
export function expandableProjectIds(entries: readonly ProjectEntry[]): string[] {
  return entries.filter((entry) => activeSessionCount(entry.sessions) > 0).map((entry) => entry.repository.id)
}

/** The Sessions a group's count shows: its listed Sessions less archived ones, which live in the Archived group. */
export function activeSessionCount(sessions: SessionSummary[]): number {
  return sessions.reduce((n, s) => (s.archivedAt ? n : n + 1), 0)
}

export interface ProjectEntry {
  repository: Repository
  sessions: SessionSummary[]
}

/** The Project groups the list renders; the Projects heading counts these, so it follows Show hidden and the filter. */
export function visibleProjectEntries(
  repositories: Repository[],
  sessions: SessionSummary[],
  matchingByRepository: Map<string, SessionSummary[]>,
  hasQuery: boolean,
  showHidden: boolean
): ProjectEntry[] {
  return repositories
    .map((repository) => ({ repository, sessions: matchingByRepository.get(repository.id) ?? [] }))
    .filter((entry) => !hasQuery || entry.sessions.length > 0)
    .filter(
      (entry) =>
        showHidden ||
        hasQuery ||
        entry.sessions.length > 0 ||
        // Issue #748: a Project whose every non-archived Session is hidden disappears while Show hidden is off.
        !sessions.some((s) => s.repositoryId === entry.repository.id && s.hiddenAt && !s.archivedAt)
    )
}

// ISO timestamps sort and compare lexically, so no Date parsing is needed until formatting.
export function formatRelativeTime(iso: string): string {
  const deltaMs = Date.now() - new Date(iso).getTime()
  const minutes = Math.round(deltaMs / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return `${days}d ago`
}

// #567 decision 11: the row's own visible time ("now", "5m", "3h", "2d", then a short date from 7
// days on), distinct from `formatRelativeTime`'s long "ago" form above, which other surfaces
// (`SessionDetailsCard.tsx`, `ManageSessionRow.tsx`, the Pull requests view) keep using unchanged.
const SHORT_DATE_FORMAT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
export function formatRelativeTimeShort(iso: string): string {
  const deltaMs = Date.now() - new Date(iso).getTime()
  const minutes = Math.round(deltaMs / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d`
  return SHORT_DATE_FORMAT.format(new Date(iso))
}

// An absolute wall-clock time never changes between one render and the next, so the description
// stays stable while still being accurate; the visible, `aria-hidden` short time
// (`formatRelativeTimeShort` above) and the hover card's own visible long form
// (`formatRelativeTime`, not read by assistive tech per this file's own comment) are unaffected and
// keep ticking live.
const ABSOLUTE_DATE_FORMAT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const ABSOLUTE_TIME_OF_DAY_FORMAT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
export function formatAbsoluteTime(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  const timeOfDay = ABSOLUTE_TIME_OF_DAY_FORMAT.format(date)
  const sameDay =
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
  if (sameDay) return `Today ${timeOfDay}`
  const yearSuffix = date.getFullYear() !== now.getFullYear() ? ` ${date.getFullYear()}` : ''
  return `${ABSOLUTE_DATE_FORMAT.format(date)}${yearSuffix} ${timeOfDay}`
}

/** #735 decision 21 (and #748's own future "Show hidden" badge, which will reuse this helper): the single most urgent state among a Group's listed Sessions, in precedence order -- Needs you, then Terminated unexpectedly, then Unread response (#731, now landed). */
export interface GroupWaitingState {
  status: SessionDisplayStatus
  label: string
}

export function groupWaitingState(sessions: SessionSummary[]): GroupWaitingState | null {
  if (sessions.some((session) => session.status === 'needs-you')) {
    return { status: 'needs-you', label: STATUS_LABEL['needs-you'] }
  }
  if (sessions.some((session) => session.status === 'stopped' && session.terminatedUnexpectedly)) {
    return { status: 'stopped', label: 'Terminated unexpectedly' }
  }
  if (sessions.some((session) => displayStatus(session) === 'unread-response')) {
    return { status: 'unread-response', label: STATUS_LABEL['unread-response'] }
  }
  return null
}

/** Issue #748: what the Show hidden toggle's badge and name report -- how many Sessions are hidden, and how many of those would show an attention state (the same `groupWaitingState` rule the row icons use, applied per Session so the counts agree with them). */
export function hiddenSummary(sessions: SessionSummary[]): { hidden: number; attention: number; needsYou: number } {
  const hidden = sessions.filter((session) => session.hiddenAt)
  return {
    hidden: hidden.length,
    attention: hidden.filter((session) => groupWaitingState([session]) !== null).length,
    needsYou: hidden.filter((session) => session.status === 'needs-you').length
  }
}

/** Issue #1854: a Session that has started and is not idle -- working, waiting on the user or its subagents, or paused (stopped Sessions are not running). */
export function isActiveSession(s: Pick<SessionSummary, 'status' | 'unread' | 'pause' | 'stopReason'>): boolean {
  const status = displayStatus(s)
  return status !== 'idle' && status !== 'unread-response' && status !== 'stopped' && status !== 'sleeping'
}

/** One active Session's status line as its row shows it. The row's own held and playful text needs live hooks; this is the plain derive, and a pause reads as its label. */
export function activeSessionLine(s: Pick<SessionSummary, 'status' | 'unread' | 'pause' | 'activity'>): string {
  if (s.pause !== undefined) return displayLabel(s)
  const readout = s.activity ?? null
  return deriveActivity({
    needsYou: s.status === 'needs-you',
    todo: readout?.todo ?? null,
    latestIntent: readout?.latestIntent,
    latestTool: readout?.latestTool,
    retry: readout?.retry,
    compacting: readout?.compacting
  }).text
}

export interface ActiveSessionEntry {
  id: string
  name: string
  line: string
}

/** Issue #1854: the collapsed Project header's badge count and tooltip list; empty when no Session is active. */
export function activeSessionEntries(sessions: readonly SessionSummary[]): ActiveSessionEntry[] {
  return sessions.filter(isActiveSession).map((session) => ({ id: session.id, name: session.name, line: activeSessionLine(session) }))
}

/** Issue #1854: what the Project header shows -- the active Sessions while the group is collapsed, nothing while it is expanded. */
export function collapsedActiveSessions(sessions: readonly SessionSummary[], open: boolean): ActiveSessionEntry[] {
  return open ? [] : activeSessionEntries(sessions)
}

/** Issue #1854: one tooltip line, as in "Refract Dev Team: Waiting for 2 subagents". */
export function activeSessionText(entry: ActiveSessionEntry): string {
  return `${entry.name}: ${entry.line}`
}

/** Issue #1854: the badge's share of the trigger's accessible name; `null` when nothing is active. */
export function activeSessionsAccessibleText(entries: readonly ActiveSessionEntry[]): string | null {
  if (entries.length === 0) return null
  return `${entries.length} active ${entries.length === 1 ? 'Session' : 'Sessions'}: ${entries.map(activeSessionText).join('; ')}`
}

// A distinct icon per Session state, never colour alone (docs/design/product-look-and-feel.md "Look
// and feel").
export function StateIcon({ status, style, tone }: { status: SessionDisplayStatus; style?: StatusStyle; tone?: 'accent' }) {
  // Issue #482: the Status style setting, applied live; the single change point for every surface.
  // style overrides it for the Appearance preview only.
  const settingDots = useSettingsStore((s) => s.settings.statusStyle === 'dots')
  if (style ? style === 'dots' : settingDots) return <StatusDot status={status} accent={tone === 'accent'} />
  const className = 'size-4 shrink-0 forced-colors:text-[CanvasText]'
  // tone="accent" tints with the accent text colour instead of the per-state colour.
  const accent = tone === 'accent'
  switch (status) {
    case 'working':
      // Issue #482: tinted with the Working state colour so every state is colour-coded.
      return <AgentSpinner size={16} className={cn(className, accent ? '[--agent-spinner-core:var(--accent-text)]' : '[--agent-spinner-core:var(--state-working)]')} />
    case 'idle':
      return <CircleCheckIcon aria-hidden className={cn(className, 'text-state-idle')} />
    case 'needs-you':
      return <BellRingIcon aria-hidden className={cn(className, accent ? 'text-accent-text' : 'text-state-needs-you')} />
    case 'stopped':
      return <CircleStopIcon aria-hidden className={cn(className, 'text-state-stopped')} />
    case 'unread-response':
      return <MessageSquareTextIcon aria-hidden className={cn(className, 'text-state-unread-response')} />
    case 'paused':
      return <PauseIcon aria-hidden className={cn(className, 'text-state-paused')} />
    case 'sleeping':
      // Muted, not a state colour: a sleeping Session is neither an error nor attention.
      return <MoonIcon aria-hidden className={cn(className, 'text-muted-foreground')} />
  }
}

/** `added`/`removed` each take `text-diff-added`/`text-diff-removed` (`globals.css`, aliasing the same `--state-working`/`--destructive` hues `DiffView.tsx`'s own insert/delete tint already uses) only when strictly positive; a zero count stays `text-muted-foreground` in either direction, so a `-0` never reads as an error. */
export function DiffStatCounts({
  added,
  removed,
  compact = false,
  accessibleLabel = false
}: {
  added: number
  removed: number
  compact?: boolean
  accessibleLabel?: boolean
}) {
  const addedText = compact ? compactNumber(added) : String(added)
  const removedText = compact ? compactNumber(removed) : String(removed)
  return (
    <span className="tabular-nums whitespace-nowrap">
      {accessibleLabel && (
        <span className="sr-only">
          {FULL_NUMBER_FORMAT.format(added)} addition{added === 1 ? '' : 's'}, {FULL_NUMBER_FORMAT.format(removed)} deletion{removed === 1 ? '' : 's'}
        </span>
      )}
      <span aria-hidden={accessibleLabel} className={added > 0 ? 'text-diff-added' : 'text-muted-foreground'}>
        +{addedText}
      </span>{' '}
      <span aria-hidden={accessibleLabel} className={removed > 0 ? 'text-diff-removed' : 'text-muted-foreground'}>
        -{removedText}
      </span>
    </span>
  )
}

/** The main process stops counting files at this many (`MAX_FILES` in `git/changes_status.rs` and `git/diff_stat.rs`), so a partial stat means "more than this". */
const DIFF_STAT_FILE_CAP = 200

/** `"3 files"`, singular for exactly one; `"200+ files"` once the cap stopped the count (#2111), where the raw count is a floor, not a total. */
function formatDiffStatFileCount(stat: DiffStat): string {
  if (stat.partial) return `${DIFF_STAT_FILE_CAP}+ files`
  return `${compactNumber(stat.files)} ${stat.files === 1 ? 'file' : 'files'}`
}

/** `"N files changed"`, singular for exactly one; `"200+ files changed"` once the cap stopped the count. */
export function formatDiffStatFiles(stat: DiffStat): string {
  return `${formatDiffStatFileCount(stat)} changed`
}

/** The status-line Changes readout text: `Changes 3 files +120 -40`, `Change 1 file +4 -0`; the details card keeps `DiffStatLine`'s own wording (issue #435). */
export function DiffStatPill({ stat }: { stat: DiffStat }) {
  return (
    <span className="tabular-nums whitespace-nowrap">
      {formatDiffStatPillLabel(stat)} <DiffStatCounts added={stat.additions} removed={stat.deletions} compact />
    </span>
  )
}

/** The visible words of the pill (`Changes 3 files`), which the accessible name must start with (WCAG 2.5.3). */
export function formatDiffStatPillLabel(stat: DiffStat): string {
  const label = !stat.partial && stat.files === 1 ? 'Change' : 'Changes'
  return `${label} ${formatDiffStatFileCount(stat)}`
}

/** Full figure for the Changes readout's accessible name: `3 files changed, 120 lines added, 40 removed`; a capped count is a floor. */
export function formatDiffStatPillAccessible(stat: DiffStat): string {
  const filesPhrase = stat.partial
    ? `more than ${FULL_NUMBER_FORMAT.format(DIFF_STAT_FILE_CAP)} files changed`
    : `${FULL_NUMBER_FORMAT.format(stat.files)} ${stat.files === 1 ? 'file' : 'files'} changed`
  const floor = stat.partial ? 'at least ' : ''
  const added = FULL_NUMBER_FORMAT.format(stat.additions)
  const removed = FULL_NUMBER_FORMAT.format(stat.deletions)
  return `${filesPhrase}, ${floor}${added} ${stat.additions === 1 ? 'line' : 'lines'} added, ${floor}${removed} removed`
}

/** `"N files changed +A -D"` (see `formatDiffStatFiles`), each figure abbreviated past 1,000 by the shared `compactNumber` formatter (issue #437, 2026-10-15 grill: one shared lower-case k/m/b formatter for this, the Changes Readout and the Context usage Readout, so the Session details card and the status line never show the same figure two ways). */
export function DiffStatLine({ stat }: { stat: DiffStat }) {
  return (
    <>
      <span className="sr-only">{formatDiffStatAccessible(stat)}</span>
      <span aria-hidden>
        {formatDiffStatFiles(stat)} <DiffStatCounts added={stat.additions} removed={stat.deletions} compact />
      </span>
    </>
  )
}

const FULL_NUMBER_FORMAT = new Intl.NumberFormat()

export function formatDiffStatAccessible(stat: DiffStat): string {
  const noun = stat.files === 1 ? 'file' : 'files'
  const filesPhrase = stat.partial
    ? `more than ${FULL_NUMBER_FORMAT.format(DIFF_STAT_FILE_CAP)} files changed`
    : `${FULL_NUMBER_FORMAT.format(stat.files)} ${noun} changed`
  const additionsFull = FULL_NUMBER_FORMAT.format(stat.additions)
  const deletionsFull = FULL_NUMBER_FORMAT.format(stat.deletions)
  const additionsNoun = stat.additions === 1 ? 'addition' : 'additions'
  const deletionsNoun = stat.deletions === 1 ? 'deletion' : 'deletions'
  // Lines past the file cap were never counted, so a capped total is a floor.
  const floor = stat.partial ? 'at least ' : ''
  const separator = stat.partial ? ' and ' : ', '
  return `${filesPhrase}: ${floor}${additionsFull} ${additionsNoun}${separator}${floor}${deletionsFull} ${deletionsNoun}`
}

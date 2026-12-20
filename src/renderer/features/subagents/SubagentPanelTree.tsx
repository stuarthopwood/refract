// The panel's presentation: one disclosure group per Session, its agents as rows, its successful finishes as one line (#490).
// Selection and focus stay in SubagentPanel; this only draws rows and reports what the pointer did.
import { memo, useEffect, useId, useMemo, useState } from 'react'
import { ChevronRightIcon, LayersIcon } from 'lucide-react'
import { ActiveIndicatorBar } from '@/components/ActiveIndicatorBar'
import { TruncatedText, useFocusTooltipOwner, useFocusVisibleWithin } from '@/components/TruncatedText'
import { FileChipList } from '@/components/FileChip'
import { HoverFocusTooltip } from '@/components/HoverFocusTooltip'
import { PersonaName } from '@/components/PersonaName'
import { SessionRefText } from '@/components/SessionRefText'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { INSET_FOCUS_OUTLINE_CLASS } from '@/components/ui/focus-classes'
import { cn } from '@/lib/utils'
import { ICON_SLOT_CLASS } from '../chat/CollapsedLine'
import { STATUS_GLYPH } from '../chat/statusGlyph'
import { ResultMarkdown } from './card/ResultMarkdown'
import { agentElapsedText, agentsStatusText, finishedText, runningText, type AgentRow, type FinishedRow, type GroupRows } from './subagentPanelRows'
import { agentDisplay } from './viewModel/agentDisplay'
import { deriveAgent } from './viewModel/derive'
import { fromSummaryOnly } from './viewModel/fromSummaries'
import { SUBAGENT_ERROR_TEXT_CLASS, SubagentStatusIcon } from './subagentStatus'
import { useThrottledText } from './useThrottledText'
import { workingOnText } from './workingOnText'
import { FILES_TOUCHED_LABEL, type SubAgentItem } from './viewModel'

/** Every row shares this inset, so the selected one keeps its text clear of the left accent bar and does not shift. */
const ROW_PADDING_CLASS = 'px-2 py-1'

/** The running total as a polite live region, which doubles as the empty state; it is also where focus lands when a pruned row took it (#1085). */
export function AgentsStatusLine({ totalRunning }: { totalRunning: number }) {
  return (
    <p role="status" aria-live="polite" data-panel-heading tabIndex={-1} className="px-2 py-1 text-sm text-muted-foreground focus-visible:outline-solid focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-ring">
      {agentsStatusText(totalRunning)}
    </p>
  )
}

interface RowHandlers {
  rowRef: (key: string, element: HTMLElement | null) => void
  onSelect: (sessionId: string, row: AgentRow) => void
  onToggle: (sessionId: string) => void
}

const WIDE_ELAPSED_CLASS = 'shrink-0 tabular-nums text-muted-foreground @max-[25.25rem]:hidden'
const COMPACT_ELAPSED_CLASS = 'hidden shrink-0 tabular-nums text-muted-foreground @max-[25.25rem]:inline'

/** One drawn form of the elapsed label: a plain span when it already is the full label, else a tooltip trigger showing the full label (`focused` stays false: the row owns its focus tooltips, and this glyph is not a focus target). */
function ElapsedSpan({ shown, full, className }: { shown: string; full: string; className: string }) {
  if (shown === full) return <span aria-hidden="true" className={className}>{shown}</span>
  return (
    <HoverFocusTooltip tooltip={full} focused={false} className={className}>
      {shown}
    </HoverFocusTooltip>
  )
}

/** A running agent ticks each second on its own clock, so only this text re-renders, not the list around it. */
function AgentElapsed({ summary }: { summary: AgentRow['summary'] }) {
  const running = summary.status === 'running'
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [running])
  const full = agentElapsedText(summary, now)
  if (!full) return null
  // Both drawn forms are `aria-hidden` and one sr-only span carries the full label, so a screen reader hears it once and never a clipped form; a clipped form's tooltip gives sighted users the full label too.
  return (
    <>
      <ElapsedSpan shown={agentElapsedText(summary, now, 'wide')!} full={full} className={WIDE_ELAPSED_CLASS} />
      <ElapsedSpan shown={agentElapsedText(summary, now, 'compact')!} full={full} className={COMPACT_ELAPSED_CLASS} />
      <span className="sr-only">{full}</span>
    </>
  )
}

const BACKGROUND_TOOLTIP = 'Runs in the background (async task)'

/** The decorative background glyph; the row's screen-reader-only ", background" carries the meaning, and `focused` is the owner-derived value so only one tooltip opens. */
function BackgroundGlyph({ focused, className }: { focused: boolean; className: string }) {
  return (
    <HoverFocusTooltip tooltip={BACKGROUND_TOOLTIP} focused={focused} className={className}>
      <LayersIcon className="size-3.5 text-muted-foreground" />
    </HoverFocusTooltip>
  )
}

type AgentNameProps = { summary: AgentRow['summary']; sessionId: string; focused: boolean; hasLine2: boolean; onFocusOpenChange: (open: boolean) => void }

/** A persona draws its display name and muted title; an agent without one keeps its own name, where a Session reference stays followable. */
function AgentName({ summary, sessionId, focused, hasLine2, onFocusOpenChange }: AgentNameProps) {
  const name = summary.name ?? summary.nameOrTask
  const display = agentDisplay(summary, name)
  // The name tooltip is the one keyboard focus opens whenever it opens, so it carries the background meaning the glyph tooltip would otherwise show.
  const tooltipFooter = summary.background ? BACKGROUND_TOOLTIP : undefined
  // Below a 420 px pane (the panel host is the container) the title moves from line 1 to line 2, but only when line 2 exists to take it.
  if (display.title) return <PersonaName {...display} focused={focused} onFocusOpenChange={onFocusOpenChange} tooltipFooter={tooltipFooter} className="min-w-0" titleClassName={hasLine2 ? '@max-[25.25rem]:hidden' : undefined} />
  return (
    <TruncatedText tooltip={name} className="min-w-0" focused={focused} onFocusOpenChange={onFocusOpenChange} tooltipFooter={tooltipFooter}>
      {/* The row is one button, so a reference in the name or task is `nested` (no second tab stop, FR-258). */}
      <SessionRefText text={name} sessionId={sessionId} nested />
    </TruncatedText>
  )
}

interface WorkingOnProps {
  /** The id the row's `aria-describedby` references. */
  id?: string
  text: string | null
  lead: string | undefined
  background: boolean
  glyphFocused: boolean
  failed: boolean
}

/**
 * Line 2: what the agent is doing. Described by, not named by, so the row's name stays short. Below a 420 px pane line 1 drops the title and the
 * background glyph, so line 2 starts with the glyph and the lead (title or role); a background row with no step shows only that, and only that narrow.
 */
function AgentWorkingOn({ id, text, lead, background, glyphFocused, failed }: WorkingOnProps) {
  return (
    <span id={id} aria-hidden="true" className={cn('col-start-2 min-w-0 items-baseline text-xs text-muted-foreground', text ? 'flex' : 'hidden @max-[25.25rem]:flex')}>
      {background && <BackgroundGlyph focused={glyphFocused} className="mr-1 hidden shrink-0 self-center @max-[25.25rem]:inline-flex" />}
      {lead && <span className="hidden max-w-[40%] shrink-0 truncate @max-[25.25rem]:block">{lead}</span>}
      {lead && text && <span aria-hidden="true" className="hidden shrink-0 whitespace-pre @max-[25.25rem]:block">{' · '}</span>}
      {text && (
        <TruncatedText tooltip={text} className="min-w-0 flex-1">
          <span className={failed ? SUBAGENT_ERROR_TEXT_CLASS : undefined}>{text}</span>
        </TruncatedText>
      )}
    </span>
  )
}

type AgentItemProps = { row: AgentRow; sessionId: string; selected: boolean } & Pick<RowHandlers, 'rowRef' | 'onSelect'>

const AgentItem = memo(function AgentItem({ row, sessionId, selected, rowRef, onSelect }: AgentItemProps) {
  const { summary } = row
  const { focused, focusProps } = useFocusVisibleWithin()
  const workingOnId = useId()
  const agent = useMemo(() => deriveAgent(fromSummaryOnly(summary), undefined), [summary])
  const text = useThrottledText(workingOnText(agent), summary.status)
  const { onNameFocusOpenChange, glyphFocused } = useFocusTooltipOwner(focused)
  const hasLine2 = Boolean(text) || Boolean(summary.background)
  return (
    <li>
      <Button
        ref={(element) => rowRef(row.key, element)}
        type="button"
        variant="ghost"
        size="sm"
        aria-current={selected ? 'true' : undefined}
        aria-describedby={hasLine2 ? workingOnId : undefined}
        onClick={() => onSelect(sessionId, row)}
        {...focusProps}
        className={cn('relative grid min-h-11 w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center justify-start gap-x-2 gap-y-1 rounded-md bg-surface-1 px-2 py-1 text-left text-sm whitespace-normal hover:bg-surface-hover aria-[current=true]:bg-accent forced-colors:aria-[current=true]:border forced-colors:aria-[current=true]:border-[Highlight]', INSET_FOCUS_OUTLINE_CLASS)}
      >
        {selected && <ActiveIndicatorBar />}
        <span className="flex shrink-0 items-center gap-1 text-xs">
          <SubagentStatusIcon status={summary.status} />
          {summary.background && <BackgroundGlyph focused={glyphFocused} className="flex shrink-0 @max-[25.25rem]:hidden" />}
        </span>
        <AgentName summary={summary} sessionId={sessionId} focused={focused} hasLine2={hasLine2} onFocusOpenChange={onNameFocusOpenChange} />
        <AgentElapsed summary={summary} />
        {summary.background && <span className="sr-only">, background</span>}
        {hasLine2 && <AgentWorkingOn id={workingOnId} text={text} lead={agent.title || agent.role} background={Boolean(summary.background)} glyphFocused={glyphFocused} failed={summary.status === 'failed'} />}
      </Button>
    </li>
  )
})

function FinishedItem({ row }: { row: FinishedRow }) {
  const { Icon, className } = STATUS_GLYPH['success-done']
  return (
    <li className={cn('flex min-h-9 items-center gap-2 text-sm text-muted-foreground', ROW_PADDING_CLASS)}>
      <span aria-hidden="true" className={ICON_SLOT_CLASS}>
        <Icon className={cn('size-4 shrink-0', className)} />
      </span>
      {finishedText(row.count)}
    </li>
  )
}

type GroupProps = { group: GroupRows; collapsed: boolean; selectedKey: string | null } & RowHandlers

/** The `data-agents-group` anchor is stable per Session so a later task can scroll to the group. A plain div, not a named section, so a group is not a region landmark. */
export const AgentsGroupSection = memo(function AgentsGroupSection({ group, collapsed, selectedKey, rowRef, onSelect, onToggle }: GroupProps) {
  const { focused, focusProps } = useFocusVisibleWithin()
  return (
    <Collapsible data-agents-group={group.sessionId} open={!collapsed} onOpenChange={() => onToggle(group.sessionId)} className="flex flex-col gap-1 rounded-lg bg-surface-subtle p-1 forced-colors:border forced-colors:border-[CanvasText]">
      <h3 className="m-0 text-sm font-medium">
        <CollapsibleTrigger
          ref={(element) => rowRef(group.key, element)}
          {...focusProps}
          className={cn('group/trigger flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md text-left hover:bg-surface-hover', ROW_PADDING_CLASS, INSET_FOCUS_OUTLINE_CLASS)}
        >
          <ChevronRightIcon aria-hidden className="size-4 shrink-0 transition-transform group-data-[state=open]/trigger:rotate-90 motion-reduce:transition-none" />
          <TruncatedText tooltip={group.repositoryName ? `${group.name} ${group.repositoryName}` : group.name} className="flex-1" focused={focused}>
            <SessionRefText text={group.name} sessionId={group.sessionId} nested />
            {group.repositoryName && (
              <>
                {' '}
                <span className="ml-2 text-xs font-normal text-muted-foreground">{group.repositoryName}</span>
              </>
            )}
          </TruncatedText>
          <span className="shrink-0 text-xs font-normal text-muted-foreground">{runningText(group.running)}</span>
        </CollapsibleTrigger>
      </h3>
      <CollapsibleContent asChild>
        <ul className="m-0 flex list-none flex-col gap-1 p-0 pl-4">
          {group.rows.map((row) =>
            row.kind === 'agent' ? <AgentItem key={row.key} row={row} sessionId={group.sessionId} selected={row.key === selectedKey} rowRef={rowRef} onSelect={onSelect} /> : <FinishedItem key={row.key} row={row} />
          )}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
})

/** The selected agent's whole outcome and every file it touched, which the row's single line leaves out. */
export function AgentDetailSummary({ agent }: { agent: SubAgentItem }) {
  const outcome = agent.whatItDid?.trim()
  const files = agent.filesTouched ?? []
  if (!outcome && files.length === 0) return null
  return (
    <section aria-label={`${agent.displayName} details`} className="space-y-1 rounded-md bg-surface-1 p-2">
      {outcome && <ResultMarkdown text={outcome} interactive className="break-words text-sm text-card-foreground" />}
      <FileChipList files={files} label={FILES_TOUCHED_LABEL} limit={files.length} />
    </section>
  )
}

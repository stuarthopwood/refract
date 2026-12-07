import * as React from 'react'
import type { TranscriptItem } from '../../../shared/model'
import { LinkContext, FileLinkButton } from './Markdown'
import { CollapsedLine, LABEL_COLUMN_CONTENT_CLASS } from './CollapsedLine'
import { DiffView } from './DiffView'
import { ToolCallDialog } from './ToolCallDialog'
import { ToolIcon } from '@/components/ToolIcon'
import { SessionRefText } from '@/components/SessionRefText'
import { formatDuration, type RowStatus } from './toolStatus'
import { resolveToolDisplay, toolRowLabel } from './toolDisplay'
import { fullIntentLine, joinAriaParts, toolAriaHead, toolLabelNode, toolRowMeta, toolRowSummary, ToolTarget, toolTargetDisplay, useShowToolNames, useToolTargets } from './toolRowParts'
import { commandRowText, sanitizeLines } from './formatToolCommand'
import { callDuration, callLead, editStatForItem, diffStatAriaText, joinMetaParts } from './toolRowLabels'
import { toolResultCountText } from './toolResultCount'
import { exploredLabel, exploredSummary } from './exploredGroup'
import type { ToolGroup } from './groupToolItems'
import { SpineList, SpineItem, SPINE_HOST_CONTENT_CLASS } from './SpineList'
import { BashOutputBadges } from './BashOutputBadges'
import { bashOutputAriaText, bashOutputFacts } from './bashOutputMeta'
import { useStickyDisclosure } from './useStickyDisclosure'
import { toolCallToggleRowId, toolGroupToggleRowId } from './toolToggleRowId'
import { ToolRowKebab, ToolRowMenu } from './ToolRowMenu'

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>

interface ToolCallBodyProps {
  item: ToolItem
  label: string
}

const QUIET_SUMMARY_MAX_CHARS = 200
const ATTRIBUTION_PREFIX_MAX_CHARS = 40

// Keeps the head and the tail (the filename end of a path), which is what tells two failures apart.
function middleTruncate(text: string, max: number): string {
  if (text.length <= max) return text
  const tail = Math.ceil((max - 1) * 0.6)
  return `${text.slice(0, max - 1 - tail)}\u2026${text.slice(-tail)}`
}

// `commandRowText` sanitises bash and grep itself; any other target (a path, a pattern) is stripped of ANSI and bidi here.
function rowTarget(item: ToolItem): string {
  const text = commandRowText(item)
  return item.tool === 'bash' || item.tool === 'grep' ? text : (sanitizeLines(text)[0] ?? '')
}

function quietSummary(output: string | undefined): string | undefined {
  if (!output || output.includes('\n') || output.length > QUIET_SUMMARY_MAX_CHARS) return undefined
  return output
}

const WALL_TIME_LINE = /^Wall time: \d+(?:\.\d+)? seconds$/
const EXIT_CODE_LINE = /^Command exited with code (-?\d+)$/
const TIMEOUT_LINE = /^Command timed out after (\d+) seconds$/
const TIMEOUT_BRACKETED = /\[Command timed out after (\d+) seconds\]/

function errorLine(item: ToolItem): string {
  const raw = item.output
  let lines = raw ? sanitizeLines(raw) : []
  let fallback: string | undefined
  if (item.tool === 'bash') {
    const wallTimeIndex = lines.findLastIndex((line) => WALL_TIME_LINE.test(line))
    if (wallTimeIndex !== -1) {
      for (const line of lines.slice(wallTimeIndex)) {
        const exitMatch = line.match(EXIT_CODE_LINE)
        if (exitMatch) {
          fallback = `Exited with code ${exitMatch[1]}`
          break
        }
        const timeoutMatch = line.match(TIMEOUT_LINE)
        if (timeoutMatch) {
          fallback = `Command timed out after ${timeoutMatch[1]} seconds`
          break
        }
      }
      lines = lines.slice(0, wallTimeIndex)
    }
    if (!fallback && raw) {
      const bracketedTimeout = raw.match(TIMEOUT_BRACKETED)
      if (bracketedTimeout) fallback = `Command timed out after ${bracketedTimeout[1]} seconds`
    }
    if (!fallback) {
      const details = item.details as { exitCode?: number } | undefined
      if (typeof details?.exitCode === 'number') fallback = `Exited with code ${details.exitCode}`
    }
    if (lines.length > 0 && lines[lines.length - 1] === '(no output)') lines = lines.slice(0, -1)
  }
  if (lines.length === 0) return fallback ?? 'Failed.'
  const line = item.tool === 'bash' ? lines[lines.length - 1]! : lines[0]!
  return line.length > QUIET_SUMMARY_MAX_CHARS ? `${line.slice(0, QUIET_SUMMARY_MAX_CHARS)}…` : line
}

function quietSummaryOf(item: ToolItem): string | undefined {
  return item.status === 'done' && item.tool !== 'bash' ? quietSummary(item.output) : undefined
}

/** True when expanding the row shows something: a longer intent, a diff, a write line or a one-line output. A row without any renders as a static line. */
export function toolBodyHasContent(item: ToolItem, label: string): boolean {
  if (fullIntentLine(item.intent, label)) return true
  if (item.edit) return true
  if (item.status === 'done' && item.write) return true
  return !item.write && quietSummaryOf(item) !== undefined
}

export function ToolCallBody({ item, label }: ToolCallBodyProps) {
  const isDone = item.status === 'done'
  const sessionId = React.useContext(LinkContext)
  const summary = quietSummaryOf(item)
  const fullIntent = fullIntentLine(item.intent, label)
  const writeLineCount = item.write
    ? item.write.content === ''
      ? 0
      : item.write.content.split('\n').length - (item.write.content.endsWith('\n') ? 1 : 0)
    : 0

  return (
    <>
      {fullIntent && (
        <p className="[overflow-wrap:anywhere] text-xs leading-chat text-tool-row-fg">
          <SessionRefText text={fullIntent} sessionId={sessionId} />
        </p>
      )}
      {item.edit && <DiffView path={item.edit.path} oldText={item.edit.oldText} newText={item.edit.newText} capped />}
      {isDone && item.write && (
        <p className="text-xs leading-chat text-tool-row-fg">
          Wrote {writeLineCount} {writeLineCount === 1 ? 'line' : 'lines'} to <FileLinkButton path={item.write.path} />
        </p>
      )}
      {!item.write && summary && (
        <p className="[overflow-wrap:anywhere] text-xs leading-chat text-tool-row-fg">{summary}</p>
      )}
    </>
  )
}

interface ToolCallRowProps {
  item: ToolItem
  summaryWrap?: boolean
  /** Receives the member row so the group can return focus to it when the full-call dialog closes. */
  onViewFullCall: (row: HTMLElement | null) => void
}

export function ToolCallRow({ item, summaryWrap, onViewFullCall }: ToolCallRowProps) {
  const showToolNames = useShowToolNames()
  const sessionId = React.useContext(LinkContext)
  const toolTargets = useToolTargets()
  const { open, onOpenChange: setOpen } = useStickyDisclosure(sessionId ?? null, toolCallToggleRowId(item.id), false, { latch: false })
  const rowRef = React.useRef<HTMLElement>(null)
  const display = resolveToolDisplay(item.tool, item.target)
  const rawId = showToolNames ? display.rawId : undefined
  const label = toolRowLabel(item.tool, item.target, item.intent, item.status)
  const target = rowTarget(item)
  const targetDisplay = toolTargetDisplay(toolTargets, display.rawId, target, rawId !== undefined)
  const failed = item.status === 'error'
  const hasBody = toolBodyHasContent(item, label)
  const memberDuration = callDuration(item)
  const outputFacts = bashOutputFacts(item)
  const memberAriaLabel = joinAriaParts([
    toolAriaHead(item.status, display.entryTool, item.intent, label, rawId, target),
    toolResultCountText(item),
    diffStatAriaText(editStatForItem(item)),
    bashOutputAriaText(outputFacts),
    memberDuration
  ])
  const openDialog = () => onViewFullCall(rowRef.current)
  return (
    <ToolRowMenu item={item} expandable={hasBody} open={open} onOpenChange={setOpen} onViewFullCall={openDialog}>
    <CollapsedLine
      ref={rowRef}
      icon={<ToolIcon icon={display.icon} tone={failed ? 'error' : 'muted'} />}
      iconTooltip={targetDisplay.tooltip}
      iconTooltipInName={targetDisplay.tooltipInName}
      label={toolLabelNode(label, sessionId)}
      labelClassName={failed ? 'text-tool-row-error-fg' : undefined}
      summary={toolRowSummary(rawId, targetDisplay.chip)}
      summaryWrap={summaryWrap}
      wrapWhenOpen
      meta={toolRowMeta(item.status, outputFacts.truncated || outputFacts.minimized ? <BashOutputBadges facts={outputFacts} /> : callLead(item), memberDuration)}
      triggerAriaLabel={memberAriaLabel}
      detail={item.status === 'error' ? errorLine(item) : undefined}
      open={open}
      onOpenChange={setOpen}
      action={<ToolRowKebab item={item} expandable={hasBody} open={open} onOpenChange={setOpen} onViewFullCall={openDialog} />}
      contentClassName={LABEL_COLUMN_CONTENT_CLASS}
    >
      {hasBody ? <ToolCallBody item={item} label={label} /> : undefined}
    </CollapsedLine>
    </ToolRowMenu>
  )
}

interface ToolGroupRowProps {
  group: ToolGroup
  summaryWrap?: boolean
  shimmer?: boolean
}

export function ToolGroupRow({ group, summaryWrap, shimmer }: ToolGroupRowProps) {
  const sessionId = React.useContext(LinkContext)
  const { open, onOpenChange: setOpen } = useStickyDisclosure(sessionId ?? null, toolGroupToggleRowId(group.id), false, { latch: false })
  const [dialog, setDialog] = React.useState<{ id: string; open: boolean } | null>(null)
  const dialogReturnRef = React.useRef<HTMLElement | null>(null)
  const dialogItem = dialog ? group.items.find((item) => item.id === dialog.id) : undefined
  const solo = group.items.length === 1
  const failedCount = group.items.filter((item) => item.status === 'error').length
  const interruptedCount = group.items.filter((item) => item.status === 'interrupted').length
  const cancelledCount = group.items.filter((item) => item.status === 'cancelled').length
  const lastFailedItem = failedCount > 0 ? [...group.items].reverse().find((item) => item.status === 'error') : undefined
  const status: RowStatus = group.items.some((item) => item.status === 'running')
    ? 'running'
    : failedCount > 0
      ? 'error'
      : interruptedCount > 0
        ? 'interrupted'
        : cancelledCount > 0
          ? 'cancelled'
          : 'done'
  const isRunning = status === 'running'
  const seenIdsRef = React.useRef<Set<string> | null>(null)
  if (seenIdsRef.current === null) {
    const seen = new Set<string>()
    if (!isRunning) for (const item of group.items) seen.add(item.id)
    seenIdsRef.current = seen
  }
  const seenIds = seenIdsRef.current
  React.useEffect(() => {
    for (const item of group.items) seenIds.add(item.id)
  }, [group.items, seenIds])
  const last = group.items[group.items.length - 1]!
  const skillName = solo ? last.skill?.name : undefined
  const verbPhase: RowStatus = solo ? status : isRunning ? 'running' : 'done'
  const first = group.items[0]!
  const explored = group.explored === true
  const display = resolveToolDisplay(explored ? 'explored' : first.tool, explored ? undefined : first.target)
  const rawId = useShowToolNames() && !explored ? display.rawId : undefined
  const toolTargets = useToolTargets()
  const targetDisplay = toolTargetDisplay(toolTargets, display.rawId, solo ? rowTarget(last) : undefined, rawId !== undefined)
  const toolLabel = explored ? exploredLabel(isRunning) : toolRowLabel(first.tool, first.target, solo ? last.intent : undefined, verbPhase)
  const visibleLabel = solo || explored ? toolLabelNode(toolLabel, sessionId) : `${toolLabel} \u00d7${group.items.length}`
  const failed = status === 'error'
  const exploredText = explored ? exploredSummary(group.items) : undefined
  const summary =
    skillName !== undefined
      ? toolRowSummary(rawId, <bdi>{skillName}</bdi>)
      : toolRowSummary(rawId, exploredText ?? (solo ? targetDisplay.chip : undefined))
  const totalDurationMs = group.items.reduce((sum, item) => sum + (item.durationMs ?? 0), 0)
  const allHaveDuration = group.items.every((item) => item.durationMs != null)
  const totalDuration = !isRunning && allHaveDuration ? formatDuration(totalDurationMs) : undefined
  const meta = toolRowMeta(
    status,
    solo
      ? callLead(last)
      : joinMetaParts([
          failedCount > 0 ? <span className="text-tool-row-error-fg">{failedCount} failed</span> : undefined,
          interruptedCount > 0 ? <span>{interruptedCount} interrupted</span> : undefined,
          cancelledCount > 0 ? <span>{cancelledCount} stopped</span> : undefined
        ]),
    solo ? callDuration(last) : totalDuration
  )

  const soloSummaryText = skillName !== undefined ? skillName : rowTarget(last)
  const soloDurationText = callDuration(last)
  const triggerAriaLabel = solo
    ? joinAriaParts([
        toolAriaHead(status, display.entryTool, last.intent, toolLabel, rawId, soloSummaryText),
        toolResultCountText(last),
        diffStatAriaText(editStatForItem(last)),
        soloDurationText
      ])
    : joinAriaParts([
        toolAriaHead(verbPhase, display.entryTool, undefined, toolLabel, rawId, explored ? undefined : exploredText),
        explored ? exploredText : `${group.items.length} calls`,
        failedCount > 0 ? `${failedCount} failed` : undefined,
        interruptedCount > 0 ? `${interruptedCount} interrupted` : undefined,
        cancelledCount > 0 ? `${cancelledCount} stopped` : undefined,
        totalDuration
      ])

  const soloItem = solo ? last : undefined
  const soloHasBody = solo && toolBodyHasContent(last, toolLabel)
  const hasBody = !solo || soloHasBody
  const rowRef = React.useRef<HTMLElement>(null)
  const openDialogFor = (id: string, row: HTMLElement | null) => {
    dialogReturnRef.current = row ?? rowRef.current
    setDialog({ id, open: true })
  }
  const openSoloDialog = solo ? () => openDialogFor(last.id, rowRef.current) : undefined

  return (
    <ToolRowMenu item={soloItem} expandable={hasBody} open={open} onOpenChange={setOpen} onViewFullCall={openSoloDialog}>
    <CollapsedLine
      ref={rowRef}
      icon={<ToolIcon icon={display.icon} tone={failed ? 'error' : 'muted'} />}
      iconTooltip={explored ? undefined : targetDisplay.tooltip}
      iconTooltipInName={targetDisplay.tooltipInName && skillName === undefined}
      label={visibleLabel}
      open={open}
      onOpenChange={setOpen}
      labelShimmer={shimmer && isRunning}
      labelClassName={failed ? 'text-tool-row-error-fg' : undefined}
      summary={summary}
      summaryWrap={summaryWrap}
      wrapWhenOpen
      meta={meta}
      triggerAriaLabel={triggerAriaLabel}
      detail={
        lastFailedItem
          ? solo
            ? errorLine(lastFailedItem)
            : (() => {
                const failingCommandText = sanitizeLines(rowTarget(lastFailedItem))[0]
                const truncatedPrefix = failingCommandText ? middleTruncate(failingCommandText, ATTRIBUTION_PREFIX_MAX_CHARS) : failingCommandText
                return truncatedPrefix ? (
                  <>
                    <ToolTarget inline>
                      <bdi>{truncatedPrefix}</bdi>
                    </ToolTarget>
                    :{' '}
                    {errorLine(lastFailedItem)}
                  </>
                ) : (
                  errorLine(lastFailedItem)
                )
              })()
          : undefined
      }
      hideDetailWhenOpen={!solo}
      action={<ToolRowKebab item={soloItem} expandable={hasBody} open={open} onOpenChange={setOpen} onViewFullCall={openSoloDialog} />}
      contentClassName={solo ? LABEL_COLUMN_CONTENT_CLASS : SPINE_HOST_CONTENT_CLASS}
    >
      {solo ? (
        soloHasBody ? <ToolCallBody item={last} label={toolLabel} /> : undefined
      ) : (
        <SpineList gap="member" className="mr-2">
          {group.items.map((item) => (
            <SpineItem key={item.id} isNew={isRunning && !seenIds.has(item.id)}>
              <ToolCallRow
                item={item}
                summaryWrap={summaryWrap}
                onViewFullCall={(row) => openDialogFor(item.id, row)}
              />
            </SpineItem>
          ))}
        </SpineList>
      )}
    </CollapsedLine>
    {dialogItem && dialog && (
      <ToolCallDialog
        item={dialogItem}
        open={dialog.open}
        onOpenChange={(open) => setDialog({ id: dialog.id, open })}
        returnFocusRef={dialogReturnRef}
      />
    )}
    </ToolRowMenu>
  )
}

import * as React from 'react'
import { EMPTY_READOUT_ENTRY, useReadoutStore } from '@/state'
import { cn } from '@/lib/utils'
import { FileChipList } from '@/components/FileChip'
import { SessionRefText } from '@/components/SessionRefText'
import { PersonaName } from '@/components/PersonaName'
import { ListCardButton } from '@/components/ListCardButton'
import { openHostedPanel } from '../right-pane/hosted-panel-actions'
import { SUBAGENT_STATUS_LABEL, SubagentStatusGlyph } from '../subagents/subagentStatus'
import { plainSummary } from './stageMeta'
import { ResultMarkdown } from '../subagents/card/ResultMarkdown'
import { FILES_TOUCHED_LABEL, type SubAgentItem } from '../subagents/viewModel'
import { CausalBadge, causalBadgeText } from '../subagents/card/CausalBadge'
import { Heartbeat, heartbeatText } from '../subagents/card/Heartbeat'
import { SubStepList } from '../subagents/card/SubStepList'
import type { SubagentItem } from './subagentChainStatus'

/** The flat body's first line for an agent with no role: neutral, so the row never repeats a name the heading or the Stage chip already shows. */
export const OPEN_IN_SUBAGENTS_LABEL = 'Open in Subagents'

/** The padding of an agent row; the Stage's list draws the divider between rows, so a row has no box of its own (#2668). */
export const SUBAGENT_ROW_CLASS = 'p-2'

interface SubagentCardBodyProps {
  agent: SubAgentItem
  /** A single-agent Stage's body: no panel, name, status or outcome (the Stage row carries them), only a left guide line. */
  flat?: boolean
  /** False draws the files overflow as text, for a host that is itself one control, so no button nests in it. */
  interactive?: boolean
  /** The flat body's first line when the agent has no role, so a clickable body never collapses to nothing. */
  fallbackLabel?: string
  /** Id for the outcome text, so the card button can point `aria-describedby` at it. */
  outcomeId?: string
  /** The Session the agent belongs to: `#123` in the role and outcome resolves against its Project (#1864). */
  sessionId?: string | null
}

/**
 * True when a single-agent Stage's flat body has anything to draw: a first line (the role, or the fallback label), a provenance row or
 * live sub-steps. With none, the body and its guide line are omitted so no empty stub hangs under the Stage header.
 */
export function flatBodyHasContent(agent: Pick<SubAgentItem, 'status' | 'role' | 'triggeredBy' | 'filesTouched' | 'subSteps'>, fallbackLabel?: string): boolean {
  const hasLead = (agent.role != null && agent.role !== '') || (fallbackLabel != null && fallbackLabel !== '')
  const hasProvenance = causalBadgeText(agent.triggeredBy) != null || (agent.filesTouched?.length ?? 0) > 0
  return hasLead || hasProvenance || (agent.status === 'running' && (agent.subSteps?.length ?? 0) > 0)
}

// The card body: name, role, what it did, provenance and files, then a live heartbeat and
// sub-steps while it runs. Every optional part renders nothing when absent, so no empty row or gap is
// left behind. The chat sub-card button and the panel's tree row both draw it, so it needs no transcript item.
export function SubagentCardBody({ agent, flat = false, interactive = true, fallbackLabel, outcomeId, sessionId = null }: SubagentCardBodyProps) {
  const { status, duration, displayName, title, ompId, role, whatItDid, triggeredBy, filesTouched, liveDetail, subSteps } = agent
  const running = status === 'running'
  const hasProvenanceRow = causalBadgeText(triggeredBy) != null || (filesTouched?.length ?? 0) > 0
  // A flat body sits under its Stage header, which already shows the running agent's live focus, so the heartbeat is not drawn twice.
  const hasLive = running && ((!flat && heartbeatText(liveDetail) != null) || (subSteps?.length ?? 0) > 0)
  const hasRole = role != null && role !== ''
  const flatLead = hasRole ? role : fallbackLabel
  if (flat && !flatBodyHasContent(agent, fallbackLabel)) return null
  // The sub-card button (`interactive` false) holds this body, and a button may hold only phrasing content: spans (`block`/`flex`), never `p`/`ul`/`li`,
  // so its outcome is plain text there; the panel's tree row is a `div` and keeps the shared Markdown. Inside that button a reference is `nested`
  // (no second tab stop, FR-258); the agent's name is an identifier, so it stays plain.
  // Find reads the name, role and outcome even inside the button (`data-find-text`); the status, duration, provenance and live rows are `data-search-skip`.
  const nested = !interactive
  return (
    <span data-find-text="" className={cn('block min-w-0 space-y-2', flat && 'min-h-5 border-l-2 border-divider py-1 pl-2')}>
      {flat ? (
        flatLead &&
        (!hasRole && title && fallbackLabel === displayName ? (
          <PersonaName displayName={flatLead} title={title} ompId={ompId} className="text-xs font-normal text-muted-foreground" />
        ) : (
          <span className="block min-w-0 truncate text-xs text-muted-foreground">
            {hasRole ? <SessionRefText text={flatLead} sessionId={sessionId} nested={nested} /> : flatLead}
          </span>
        ))
      ) : (
        <span className="flex min-w-0 items-center gap-2 text-xs">
          <span data-search-skip="" className="flex shrink-0 items-center gap-1">
            <SubagentStatusGlyph status={status} />
            {status !== 'finished' && <span aria-hidden="true" className="text-muted-foreground">{SUBAGENT_STATUS_LABEL[status]}</span>}
          </span>
          <PersonaName displayName={displayName} title={title} ompId={ompId} className={cn('text-sm font-semibold text-card-foreground', !title && 'font-mono')} />
          {hasRole && <span className="min-w-0 truncate text-muted-foreground"><SessionRefText text={role} sessionId={sessionId} nested={nested} /></span>}
          {!running && duration != null && <span data-search-skip="" className="ml-auto shrink-0 tabular-nums text-muted-foreground">{duration}</span>}
        </span>
      )}
      {!flat && whatItDid != null && whatItDid !== '' &&
        (interactive ? (
          <div id={outcomeId} title={plainSummary(whatItDid)} className="text-sm text-card-foreground">
            <ResultMarkdown text={whatItDid} lines={2} />
          </div>
        ) : (
          <span id={outcomeId} title={plainSummary(whatItDid)} className="block line-clamp-2 break-words text-sm text-card-foreground">
            <SessionRefText text={plainSummary(whatItDid)} sessionId={sessionId} nested={nested} />
          </span>
        ))}
      {hasProvenanceRow && (
        <span data-search-skip="" className="flex min-w-0 flex-wrap items-center gap-1">
          <CausalBadge triggeredBy={triggeredBy} />
          <FileChipList files={filesTouched} label={FILES_TOUCHED_LABEL} interactive={interactive} />
        </span>
      )}
      {hasLive && (
        <span data-search-skip="" className={cn('block space-y-2', !flat && 'border-t border-divider pt-2')}>
          {!flat && <Heartbeat liveDetail={liveDetail} />}
          <SubStepList steps={subSteps} interactive={interactive} />
        </span>
      )}
    </span>
  )
}

/** The sub-card's accessible name: the agent, its status, then what the button does. */
export function subagentCardButtonName(agent: Pick<SubAgentItem, 'displayName' | 'title' | 'status'>): string {
  const who = agent.title ? `${agent.displayName}, ${agent.title}` : agent.displayName
  return `${who}, ${SUBAGENT_STATUS_LABEL[agent.status]}, open in Subagents panel`
}

/**
 * Opens the agent's inspector in the Subagents panel; the button passes itself as the opener so focus can return to it. An agent with
 * no live registry entry yet has no `id`, so it is selected by its key alone and the panel picks it up once the entry arrives.
 */
export function openSubagentInPanel(sessionId: string, target: { id?: string; toolCallId: string; specIndex: number }, opener: HTMLElement | null): void {
  openHostedPanel('subagents', sessionId, {
    ...(target.id ? { selectSubagentId: target.id } : {}),
    selectSubagentKey: `${target.toolCallId}:${target.specIndex}`,
    opener
  })
}

interface SubagentCardButtonProps {
  item: SubagentItem
  agent: SubAgentItem
  sessionId: string | null
  /** A single-agent Stage expands flat with a left guide line. */
  flat?: boolean
}

// One sub-card is one native button element covering the whole card: Tab, Enter, Space and click open the agent in the
// Subagents panel. The body inside is non-interactive so no control nests in the button. With no live match to open, it is a plain block.
export function SubagentCardButton({ item, agent, sessionId, flat = false }: SubagentCardButtonProps) {
  const outcomeId = React.useId()
  const subagents = useReadoutStore((s) => (sessionId ? (s.bySession[sessionId] ?? EMPTY_READOUT_ENTRY).subagents : EMPTY_READOUT_ENTRY.subagents))
  const match = subagents.find((s) => s.toolCallId === item.toolCallId && s.specIndex === item.specIndex)
  const hasOutcome = !flat && agent.whatItDid != null && agent.whatItDid !== ''
  // Keyed on the live match alone, never the Stage title or personas: a late-arriving title must change only text, and the agent stays openable from chat.
  const fallbackLabel = match && sessionId ? OPEN_IN_SUBAGENTS_LABEL : undefined
  // Nothing to draw under the Stage header: no button either, so no empty guide line or invisible tab stop remains.
  if (flat && !flatBodyHasContent(agent, fallbackLabel)) return null
  const body = <SubagentCardBody agent={agent} flat={flat} interactive={false} fallbackLabel={fallbackLabel} outcomeId={outcomeId} sessionId={sessionId} />
  if (!match || !sessionId) return <div className={cn('min-w-0', !flat && SUBAGENT_ROW_CLASS)}>{body}</div>
  return (
    <ListCardButton
      variant={flat ? 'flush' : 'divided'}
      ariaLabel={subagentCardButtonName(agent)}
      // The name is the agent and its status; the outcome is reachable as the description, not repeated in the name.
      ariaDescribedBy={hasOutcome ? outcomeId : undefined}
      onClick={(event) => openSubagentInPanel(sessionId, match, event.currentTarget)}
    >
      {body}
    </ListCardButton>
  )
}

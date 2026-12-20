// An agent's name on every surface that lists agents (ADR 0003, FR-752): the display name, then its title in muted text,
// cut off on one line, with the OMP id in the tooltip while a persona is shown. Text only, so a Silly name or title
// reads the same to a screen reader; a row with no persona draws its plain name as before.
import { TruncatedText } from '@/components/TruncatedText'
import { cn } from '@/lib/utils'

interface PersonaNameProps {
  /** The persona's display name, or the agent's own name when it has no persona. */
  displayName: string
  /** The persona's title; present only while a persona is shown. */
  title?: string
  /** The name OMP knows the agent by; the tooltip shows it next to a persona. */
  ompId?: string
  /** True while the button holding this name has keyboard focus. */
  focused?: boolean
  className?: string
  /** Extra classes for the muted title, for example to hide it in a narrow container whose row shows it elsewhere. */
  titleClassName?: string
  /** Told whether the keyboard-focus tooltip is open (a stable function), so a sibling glyph tooltip can yield to it. */
  onFocusOpenChange?: (open: boolean) => void
  /** An extra tooltip line, for example that the agent runs in the background; shown whenever the name tooltip opens. */
  tooltipFooter?: string
}

/** The tooltip for a persona: who it is, and the OMP id the agent is known by. */
export function personaTooltip({ displayName, title, ompId }: Pick<PersonaNameProps, 'displayName' | 'title' | 'ompId'>): string {
  if (!title) return displayName
  return ompId ? `${displayName}, ${title} (OMP id: ${ompId})` : `${displayName}, ${title}`
}

export function PersonaName({ displayName, title, ompId, focused, onFocusOpenChange, tooltipFooter, className, titleClassName }: PersonaNameProps) {
  const hasPersona = Boolean(title)
  return (
    <TruncatedText tooltip={personaTooltip({ displayName, title, ompId })} alwaysTooltip={hasPersona && Boolean(ompId)} focused={focused} onFocusOpenChange={onFocusOpenChange} tooltipFooter={tooltipFooter} className={className}>
      {displayName}
      {hasPersona && <span className={cn('font-normal text-muted-foreground', titleClassName)}>{`, ${title}`}</span>}
    </TruncatedText>
  )
}

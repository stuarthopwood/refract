// An agent's name on every surface that lists agents (ADR 0003, FR-752): the display name, then its title in muted text,
// cut off on one line, with the OMP id in the tooltip while a persona is shown. Text only, so a Silly name or title
// reads the same to a screen reader; a row with no persona draws its plain name as before.
import type { ReactNode } from 'react'
import { TruncatedText } from '@/components/TruncatedText'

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
  /** What follows the name inside the same truncated line (for example a Background marker). */
  children?: ReactNode
}

/** The tooltip for a persona: who it is, and the OMP id the agent is known by. */
export function personaTooltip({ displayName, title, ompId }: Pick<PersonaNameProps, 'displayName' | 'title' | 'ompId'>): string {
  if (!title) return displayName
  return ompId ? `${displayName}, ${title} (OMP id: ${ompId})` : `${displayName}, ${title}`
}

export function PersonaName({ displayName, title, ompId, focused, className, children }: PersonaNameProps) {
  const hasPersona = Boolean(title)
  return (
    <TruncatedText tooltip={personaTooltip({ displayName, title, ompId })} alwaysTooltip={hasPersona && Boolean(ompId)} focused={focused} className={className}>
      {displayName}
      {hasPersona && <span className="font-normal text-muted-foreground">{`, ${title}`}</span>}
      {children}
    </TruncatedText>
  )
}

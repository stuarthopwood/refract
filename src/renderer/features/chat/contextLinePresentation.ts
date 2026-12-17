import { AudioLinesIcon, BellOffIcon, InfoIcon, ListChecksIcon, MicIcon, type LucideIcon } from 'lucide-react'
import type { ContextLineKind } from '../../../shared/contextLines'

/** The transcript kinds a Live conversation adds; they render like a context line but are stored items, not message prefixes. */
export type VoiceTurnKind = 'voice-user' | 'voice-agent'

export type PresentationKind = ContextLineKind | VoiceTurnKind

// The Away icon is the one the Away mode menu item shows (workingModeItems.model.ts).
export const CONTEXT_PRESENTATION = {
  away: { icon: BellOffIcon, label: 'Away Mode:' },
  checklist: { icon: ListChecksIcon, label: 'Refract:' },
  refract: { icon: InfoIcon, label: 'Refract:' },
  'voice-user': { icon: MicIcon, label: 'You said (voice):' },
  'voice-agent': { icon: AudioLinesIcon, label: 'Gemini (voice):' }
} as const satisfies Record<PresentationKind, { icon: LucideIcon; label: string }>

/** A spoken turn reads as plain text, so it takes no severity tint. */
export function isVoiceTurnKind(kind: PresentationKind): kind is VoiceTurnKind {
  return kind === 'voice-user' || kind === 'voice-agent'
}

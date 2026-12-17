import { Link2Icon, SignalHighIcon, SignalIcon, SignalLowIcon, SignalMediumIcon, SignalZeroIcon, type LucideIcon } from 'lucide-react'
import type { ThinkingLevel } from '../../../shared/ipc-model'
import { MODEL_NOT_KNOWN } from '@/lib/modelDisplay'
import { chipText, chipTooltip, type ChipTooltipInput } from './roleModelText'

/** The glyph for each Reasoning level in the merged menu. */
export const LEVEL_ICON: Record<ThinkingLevel, LucideIcon> = {
  inherit: Link2Icon,
  off: SignalZeroIcon,
  minimal: SignalLowIcon,
  low: SignalLowIcon,
  medium: SignalMediumIcon,
  high: SignalHighIcon,
  xhigh: SignalIcon,
  max: SignalIcon
}

/** The mode's name without the word "mode": "Plan mode" reads "Plan", "Director mode · Strict" reads "Director · Strict". */
export function shortModeName(label: string): string {
  return label.replace(/\s+mode\b/i, '')
}

export interface PillTextParts {
  /** The working mode's label, with Strict spelled out for Director so colour is never the only cue. */
  modeLabel: string
  /** The role or pinned model as shown now (or next, while a change is queued). */
  role: string | null
  /** The Reasoning level's label, or null when no level is reported. */
  reasoning: string | null
}

/** The trigger's visible text, "Plan · Slow · Medium", leaving out the parts that do not apply. */
export function composerPillText({ modeLabel, role, reasoning }: PillTextParts): string {
  return [shortModeName(modeLabel), role, reasoning].filter(Boolean).join(' · ')
}

/** The role part of the text, or null before any role or model is known. */
export function roleText(shown: { roleLabel: string | null; model: string | null }): string | null {
  const text = chipText(shown)
  return text === MODEL_NOT_KNOWN ? null : text
}

/** Reasoning is shown only for a level the agent reported or a queued one; "not reported" states carry no value. */
export function reasoningText(label: string | null, nextLabel: string | null): string | null {
  const text = nextLabel ?? label
  return text && !/^reasoning\b/i.test(text) ? text : null
}

export interface PillTooltipParts {
  modeLabel: string
  pendingModeLabel: string | null
  role: ChipTooltipInput
  reasoning: string | null
  nextReasoning: string | null
  stopped: boolean
}

/** The tooltip and the full detail behind the text: mode, role with its model, reasoning, and anything queued. */
export function composerPillTooltip({ modeLabel, pendingModeLabel, role, reasoning, nextReasoning, stopped }: PillTooltipParts): string {
  const mode = `Mode: ${shortModeName(modeLabel)}${pendingModeLabel ? `, ${pendingModeLabel}` : ''}.`
  const level = nextReasoning ? `Reasoning: ${reasoning ?? 'not reported'}, ${nextReasoning} ${stopped ? 'when the agent starts' : 'on next turn'}.` : reasoning ? `Reasoning: ${reasoning}.` : ''
  return [mode, chipTooltip(role), level].filter(Boolean).join(' ')
}

/** The Reasoning item's hint: the level waiting for the next turn says so in words. */
export function reasoningItemHint(level: string, nextLevel: string | null): string | undefined {
  return level === nextLevel ? 'Applies next turn' : undefined
}

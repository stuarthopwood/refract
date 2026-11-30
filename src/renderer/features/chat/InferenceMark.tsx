import { EqualApproximatelyIcon } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { OUTSET_FOCUS_OUTLINE_CLASS } from '@/components/ui/focus-classes'

/** The tooltip text and the accessible name of the mark. */
export const INFERRED_LABEL = 'Inferred, not directly observed'

// The 24px hit area is a pseudo-element, so the mark itself adds no line height to the sentence.
const MARK_CLASS =
  `relative inline-block align-[-0.15em] rounded-sm after:absolute after:-inset-y-1 after:inset-x-0 after:content-[""] ${OUTSET_FOCUS_OUTLINE_CLASS}`

interface InferenceMarkProps {
  /** True while the message streams or sits inside a control: no tab stop and no tooltip, like every other link there. */
  inert: boolean
}

/** The icon an `[INFERENCE]` tag renders as (#2044); the hidden raw token keeps a selection copy faithful. */
export function InferenceMark({ inert }: InferenceMarkProps) {
  const mark = (
    <span
      role="img"
      aria-label={INFERRED_LABEL}
      aria-describedby={undefined}
      title={inert ? INFERRED_LABEL : undefined}
      tabIndex={inert ? undefined : 0}
      className={MARK_CLASS}
    >
      <EqualApproximatelyIcon aria-hidden className="size-3.5 text-severity-warning" />
      <span className="sr-only">[INFERENCE]</span>
    </span>
  )
  if (inert) return mark
  return (
    <Tooltip>
      <TooltipTrigger asChild>{mark}</TooltipTrigger>
      <TooltipContent>{INFERRED_LABEL}</TooltipContent>
    </Tooltip>
  )
}

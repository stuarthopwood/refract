// A tooltip on a decorative, non-focusable glyph (ADR 0003): it opens on the glyph's own hover and while the button that holds
// it has keyboard focus (`useFocusVisibleWithin`). The glyph is `aria-hidden`, so the holder must carry the same meaning as
// text a screen reader reads; the tooltip is a sighted-user extra and adds no description of its own.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface HoverFocusTooltipProps {
  tooltip: string
  /** True while the button holding this glyph has keyboard focus. */
  focused: boolean
  className?: string
  children: ReactNode
}

export function HoverFocusTooltip({ tooltip, focused, className, children }: HoverFocusTooltipProps) {
  const glyphRef = useRef<HTMLSpanElement>(null)
  const [hovered, setHovered] = useState(false)
  // Escape dismisses a focus-opened tooltip without moving focus (WCAG 1.4.13); it stays dismissed until focus leaves.
  const [dismissed, setDismissed] = useState(false)
  // A glyph a container query hides (`display: none`) has no box: its tooltip must not open for keyboard focus, which would anchor it at the corner.
  const [hasBox, setHasBox] = useState(true)
  useLayoutEffect(() => {
    setHasBox(glyphRef.current === null || glyphRef.current.getClientRects().length > 0)
  }, [focused])
  if (dismissed && !focused) setDismissed(false)
  return (
    <Tooltip open={hovered || (focused && hasBox && !dismissed)} onOpenChange={setHovered}>
      <TooltipTrigger asChild aria-describedby={undefined}>
        <span ref={glyphRef} aria-hidden="true" className={className}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent className="break-words" onEscapeKeyDown={() => setDismissed(true)}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

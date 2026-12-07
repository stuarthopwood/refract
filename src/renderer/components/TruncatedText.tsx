// One-line text that cuts off with an ellipsis and shows the whole value in the shared Tooltip, but only when it is
// actually cut off, so a short name never grows a pointless tooltip. The text stays in the DOM, so the accessible name
// is unchanged and the tooltip is a sighted-user extra. The text is not focusable, so a button that holds it passes its
// keyboard focus in (`useFocusVisibleWithin`) and the tooltip opens for a keyboard user too.
import { useEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/** The tooltip opens only when it was asked to and the text is wider than its box (or `always`: it carries more than the text); no element means nothing to measure. */
export function shouldOpenTooltip(open: boolean, element: { scrollWidth: number; clientWidth: number } | null, always = false): boolean {
  if (!open || element === null) return false
  return always || element.scrollWidth > element.clientWidth
}

/** Whether keyboard focus is inside the element these handlers go on; a click's focus does not count. */
export function useFocusVisibleWithin() {
  const [focused, setFocused] = useState(false)
  const focusProps = {
    onFocus: (event: FocusEvent<HTMLElement>) => setFocused(event.currentTarget.matches(':focus-visible')),
    onBlur: () => setFocused(false)
  }
  return { focused, focusProps }
}

interface TruncatedTextProps {
  /** The full text the tooltip shows. Untrusted, rendered as plain text. */
  tooltip: string
  children: ReactNode
  className?: string
  /** True while the button holding this text has keyboard focus. */
  focused?: boolean
  /** Opens the tooltip even when the text fits, for a tooltip that says more than the text does. */
  alwaysTooltip?: boolean
}

export function TruncatedText({ tooltip, children, className, focused = false, alwaysTooltip = false }: TruncatedTextProps) {
  const textRef = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  // The element is measured when the tooltip would open: a width that changed since the render is still right.
  const handleOpenChange = (next: boolean) => setOpen(shouldOpenTooltip(next, textRef.current, alwaysTooltip))
  useEffect(() => {
    setOpen(shouldOpenTooltip(focused, textRef.current, alwaysTooltip))
  }, [focused, alwaysTooltip])
  return (
    <Tooltip open={open} onOpenChange={handleOpenChange}>
      <TooltipTrigger asChild aria-describedby={undefined}>
        <span ref={textRef} className={cn('block min-w-0 truncate', className)}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent className="break-words">{tooltip}</TooltipContent>
    </Tooltip>
  )
}

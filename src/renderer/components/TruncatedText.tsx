// One-line text that cuts off with an ellipsis and shows the whole value in the shared Tooltip, but only when it is
// actually cut off, so a short name never grows a pointless tooltip. The text stays in the DOM, so the accessible name
// is unchanged and the tooltip is a sighted-user extra. The text is not focusable, so a button that holds it passes its
// keyboard focus in (`useFocusVisibleWithin`) and the tooltip opens for a keyboard user too.
import { useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react'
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
  /** Told whether the keyboard-focus tooltip is open, each time focus arrives or leaves; pass a stable function (a state setter) so a sibling glyph tooltip can yield to it. */
  onFocusOpenChange?: (open: boolean) => void
  /** An extra line under the tooltip text, for what a sibling glyph tooltip would say while this one holds the keyboard focus. */
  tooltipFooter?: string
}

/** A row with a truncatable name and a decorative glyph tooltip: on keyboard focus only one opens, the name's whenever it opens (cut off, or `alwaysTooltip`), else the glyph's. */
export function useFocusTooltipOwner(focused: boolean) {
  const [nameOpen, setNameOpen] = useState(false)
  return { onNameFocusOpenChange: setNameOpen, glyphFocused: focused && !nameOpen }
}

export function TruncatedText({ tooltip, children, className, focused = false, alwaysTooltip = false, onFocusOpenChange, tooltipFooter }: TruncatedTextProps) {
  const textRef = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  // The element is measured when the tooltip would open: a width that changed since the render is still right.
  const handleOpenChange = (next: boolean) => setOpen(shouldOpenTooltip(next, textRef.current, alwaysTooltip))
  // Before paint, so the glyph tooltip never shows for one frame before it learns the name tooltip took the focus.
  useLayoutEffect(() => {
    const next = shouldOpenTooltip(focused, textRef.current, alwaysTooltip)
    setOpen(next)
    onFocusOpenChange?.(next)
  }, [focused, alwaysTooltip, onFocusOpenChange])
  return (
    <Tooltip open={open} onOpenChange={handleOpenChange}>
      <TooltipTrigger asChild aria-describedby={undefined}>
        <span ref={textRef} className={cn('block min-w-0 truncate', className)}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent className="break-words">
        {tooltipFooter ? (
          <span className="flex flex-col">
            {tooltip}
            <span className="mt-1 text-xs">{tooltipFooter}</span>
          </span>
        ) : (
          tooltip
        )}
      </TooltipContent>
    </Tooltip>
  )
}

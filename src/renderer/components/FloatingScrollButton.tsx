import * as React from 'react'
import { IconButton } from '@/components/IconButton'
import { FLOATING_ICON_BUTTON_CLASS } from '@/components/ui/message-scroller'
import { cn } from '@/lib/utils'

type FloatingScrollButtonProps = Omit<React.ComponentProps<typeof IconButton>, 'variant' | 'inert' | 'ref'> & {
  /** Which edge of the scroller the button floats on; it slides out towards that edge when hidden. */
  edge: 'start' | 'end'
  /** Hidden is `inert` and invisible, so it is neither a Tab stop nor a click target. */
  hidden: boolean
  /** Where focus goes when the button hides while it holds focus, so it never drops to the body. */
  returnFocusTo?: React.RefObject<HTMLElement | null>
}

const SHARED_CLASS = 'absolute inset-e-6 transition-[translate,scale,opacity] duration-200 motion-reduce:transition-none'
const HIDDEN_CLASS = 'pointer-events-none scale-95 opacity-0 duration-400 ease-[cubic-bezier(0.7,0,0.84,0)]'
const VISIBLE_CLASS = 'translate-y-0 scale-100 opacity-100 ease-[cubic-bezier(0.23,1,0.32,1)]'

/** The floating Scroll to top and Scroll to end buttons of a transcript: one look, one fade, one inert and focus rule (#468). Render inside the scroller's relatively positioned root. */
export function FloatingScrollButton({ edge, hidden, returnFocusTo, className, children, ...props }: FloatingScrollButtonProps) {
  const buttonRef = React.useRef<HTMLButtonElement>(null)

  React.useLayoutEffect(() => {
    if (!hidden || document.activeElement !== buttonRef.current) return
    returnFocusTo?.current?.focus({ preventScroll: true })
  }, [hidden, returnFocusTo])

  return (
    <IconButton
      ref={buttonRef}
      variant="ghost"
      inert={hidden}
      className={cn(
        FLOATING_ICON_BUTTON_CLASS,
        SHARED_CLASS,
        edge === 'end' ? 'bottom-4' : 'top-4',
        hidden ? cn(HIDDEN_CLASS, edge === 'end' ? 'translate-y-full' : '-translate-y-full') : VISIBLE_CLASS,
        className
      )}
      side="left"
      {...props}
    >
      {children}
    </IconButton>
  )
}

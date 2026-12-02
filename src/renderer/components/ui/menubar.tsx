import * as React from 'react'
import { INSET_FOCUS_OUTLINE_CLASS } from '@/components/ui/focus-classes'
import { cn } from '@/lib/utils'

const MENU_BAR_CLASS = 'flex items-center gap-1 px-2 text-sm'

/** Item look for a bar whose items each open a menu: hover and open state share one fill, focus is an inset outline. */
export const MENU_BAR_ITEM_CLASS = cn(
  'flex items-center self-stretch px-2 hover:bg-accent aria-expanded:bg-accent forced-colors:aria-expanded:outline-2 forced-colors:aria-expanded:-outline-offset-2 forced-colors:aria-expanded:outline-solid forced-colors:aria-expanded:outline-[Highlight]',
  INSET_FOCUS_OUTLINE_CLASS
)

export interface MenuBarKeyInput {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  defaultPrevented: boolean
  /** Index of the event target among the bar's own items, or -1 when it is not one (portalled menu content). */
  currentIndex: number
  count: number
}

/** Index of the item that takes focus for a bar key, wrapping Left and Right, or null when the bar leaves the event alone. */
export function menuBarTargetIndex({ key, altKey, ctrlKey, metaKey, defaultPrevented, currentIndex, count }: MenuBarKeyInput): number | null {
  if (defaultPrevented || altKey || ctrlKey || metaKey || currentIndex < 0 || count === 0) return null
  switch (key) {
    case 'ArrowRight':
      return (currentIndex + 1) % count
    case 'ArrowLeft':
      return (currentIndex - 1 + count) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

type MenuBarProps = Omit<React.ComponentPropsWithoutRef<'div'>, 'role' | 'aria-label'> & {
  'aria-label': string
}

/** Horizontal `role="menubar"` that moves focus between its `MenuBarItem`s with Left, Right, Home and End. */
export const MenuBar = React.forwardRef<HTMLDivElement, MenuBarProps>(function MenuBar({ className, onKeyDown, ...props }, ref) {
  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    onKeyDown?.(event)
    // React bubbles events from portalled content (an open Radix menu) through the tree; only the bar's own DOM items count.
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'))
    const next = menuBarTargetIndex({
      key: event.key,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      defaultPrevented: event.defaultPrevented,
      currentIndex: items.indexOf(event.target as HTMLElement),
      count: items.length
    })
    if (next === null) return
    event.preventDefault()
    items[next]?.focus()
  }

  return <div ref={ref} role="menubar" className={cn(MENU_BAR_CLASS, className)} onKeyDown={handleKeyDown} {...props} />
})

type MenuBarItemProps = Omit<React.ComponentPropsWithoutRef<'button'>, 'role' | 'type'> & {
  /** Secondary text after the label, such as a shortcut; hidden from assistive technology (pair it with `aria-keyshortcuts`). */
  trailing?: React.ReactNode
}

/** A `role="menuitem"` button in a `MenuBar`; spread props reach the button so a Radix trigger can wrap it with `asChild`. */
export const MenuBarItem = React.forwardRef<HTMLButtonElement, MenuBarItemProps>(function MenuBarItem({ className, trailing, children, ...props }, ref) {
  return (
    <button ref={ref} type="button" role="menuitem" className={cn(MENU_BAR_ITEM_CLASS, trailing !== undefined && 'gap-2', className)} {...props}>
      {children}
      {trailing !== undefined && (
        <span aria-hidden className="text-muted-foreground">
          {trailing}
        </span>
      )}
    </button>
  )
})

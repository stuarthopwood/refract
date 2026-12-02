import * as React from 'react'
import { INSET_FOCUS_OUTLINE_CLASS } from '@/components/ui/focus-classes'
import { cn } from '@/lib/utils'

const MENU_BAR_CLASS = 'flex items-center gap-1 px-2 text-sm'

/** Item look for a bar whose items each open a menu: hover and open state share one fill, focus is an inset outline. */
export const MENU_BAR_ITEM_CLASS = cn('flex items-center self-stretch px-2 hover:bg-accent aria-expanded:bg-accent', INSET_FOCUS_OUTLINE_CLASS)

/** Index of the item that takes focus for a bar key, wrapping Left and Right, or null for a key the bar ignores. */
export function menuBarTargetIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null
  switch (key) {
    case 'ArrowRight':
      return (current + 1) % count
    case 'ArrowLeft':
      return (current - 1 + count) % count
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
    if (event.defaultPrevented) return
    // React bubbles events from portalled content (an open Radix menu) through the tree; only the bar's own DOM items count.
    const target = event.target as HTMLElement
    if (!event.currentTarget.contains(target)) return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'))
    const current = items.indexOf(target)
    if (current < 0) return
    const next = menuBarTargetIndex(event.key, current, items.length)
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

import * as React from "react"
import { ChevronDownIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

/** A primary action joined to a chevron that opens a menu of related actions (#1140). The menu's
 * items are the caller's own `DropdownMenu*` children. Radix opens the menu on Enter, Space and
 * ArrowDown (so Alt+Down too) and returns focus to the chevron on Esc; the Menu key is added here.
 * Without `menu` children it renders the plain button alone. `loading` and `blocked` keep both
 * buttons focusable (`aria-disabled`, not `disabled`) and inert, so a screen reader still finds them. */
function SplitButton({
  children,
  menu,
  menuLabel,
  onClick,
  buttonRef,
  disabled,
  loading = false,
  blocked = false,
  describedBy,
  size = "sm",
  variant = "default",
  className,
}: {
  children: React.ReactNode
  menu?: React.ReactNode
  /** Accessible name of the chevron, for example "More approve options". */
  menuLabel: string
  onClick: () => void
  /** Ref to the primary button, so a dialog it opens can return focus there. */
  buttonRef?: React.Ref<HTMLButtonElement>
  disabled?: boolean
  /** An action is running: the primary shows a spinner and `aria-busy`, and neither button acts. */
  loading?: boolean
  /** The action is unavailable but its reason is on screen: `aria-disabled` plus `aria-describedby`, no real `disabled`. */
  blocked?: boolean
  /** Id of the element that explains `blocked`. */
  describedBy?: string
  size?: "sm" | "default"
  variant?: "default" | "outline" | "secondary"
  className?: string
}) {
  const [open, setOpen] = React.useState(false)
  const inert = loading || blocked
  const blockedProps = blocked ? { "aria-disabled": true, "aria-describedby": describedBy } : {}
  const primaryClick = blocked ? undefined : onClick
  if (!menu) {
    return (
      <Button
        ref={buttonRef}
        size={size}
        variant={variant}
        disabled={disabled}
        loading={loading}
        {...blockedProps}
        onClick={primaryClick}
        className={cn(blocked && "opacity-50", className)}
      >
        {children}
      </Button>
    )
  }
  return (
    <div data-slot="split-button" className={cn("inline-flex items-stretch", className)}>
      <Button
        ref={buttonRef}
        size={size}
        variant={variant}
        disabled={disabled}
        loading={loading}
        {...blockedProps}
        onClick={primaryClick}
        className={cn("rounded-r-none", blocked && "opacity-50")}
      >
        {children}
      </Button>
      <DropdownMenu open={open && !inert} onOpenChange={(next) => setOpen(next && !inert)}>
        <DropdownMenuTrigger asChild>
          <Button
            size={size === "sm" ? "icon-sm" : "icon"}
            variant={variant}
            disabled={disabled}
            aria-label={menuLabel}
            {...(inert ? { "aria-disabled": true } : {})}
            {...blockedProps}
            className={cn("rounded-l-none border-l border-l-primary-foreground/30", inert && "opacity-50")}
            onKeyDown={(event) => {
              if (event.key === "ContextMenu") {
                event.preventDefault()
                setOpen(!inert)
              }
            }}
          >
            <ChevronDownIcon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">{menu}</DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

export { SplitButton }

import * as React from "react"
import { cn } from "@/lib/utils"
import { keyboardMenuAnchor } from "@/lib/menuAnchor"
import { ContextMenu as ContextMenuPrimitive } from "radix-ui"
import { ChevronRightIcon, CheckIcon, type LucideIcon } from "lucide-react"
import { isMenuOpen, useExclusiveMenu } from "@/components/ui/exclusive-menu"
import { MenuItemIcon } from "@/components/ui/menu-item-icon"
import { RADIO_DOT_CLASS, RADIO_RING_CLASS } from "@/components/ui/radio-group"
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DESTRUCTIVE_CLASS,
  MENU_CONTENT_CLASS,
  MENU_LABEL_CLASS,
  MENU_SEPARATOR_CLASS,
  MENU_SUB_CONTENT_CLASS,
  MENU_SUB_TRIGGER_CLASS,
  CHECKED_ITEM_CLASS,
} from "@/components/ui/menu-item-classes"

function ContextMenu({
  open: openProp,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  const menu = useExclusiveMenu(openProp, undefined, onOpenChange)
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} open={menu.open} onOpenChange={menu.onOpenChange} />
}

let reanchoring = false

// A keyboard-raised contextmenu (Shift+F10, Menu key) reports (0, 0); Radix anchors at the event point, so replay it at the caret or the focused element's corner.
function reanchorKeyboardMenu(event: React.MouseEvent<HTMLElement>) {
  const target = event.target
  if (reanchoring || event.clientX !== 0 || event.clientY !== 0 || !(target instanceof Element)) return
  event.preventDefault()
  event.stopPropagation()
  const { x, y } = keyboardMenuAnchor(target)
  reanchoring = true
  try {
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }))
  } finally {
    reanchoring = false
  }
}

function ContextMenuTrigger({
  className,
  onContextMenuCapture,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      className={cn("select-none", className)}
      onContextMenuCapture={(event) => {
        onContextMenuCapture?.(event)
        if (!event.defaultPrevented) reanchorKeyboardMenu(event)
      }}
      {...props}
    />
  )
}

function ContextMenuGroup({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Group>) {
  return (
    <ContextMenuPrimitive.Group data-slot="context-menu-group" {...props} />
  )
}

function ContextMenuPortal({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Portal>) {
  return (
    <ContextMenuPrimitive.Portal data-slot="context-menu-portal" {...props} />
  )
}

function ContextMenuSub({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Sub>) {
  return <ContextMenuPrimitive.Sub data-slot="context-menu-sub" {...props} />
}

function ContextMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.RadioGroup>) {
  return (
    <ContextMenuPrimitive.RadioGroup
      data-slot="context-menu-radio-group"
      {...props}
    />
  )
}

function ContextMenuContent({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left"
}) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        data-slot="context-menu-content"
        className={cn("max-h-(--radix-context-menu-content-available-height) origin-(--radix-context-menu-content-transform-origin) overflow-y-auto duration-[var(--motion-fast)] ease-[var(--ease-out)]", MENU_CONTENT_CLASS, className )}
        {...props}
        onCloseAutoFocus={(event) => {
          props.onCloseAutoFocus?.(event)
          if (isMenuOpen()) event.preventDefault()
        }}
      />
    </ContextMenuPrimitive.Portal>
  )
}

function ContextMenuItem({
  className,
  inset,
  variant = "default",
  icon,
  busy,
  children,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & {
  inset?: boolean
  icon?: LucideIcon
  busy?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "group/context-menu-item",
        MENU_ITEM_CLASS,
        MENU_ITEM_DESTRUCTIVE_CLASS,
        className
      )}
      {...props}
    >
      {props.asChild ? children : <><MenuItemIcon icon={icon} busy={busy} />{children}</>}
    </ContextMenuPrimitive.Item>
  )
}

function ContextMenuSubTrigger({
  className,
  inset,
  children,
  icon,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubTrigger> & {
  inset?: boolean
  icon?: LucideIcon
}) {
  return (
    <ContextMenuPrimitive.SubTrigger
      data-slot="context-menu-sub-trigger"
      data-inset={inset}
      className={cn(MENU_SUB_TRIGGER_CLASS, className)}
      {...props}
    >
      <MenuItemIcon icon={icon} />
      {children}
      <ChevronRightIcon className="ml-auto" />
    </ContextMenuPrimitive.SubTrigger>
  )
}

function ContextMenuSubContent({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
  return (
    <ContextMenuPrimitive.SubContent
      data-slot="context-menu-sub-content"
      className={cn("origin-(--radix-context-menu-content-transform-origin) duration-[var(--motion-fast)] ease-[var(--ease-out)]", MENU_SUB_CONTENT_CLASS, className )}
      {...props}
    />
  )
}

function ContextMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  icon,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.CheckboxItem> & {
  inset?: boolean
  icon?: LucideIcon
}) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      data-slot="context-menu-checkbox-item"
      data-inset={inset}
      className={cn(MENU_ITEM_CLASS, CHECKED_ITEM_CLASS, "pr-8", className)}
      checked={checked}
      {...props}
    >
      <span className="pointer-events-none absolute right-2">
        <ContextMenuPrimitive.ItemIndicator>
          <CheckIcon className="text-current" />
        </ContextMenuPrimitive.ItemIndicator>
      </span>
      <MenuItemIcon icon={icon} />
      {children}
    </ContextMenuPrimitive.CheckboxItem>
  )
}

function ContextMenuRadioItem({
  className,
  children,
  inset,
  icon,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.RadioItem> & {
  inset?: boolean
  icon?: LucideIcon
}) {
  return (
    <ContextMenuPrimitive.RadioItem
      data-slot="context-menu-radio-item"
      data-inset={inset}
      className={cn("group/radio-item", MENU_ITEM_CLASS, CHECKED_ITEM_CLASS, className)}
      {...props}
    >
      <span
        aria-hidden
        className={cn(RADIO_RING_CLASS, "forced-colors:group-data-[state=checked]/radio-item:border-[Highlight]")}
      >
        <ContextMenuPrimitive.ItemIndicator className={cn(RADIO_DOT_CLASS, "bg-accent-text")} />
      </span>
      <MenuItemIcon icon={icon} />
      {children}
    </ContextMenuPrimitive.RadioItem>
  )
}

function ContextMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Label> & {
  inset?: boolean
}) {
  return (
    <ContextMenuPrimitive.Label
      data-slot="context-menu-label"
      data-inset={inset}
      className={cn(MENU_LABEL_CLASS, className)}
      {...props}
    />
  )
}

function ContextMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn(MENU_SEPARATOR_CLASS, className)}
      {...props}
    />
  )
}

function ContextMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="context-menu-shortcut"
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground group-focus/context-menu-item:text-accent-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuRadioItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuGroup,
  ContextMenuPortal,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuRadioGroup,
}

import type { LucideIcon } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"

/** Leading 16px icon for a menu item (#1405). Colour comes from `MENU_ICON_CLASS` on the item. In a menu where some items have no icon, pass `inset` to those so labels still align. `busy` swaps the icon for the shared spinner while the item's work runs. */
export function MenuItemIcon({ icon: Icon, busy }: { icon?: LucideIcon; busy?: boolean }) {
  if (busy) return <Spinner className="size-4 shrink-0" />
  return Icon ? <Icon aria-hidden className="size-4 shrink-0" /> : null
}

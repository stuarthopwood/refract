import { UserRoundCogIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** The accessible part the sidebar row's name carries, so its compact marker can stay decorative. */
export const MANAGER_ACCESSIBLE_PART = 'Manager'

const MANAGER_HINT = 'A Manager takes side questions only. Use Tell the Director to give an instruction.'

// FR-717: the one "Manager" marker. A chip by default (Manage sessions row); `compact` is the plain
// muted label for the dense sidebar row, whose accessible name already says "Manager". `focusable`
// (the chat header, where the chip is not inside another control) makes the chip a tab stop that
// explains the mode on focus as well as on hover.
export function ManagerMarker({ compact = false, focusable = false }: { compact?: boolean; focusable?: boolean }) {
  if (compact) {
    return (
      <span aria-hidden className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
        <UserRoundCogIcon className="size-4" />
        Manager
      </span>
    )
  }
  const chip = (
    <Badge variant="secondary" className="shrink-0" tabIndex={focusable ? 0 : undefined}>
      <UserRoundCogIcon aria-hidden className="size-4" />
      Manager
    </Badge>
  )
  if (!focusable) return chip
  return (
    <Tooltip>
      <TooltipTrigger asChild>{chip}</TooltipTrigger>
      <TooltipContent>{MANAGER_HINT}</TooltipContent>
    </Tooltip>
  )
}

import { ArrowDownWideNarrowIcon } from 'lucide-react'
import { ActiveDot } from '@/components/ActiveDot'
import { IconButton } from '@/components/IconButton'
import { TOOLBAR_BUTTON_CLASS } from '@/components/toolbarButtonClass'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { useSessionListStore } from '@/state'
import { SESSION_SORTS, sessionSortOf } from '../../../shared/model'
import { SESSION_SORT_LABELS } from './sessionSort'

// The Projects header's Sort control: the order applies inside each Project group, never to the Projects themselves.
export function SessionSortMenu() {
  const sort = useSessionListStore((state) => state.sort)
  const setSort = useSessionListStore((state) => state.setSort)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton size="icon-xs" side="right" label={`Sort sessions, ${SESSION_SORT_LABELS[sort]}`} className={cn('relative', TOOLBAR_BUTTON_CLASS)}>
          <ArrowDownWideNarrowIcon aria-hidden />
          {sort !== 'recent' && <ActiveDot />}
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>Sort by</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={sort} onValueChange={(next) => setSort(sessionSortOf(next))} aria-label="Sort sessions by">
          {SESSION_SORTS.map((order) => (
            <DropdownMenuRadioItem key={order} value={order}>
              {SESSION_SORT_LABELS[order]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

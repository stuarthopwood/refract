import type { ReactNode, Ref } from 'react'
import { useId } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ValueCrossfade } from '@/components/ValueCrossfade'
import { cn } from '@/lib/utils'
import { PICKER_TRIGGER_CLASS } from '../features/chat/pickerShared'

export interface ModePillItem<T extends string> {
  value: T
  label: string
  hint: string
  icon: LucideIcon
  /** Cannot be chosen. With a `disabledReason` the item stays focusable so keyboard users reach it and hear why; without one it is natively disabled. */
  disabled?: boolean
  /** Shown as a tooltip on hover and focus and read as the item's accessible description. */
  disabledReason?: string
}

interface ModePillProps<T extends string> {
  scope: string
  /** Names the control for assistive tech, e.g. "approval mode". */
  noun: string
  items: ModePillItem<T>[]
  value: T
  /** Text for a queued switch, e.g. "Plan mode after this turn". */
  pendingLabel?: string | null
  /**
   * Replaces the current item's label on the trigger, for a state richer than the item name (a goal's objective).
   * It is clamped to one line, and the full text is the tooltip and the accessible name.
   */
  triggerLabel?: string
  /** What the `role="status"` region says when it is not the pending switch, e.g. a goal's new state. */
  announcement?: string
  /** For a caller that returns focus to the pill after something it opened or removed closes. */
  triggerRef?: Ref<HTMLButtonElement>
  onSelect: (value: T) => void
  className?: string
}

// Same look as the Session row menu's reasoned items: `aria-disabled` instead of `data-disabled`, which would drop pointer events and the tooltip.
const REASON_ITEM_CLASS = 'aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:forced-colors:text-[GrayText]'

/** The item a menu selection means, or undefined when it is disabled. Radix reports a reasoned (aria-disabled) item as chosen too, so the guard lives here. */
export function choosableItem<T extends string>(items: ModePillItem<T>[], next: string): ModePillItem<T> | undefined {
  const item = items.find((candidate) => candidate.value === next)
  return item && !item.disabled ? item : undefined
}

function Tip({ text, children }: { text: string | undefined; children: ReactNode }) {
  if (!text) return children
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  )
}

function PillItem<T extends string>({ item, reasonId }: { item: ModePillItem<T>; reasonId: string }) {
  const reason = item.disabled ? item.disabledReason : undefined
  const radio = (
    <DropdownMenuRadioItem
      value={item.value}
      icon={item.icon}
      disabled={item.disabled && reason === undefined ? true : undefined}
      aria-disabled={reason === undefined ? undefined : true}
      aria-describedby={reason === undefined ? undefined : reasonId}
      className={reason === undefined ? undefined : REASON_ITEM_CLASS}
      // A reasoned item is not natively disabled, so the menu would otherwise close on it.
      onSelect={(event) => {
        if (reason !== undefined) event.preventDefault()
      }}
    >
      <div className="flex flex-col gap-1 py-1">
        <span>{item.label}</span>
        <span className="text-xs text-muted-foreground">{item.hint}</span>
      </div>
    </DropdownMenuRadioItem>
  )
  if (reason === undefined) return radio
  return (
    <>
      <Tip text={reason}>{radio}</Tip>
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
    </>
  )
}

/** Single-choice composer pill with an icon, a label and a hint per item; used by the approval, working-mode and goal/prewalk pickers. */
export function ModePill<T extends string>({ scope, noun, items, value, pendingLabel, triggerLabel, announcement, triggerRef, onSelect, className }: ModePillProps<T>) {
  const idPrefix = useId()
  const current = items.find((item) => item.value === value) ?? items[0]!
  const CurrentIcon = current.icon
  const label = triggerLabel ?? current.label
  return (
    <DropdownMenu>
      <Tip text={triggerLabel}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="xs"
            aria-label={`${label}, ${noun}${pendingLabel ? `. ${pendingLabel}` : ''}`}
            className={cn(PICKER_TRIGGER_CLASS, triggerLabel && 'max-w-64', className)}
          >
            <CurrentIcon aria-hidden className="size-4" />
            <ValueCrossfade scope={scope} value={label} className={triggerLabel ? 'min-w-0 truncate' : undefined} />
            {pendingLabel && <span className="text-muted-foreground">&middot; {pendingLabel}</span>}
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            const chosen = choosableItem(items, next)
            if (chosen) onSelect(chosen.value)
          }}
        >
          {items.map((item) => (
            <PillItem key={item.value} item={item} reasonId={`${idPrefix}-${item.value}-reason`} />
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
      <span role="status" className="sr-only">{announcement ?? pendingLabel ?? ''}</span>
    </DropdownMenu>
  )
}

import type { KeyboardEvent, ReactNode, Ref } from 'react'
import { Fragment, useEffect, useId } from 'react'
import { ClockIcon, PinIcon, type LucideIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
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
  hint?: string
  icon: LucideIcon
  /** Cannot be chosen. With a `disabledReason` the item stays focusable so keyboard users reach it and hear why; without one it is natively disabled. */
  disabled?: boolean
  /** Shown as a tooltip on hover and focus and read as the item's accessible description. */
  disabledReason?: string
}

/** An extra labelled radio group in the menu, below the main group, with its own value and change handler. */
export interface ModePillSection<T extends string = string> {
  label: string
  items: ModePillItem<T>[]
  value: T
  // Method syntax keeps a `ModePillSection<WorkingMode>` assignable to a `ModePillSection` list.
  onSelect(value: T): void
}

/** An extra labelled section whose body the caller draws (a picker with its own keyboard model). Its keydown never reaches the menu, so menu typeahead and arrow roving stay out; Esc still closes the menu and returns focus to the trigger. */
export interface ModePillCustomSection {
  label: string
  render: () => ReactNode
  /** A menu item above the body: the arrow keys rove past the body, so this is how a keyboard user gets in. It runs `onSelect` and leaves the menu open. */
  entry?: { label: string; icon: LucideIcon; onSelect: () => void; ref?: Ref<HTMLDivElement> }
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
  /** Colours the trigger's icon and label `text-accent-secondary`; only the working-mode pill sets it. The name stays in the text, so colour is never the only cue. */
  marker?: boolean
  /** Labels the main group when `sections` follow it, e.g. "Mode". */
  menuLabel?: string
  /** Further sections below the main group, each under its own label and separator. The menu then scrolls past a capped height. */
  sections?: readonly (ModePillSection | ModePillCustomSection)[]
  className?: string
  /** Controls the menu; omit for an uncontrolled one. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Runs once each time the menu opens, after Radix has placed its own focus, so the caller can move it. */
  onMenuMounted?: () => void
  /** Replaces `triggerLabel` as the trigger's tooltip, for detail the label cannot carry. */
  tooltip?: string
  /** Marks the trigger as the composer control focus returns to when a sibling pill hides. */
  focusTarget?: boolean
  /** A change is waiting for the next turn: shows the clock glyph and says so in the accessible name. */
  queued?: boolean
  /** The value was picked directly rather than through a role: shows the pin glyph after the label. */
  pinned?: boolean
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
        {item.hint && <span className="text-xs text-muted-foreground">{item.hint}</span>}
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

function ItemGroup<T extends string>({ label, labelId, items, value, onSelect, idPrefix }: { label: string | undefined; labelId: string; items: ModePillItem<T>[]; value: T; onSelect: (value: T) => void; idPrefix: string }) {
  return (
    <>
      {label && <DropdownMenuLabel id={labelId}>{label}</DropdownMenuLabel>}
      <DropdownMenuRadioGroup
        aria-labelledby={label ? labelId : undefined}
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
    </>
  )
}

type MenuBodyProps<T extends string> = Pick<ModePillProps<T>, 'items' | 'value' | 'onSelect' | 'menuLabel' | 'sections'> & { idPrefix: string }

/** The menu's contents: the main radio group, then each extra section under a label and a separator. */
export function ModePillMenuBody<T extends string>({ items, value, onSelect, menuLabel, sections, idPrefix }: MenuBodyProps<T>) {
  return (
    <>
      <ItemGroup label={menuLabel} labelId={`${idPrefix}-main-label`} items={items} value={value} onSelect={onSelect} idPrefix={idPrefix} />
      {sections?.map((section, index) => {
        const sectionPrefix = `${idPrefix}-s${index}`
        const labelId = `${sectionPrefix}-label`
        return (
          <Fragment key={section.label}>
            <DropdownMenuSeparator />
            {'render' in section ? (
              <>
                <DropdownMenuLabel id={labelId}>{section.label}</DropdownMenuLabel>
                {section.entry && (
                  <DropdownMenuItem
                    icon={section.entry.icon}
                    ref={section.entry.ref}
                    onSelect={(event) => {
                      event.preventDefault()
                      section.entry?.onSelect()
                    }}
                  >
                    {section.entry.label}
                  </DropdownMenuItem>
                )}
                <div role="group" aria-labelledby={labelId} onKeyDown={(event: KeyboardEvent) => event.stopPropagation()}>
                  {section.render()}
                </div>
              </>
            ) : (
              <ItemGroup label={section.label} labelId={labelId} items={section.items} value={section.value} onSelect={section.onSelect} idPrefix={sectionPrefix} />
            )}
          </Fragment>
        )
      })}
    </>
  )
}

/** Calls `onMounted` one frame after it mounts, which is after Radix's own focus placement; the frame is cancelled on unmount. */
function OnMounted({ onMounted }: { onMounted: () => void }) {
  useEffect(() => {
    const raf = requestAnimationFrame(onMounted)
    return () => cancelAnimationFrame(raf)
    // Mount-only: the menu's content mounts afresh on every open, so this runs once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

/** Single-choice composer pill with an icon, a label and a hint per item; used by the approval, working-mode and goal/prewalk pickers. */
export function ModePill<T extends string>({ scope, noun, items, value, pendingLabel, triggerLabel, announcement, triggerRef, onSelect, marker, menuLabel, sections, className, open, onOpenChange, onMenuMounted, tooltip, focusTarget, queued, pinned }: ModePillProps<T>) {
  const idPrefix = useId()
  const current = items.find((item) => item.value === value) ?? items[0]!
  const CurrentIcon = current.icon
  const label = triggerLabel ?? current.label
  const markerClass = marker ? 'text-accent-secondary' : undefined
  const labelClass = cn(triggerLabel && 'min-w-0 truncate', markerClass) || undefined
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <Tip text={tooltip ?? triggerLabel}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="xs"
            aria-label={`${label}, ${noun}${pendingLabel ? `. ${pendingLabel}` : ''}${pinned ? '. Pinned model' : ''}${queued ? '. A change applies next turn' : ''}`}
            data-composer-mode-trigger={focusTarget ? '' : undefined}
            className={cn(PICKER_TRIGGER_CLASS, triggerLabel && 'max-w-64', className)}
          >
            <CurrentIcon aria-hidden className={cn('size-4', markerClass)} />
            <ValueCrossfade scope={scope} value={label} className={labelClass} />
            {pendingLabel && <span className="text-muted-foreground">&middot; {pendingLabel}</span>}
            {pinned && <PinIcon aria-hidden data-pinned-glyph className="size-4 shrink-0" />}
            {queued && <ClockIcon aria-hidden data-pending-glyph className="size-4 shrink-0 text-foreground" />}
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent
        align="start"
        className={sections ? 'max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto' : undefined}
      >
        {onMenuMounted && <OnMounted onMounted={onMenuMounted} />}
        <ModePillMenuBody items={items} value={value} onSelect={onSelect} menuLabel={menuLabel} sections={sections} idPrefix={idPrefix} />
      </DropdownMenuContent>
      <span role="status" className="sr-only">{announcement ?? pendingLabel ?? ''}</span>
    </DropdownMenu>
  )
}

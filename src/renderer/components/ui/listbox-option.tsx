import type { ReactNode } from 'react'
import { CheckIcon } from 'lucide-react'
import { RadioMark } from '@/components/ui/radio-group'
import { cn } from '@/lib/utils'

// Forced colours drop the bar and fill, so the highlighted row gets a `Highlight` outline (same as `MENU_FORCED_FOCUS_CLASS`).
const FORCED_ACTIVE_CLASS =
  'forced-colors:data-[active=true]:outline-(length:--focus-ring-width) forced-colors:data-[active=true]:outline-solid forced-colors:data-[active=true]:outline-offset-[-2px] forced-colors:data-[active=true]:outline-[color:Highlight]'

const OPTION_CLASS = `flex cursor-default items-center gap-2 px-2 py-1 text-sm aria-selected:font-medium aria-disabled:cursor-not-allowed aria-disabled:opacity-60 ${FORCED_ACTIVE_CLASS}`
const ACTIVE_CLASS =
  'bg-composer-control-open-bg text-composer-control-open-fg shadow-[inset_2px_0_0_0_var(--color-active-indicator)]'

export interface ListboxOptionProps {
  /** Highlighted by keyboard or pointer; the listbox's input owns the real focus. */
  active: boolean
  /** Chosen, as opposed to merely highlighted. */
  selected?: boolean
  disabled?: boolean
  /** `radio` draws a ring before the content, `check` a tick after it; both only show the `selected` state. */
  selectedMark?: 'none' | 'radio' | 'check'
  leading?: ReactNode
  trailing?: ReactNode
  /** Pointer moved over a row that is not yet active. */
  onActivate?: () => void
  onSelect?: () => void
  id?: string
  className?: string
  /** A muted second line under the content, clamped to two lines; its full text is the row's `title` and accessible description. */
  description?: string
  /** Overrides the `title` when the row needs a longer hint than the clamped description. */
  descriptionTitle?: string
  children: ReactNode
}

/** One option row for every listbox (composer menus, model pickers, filterable lists), so the look cannot drift. */
export function ListboxOption({
  active,
  selected = false,
  disabled,
  selectedMark = 'none',
  leading,
  trailing,
  onActivate,
  onSelect,
  id,
  className,
  description,
  descriptionTitle,
  children
}: ListboxOptionProps) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      data-active={active}
      aria-disabled={disabled || undefined}
      // Keeps focus where it is (the composer or the filter input) while the row is pressed.
      onMouseDown={(event) => event.preventDefault()}
      onClick={disabled ? undefined : onSelect}
      onMouseMove={disabled || active ? undefined : onActivate}
      title={description === undefined ? undefined : (descriptionTitle ?? description)}
      aria-describedby={description === undefined || !id ? undefined : `${id}-description`}
      className={cn(OPTION_CLASS, active && ACTIVE_CLASS, className)}
    >
      {leading}
      {selectedMark === 'radio' && <RadioMark checked={selected} />}
      {description === undefined ? (
        children
      ) : (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="break-words">{children}</span>
          <span id={id && `${id}-description`} className="line-clamp-2 text-xs font-normal text-muted-foreground">
            {description}
          </span>
        </span>
      )}
      {trailing}
      {selectedMark === 'check' && selected && <CheckIcon aria-hidden className="size-4 shrink-0" />}
    </div>
  )
}

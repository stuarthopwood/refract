import { useId, type ReactNode } from 'react'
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
  const generatedId = useId()
  // A blank description would add an empty, announced-as-nothing line and a useless tooltip.
  const text = description?.trim() ? description : undefined
  const descriptionId = `${id ?? generatedId}-description`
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
      title={text === undefined ? undefined : (descriptionTitle ?? text)}
      aria-describedby={text === undefined ? undefined : descriptionId}
      className={cn(OPTION_CLASS, active && ACTIVE_CLASS, className)}
    >
      {leading}
      {selectedMark === 'radio' && <RadioMark checked={selected} />}
      {text === undefined ? (
        children
      ) : (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="break-words">{children}</span>
          <span id={descriptionId} className={cn('line-clamp-2 text-xs font-normal', active ? 'text-current opacity-80' : 'text-muted-foreground')}>
            {text}
          </span>
        </span>
      )}
      {trailing}
      {selectedMark === 'check' && selected && <CheckIcon aria-hidden className="size-4 shrink-0" />}
    </div>
  )
}

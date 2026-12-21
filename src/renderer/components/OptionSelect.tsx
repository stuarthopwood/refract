// The shared "any or one of" select (ADR 0003): a compact select whose optional first item (`anyLabel`) clears the filter. Radix Select
// forbids an empty-string item value, so "any" gets a sentinel. Usage filters and the Gemini voice pickers use it.
import type { ReactNode } from 'react'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'

const ANY = '__any__'

export interface OptionSelectProps {
  /** Accessible name of the trigger. */
  label: string
  /** Text of the item (and the trigger) when nothing is chosen; omit it and the menu has no "any" item. */
  anyLabel?: string | undefined
  value: string | null | undefined
  options: string[]
  /** Labelled sections shown after `options`; a group with no options is left out. */
  groups?: { label: string; options: string[] }[]
  /** Display text for an option whose stored value is not fit to show (for example `main`). */
  optionLabel?(option: string): string
  /** Muted hint beside an option's name in the list; the trigger still shows the name only. */
  optionDescription?(option: string): string | undefined
  /** A marker shown after an option's name, for example a shared `RecommendedBadge`. */
  optionMarker?(option: string): ReactNode
  onChange(value: string | null): void
  /** Keeps the trigger focusable and described but stops it opening, for a control that is off until another setting changes (`aria-disabled`, never `disabled`). */
  ariaDisabled?: boolean
  /** Ids of the notes that explain the control. */
  describedBy?: string
  className?: string
  disabled?: boolean
}

export function OptionSelect({ label, anyLabel, value, options, groups, optionLabel, optionDescription, optionMarker, onChange, ariaDisabled, describedBy, className, disabled }: OptionSelectProps) {
  const renderItem = (option: string) => {
    const text = optionLabel ? optionLabel(option) : option
    const marker = optionMarker?.(option)
    return (
      <SelectItem key={option} value={option} description={optionDescription?.(option)}>
        {marker ? (
          <>
            {text}
            {marker}
          </>
        ) : (
          text
        )}
      </SelectItem>
    )
  }
  return (
    <Select value={value ?? ANY} onValueChange={(next) => onChange(next === ANY ? null : next)} disabled={disabled} {...(ariaDisabled ? { open: false } : {})}>
      <SelectTrigger aria-label={label} aria-disabled={ariaDisabled || undefined} aria-describedby={describedBy} className={className ?? 'min-w-0 max-w-44'}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {anyLabel !== undefined && <SelectItem value={ANY}>{anyLabel}</SelectItem>}
        {options.map(renderItem)}
        {groups
          ?.filter((group) => group.options.length > 0)
          .map((group) => (
            <SelectGroup key={group.label}>
              <SelectLabel>{group.label}</SelectLabel>
              {group.options.map(renderItem)}
            </SelectGroup>
          ))}
      </SelectContent>
    </Select>
  )
}

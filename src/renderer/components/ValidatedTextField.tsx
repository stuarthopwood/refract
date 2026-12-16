// A single-line text field with a visible label, an optional hint, and a validation error that is tied to
// the input with `aria-describedby` and announced politely (`role="status"`). Enter or blur commits a valid
// draft, Escape reverts, and an invalid draft never commits. `FieldMessages` is the hint and error pair
// that `NumberUnitField` shares.
import type { Ref } from 'react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useValidatedDraft, type Validation } from './validated-draft'

interface FieldMessagesProps {
  hint?: string
  hintId: string
  error: string | null
  errorId: string
  /** `status` is polite; a caller whose error must interrupt passes `alert`. */
  errorRole?: 'status' | 'alert'
}

/** The muted hint line and the destructive error line under a validated field. */
export function FieldMessages({ hint, hintId, error, errorId, errorRole = 'status' }: FieldMessagesProps) {
  return (
    <>
      {hint && (
        <span id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </span>
      )}
      <span id={errorId} role={errorRole} className={cn('text-xs text-destructive', !error && 'sr-only')}>
        {error}
      </span>
    </>
  )
}

interface ValidatedTextFieldBaseProps {
  id: string
  /** The stored value; the draft follows it when it changes elsewhere. */
  value: string
  /** Returns the value to store (for example trimmed) or the message to show. */
  validate: (draft: string) => Validation<string>
  onCommit: (value: string) => Promise<boolean>
  /** Shown under the field; a function receives the live draft (for a character counter). */
  hint?: string | ((draft: string) => string)
  /** Extra ids the input is described by, before the hint and error. */
  describedBy?: string
  /** A problem the caller found outside the draft (for example when a form is submitted); shown like the field's own error until the caller clears it. */
  error?: string | null
  placeholder?: string
  disabled?: boolean
  className?: string
}

/** A multi-line field is a textarea: Enter inserts a line break, and blur (not Enter) commits. Its ref is the textarea's. */
type ValidatedTextFieldElement =
  | { multiline?: false; inputRef?: Ref<HTMLInputElement> }
  | { multiline: true; inputRef?: Ref<HTMLTextAreaElement> }

/** The input is always named: by a visible `label`, or by `ariaLabel` when a surrounding row shows the text. */
export type ValidatedTextFieldProps = ValidatedTextFieldBaseProps &
  ValidatedTextFieldElement &
  ({ label: string; ariaLabel?: undefined } | { label?: undefined; ariaLabel: string })

export function ValidatedTextField(props: ValidatedTextFieldProps) {
  const { id, value, validate, onCommit, label, hint, ariaLabel, describedBy, error, placeholder, disabled, className } = props
  const field = useValidatedDraft({ id, current: value, validate, onCommit })
  const hintText = typeof hint === 'function' ? hint(field.draft) : hint
  const callerError = field.error ? null : (error ?? null)
  const shownError = field.error ?? callerError
  const describedIds = field.describedBy([describedBy, callerError ? field.errorId : undefined].filter(Boolean).join(' ') || undefined, Boolean(hintText))
  const invalid = field.invalid || callerError !== null
  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
      )}
      {props.multiline ? (
        <Textarea
          ref={props.inputRef}
          id={id}
          className={className}
          spellCheck={false}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-describedby={describedIds}
          aria-invalid={invalid}
          value={field.draft}
          onChange={(event) => field.onEdit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') field.revert()
          }}
          onBlur={field.commit}
        />
      ) : (
        <Input
          id={id}
          ref={props.inputRef}
          type="text"
          className={className}
          spellCheck={false}
          autoComplete="off"
          placeholder={placeholder}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-describedby={describedIds}
          aria-invalid={invalid}
          value={field.draft}
          onChange={(event) => field.onEdit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') field.commit()
            else if (event.key === 'Escape') field.revert()
          }}
          onBlur={field.commit}
        />
      )}
      <FieldMessages hint={hintText} hintId={field.hintId} error={shownError} errorId={field.errorId} />
    </div>
  )
}

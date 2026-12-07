// A short whole-number field with a unit suffix (Settings > Advanced), built on the shared
// NumberField. Commits on Enter or blur; an invalid draft shows the format hint as its validation
// error and is not saved. The unit is part of the accessible name, spoken as "percent" for `%`;
// `hint` is an optional secondary line tied to the input with `aria-describedby`.
// The spinners and arrow keys step by 1000 for tokens (large counts) and by 1 for everything else.
import { FieldMessages } from '@/components/ValidatedTextField'
import { useValidatedDraft, type Validation } from '@/components/validated-draft'
import { NumberField } from '@/components/ui/NumberField'

export function formatCount(n: number): string {
  return n.toLocaleString('en-GB')
}

/** Hint shown wherever a context window is needed but unknown (idle field and per-model rows). */
export const WINDOW_UNKNOWN_HINT = "Context window unknown, so percent and tokens can't be converted."

function parseCount(text: string, min: number, max: number): Validation<number> {
  const n = Number(text)
  if (/^\d+$/.test(text) && n >= min && n <= max) return { ok: true, value: n }
  const bounded = max < Number.MAX_SAFE_INTEGER
  return { ok: false, message: bounded ? `Enter a whole number from ${min} to ${max}.` : 'Enter a whole number, 0 or more, for example 1000.' }
}

interface NumberUnitFieldProps {
  id: string
  value: number
  unit: string
  /** Inclusive bounds; the error names them when `max` is set. */
  min?: number
  max?: number
  /** Secondary line under the field, such as "≈ 140,000 tokens". */
  hint?: string
  /** Id of the element naming the field; omit with `ariaLabel` inside a table row. */
  labelId?: string
  ariaLabel?: string
  describedBy?: string
  disabled?: boolean
  /** The input element, for a caller that moves focus into the field. */
  inputRef?: React.Ref<HTMLInputElement>
  onCommit: (value: number) => Promise<boolean>
}

export function NumberUnitField({ id, value, unit, min = 0, max = Number.MAX_SAFE_INTEGER, hint, labelId, ariaLabel, describedBy, disabled, inputRef, onCommit }: NumberUnitFieldProps) {
  const field = useValidatedDraft({ id, current: value, validate: (draft) => parseCount(draft, min, max), onCommit })
  const unitId = `${id}-unit`
  const spokenUnit = unit === '%' ? 'percent' : unit

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <NumberField
          id={id}
          className="w-28 text-right"
          min={min}
          max={max < Number.MAX_SAFE_INTEGER ? max : undefined}
          step={unit === 'tokens' ? 1000 : 1}
          disabled={disabled}
          aria-label={labelId || !ariaLabel ? undefined : `${ariaLabel} (${spokenUnit})`}
          aria-labelledby={labelId ? `${labelId} ${unitId}` : undefined}
          aria-describedby={field.describedBy(describedBy, Boolean(hint))}
          aria-invalid={field.invalid}
          value={field.draft}
          onChange={(event) => field.onEdit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') field.commit()
          }}
          onBlur={field.commit}
          ref={inputRef}
        />
        <span id={unitId} className="text-xs text-muted-foreground">
          {unit === '%' ? (
            <>
              <span aria-hidden>%</span>
              <span className="sr-only">percent</span>
            </>
          ) : (
            unit
          )}
        </span>
      </div>
      <FieldMessages hint={hint} hintId={field.hintId} error={field.error} errorId={field.errorId} errorRole="alert" />
    </div>
  )
}

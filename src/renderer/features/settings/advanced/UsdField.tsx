// A US dollar amount field for the spend limits (Settings > Advanced, #2523), built on the shared
// NumberField. Empty means unset, so emptying the field and leaving it clears the limit. Commits on
// Enter or blur; an invalid draft is not saved and reports its validation error from that commit on,
// not while the user is still typing.
import { useEffect, useRef, useState } from 'react'
import { NumberField } from '@/components/ui/NumberField'
import { MAX_USD, parseUsd } from '../../../../shared/tokenGuard'

interface UsdFieldProps {
  id: string
  /** The saved amount; `undefined` while unset. */
  value: number | undefined
  /** Id of the element naming the field. */
  labelId: string
  describedBy?: string
  disabled?: boolean
  onCommit: (amount: number) => Promise<boolean>
  onClear: () => Promise<unknown>
}

export function UsdField({ id, value, labelId, describedBy, disabled, onCommit, onClear }: UsdFieldProps) {
  const text = value === undefined ? '' : String(value)
  const [draft, setDraft] = useState(text)
  const [saveFailed, setSaveFailed] = useState(false)
  const [rejected, setRejected] = useState(false)
  const saving = useRef(false)
  const errorId = `${id}-error`
  const unitId = `${id}-unit`
  const parsed = parseUsd(draft)
  const invalid = rejected && parsed === undefined

  useEffect(() => {
    setDraft(text)
    setSaveFailed(false)
    setRejected(false)
  }, [text])

  const commit = (): void => {
    if (parsed === undefined) setRejected(true)
    if (parsed === undefined || parsed === (value ?? null) || saving.current) return
    saving.current = true
    void (parsed === null ? onClear().then(() => true) : onCommit(parsed))
      .then((ok) => setSaveFailed(!ok))
      .catch(() => setSaveFailed(true))
      .finally(() => {
        saving.current = false
      })
  }

  const showError = invalid || saveFailed
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <NumberField
          id={id}
          className="w-28 text-right"
          min={0}
          max={MAX_USD}
          step={1}
          placeholder="No limit"
          disabled={disabled}
          aria-labelledby={`${labelId} ${unitId}`}
          aria-describedby={[describedBy, showError ? errorId : undefined].filter(Boolean).join(' ') || undefined}
          aria-invalid={invalid}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            setSaveFailed(false)
            setRejected(false)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit()
          }}
          onBlur={commit}
        />
        <span id={unitId} className="text-xs text-muted-foreground">
          <span aria-hidden>USD</span>
          <span className="sr-only">US dollars</span>
        </span>
      </div>
      {showError && (
        <span id={errorId} role="alert" className="text-xs text-destructive">
          {invalid ? 'Enter an amount in dollars from 0.01 to 1,000,000, such as 5 or 12.50. Leave it empty for no limit.' : 'Could not save this value. Try again.'}
        </span>
      )}
    </div>
  )
}

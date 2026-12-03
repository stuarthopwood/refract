// The inline raise in the spend-cap banner (#2523, FR-545 to FR-547): one amount field and a button that
// write the global `session.maxCost` through the token guard store. omp reads the new value on its next
// request, so the refused prompt can be sent again without a restart.
import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { NumberField } from '@/components/ui/NumberField'
import { useTokenGuardStore } from '@/state/token-guard-store'
import { MAX_USD, formatUsd, parseUsd } from '../../../shared/tokenGuard'

export const MAX_COST_KEY = 'session.maxCost'

/** The message under the field, or `null` when `draft` can be saved as a higher cap than `current`. */
export function raiseProblem(draft: string, current: number | undefined): string | null {
  const amount = parseUsd(draft)
  if (amount === undefined) return 'Enter an amount in dollars from 0.01 to 1,000,000, such as 25 or 12.50.'
  if (amount === null) return 'Enter the new cap in dollars.'
  if (current !== undefined && amount <= current) return `Enter more than the current cap of ${formatUsd(current)}.`
  return null
}

export function CostCapRaise({ onRaised }: { onRaised: (amount: number) => void }) {
  const id = useId()
  const loaded = useTokenGuardStore((s) => s.loaded)
  const load = useTokenGuardStore((s) => s.load)
  const current = useTokenGuardStore((s) => s.values[MAX_COST_KEY])
  const saving = useTokenGuardStore((s) => s.saves[MAX_COST_KEY]?.state === 'saving')
  const [draft, setDraft] = useState('')
  const [shown, setShown] = useState(false)
  const [failed, setFailed] = useState(false)
  const cap = typeof current === 'number' ? current : undefined
  const problem = raiseProblem(draft, cap)
  const errorId = `${id}-error`
  const showError = (shown && problem !== null) || failed

  useEffect(() => {
    // The cap is read from the store, which Settings normally loads; a banner can show first.
    if (!loaded) void load()
  }, [loaded, load])

  const submit = async (): Promise<void> => {
    if (saving) return
    setShown(true)
    const amount = parseUsd(draft)
    if (problem !== null || typeof amount !== 'number') return
    const ok = await useTokenGuardStore.getState().set(MAX_COST_KEY, amount).catch(() => false)
    if (ok) onRaised(amount)
    else setFailed(true)
  }

  return (
    <form
      aria-label="Raise spend cap"
      className="mt-1 flex flex-col gap-1"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-foreground">
          New cap in US dollars{cap !== undefined && <span className="text-muted-foreground"> (now {formatUsd(cap)})</span>}
        </label>
        <NumberField
          id={id}
          className="w-28 text-right"
          min={0}
          max={MAX_USD}
          step={1}
          value={draft}
          disabled={saving}
          aria-invalid={shown && problem !== null}
          aria-describedby={showError ? errorId : undefined}
          onChange={(event) => {
            setDraft(event.target.value)
            setFailed(false)
          }}
        />
        <Button type="submit" size="xs" variant="ghost" aria-disabled={saving || undefined}>
          {saving ? 'Saving' : 'Raise cap'}
        </Button>
        <span role="status" className="sr-only">
          {saving ? 'Saving the new cap' : ''}
        </span>
      </div>
      {showError && (
        <span id={errorId} role="alert" className="text-destructive">
          {failed ? 'Could not save the new cap. Try again.' : problem}
        </span>
      )}
    </form>
  )
}

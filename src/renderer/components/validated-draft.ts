// The draft-and-commit logic shared by the validated Settings fields (`ValidatedTextField`,
// `NumberUnitField`): a typed draft, a live validation result, a save that cannot overlap itself, and a
// failed-save flag. The reducer and the commit decision are pure so they are tested without a DOM.
import { useEffect, useReducer, useRef } from 'react'

export type Validation<T> = { ok: true; value: T } | { ok: false; message: string }

export interface DraftState {
  draft: string
  saveFailed: boolean
}

export type DraftAction = { type: 'edit'; text: string } | { type: 'reset'; text: string } | { type: 'save-failed'; failed: boolean }

export function draftReducer(state: DraftState, action: DraftAction): DraftState {
  switch (action.type) {
    case 'edit':
    case 'reset':
      return { draft: action.text, saveFailed: false }
    case 'save-failed':
      return { ...state, saveFailed: action.failed }
  }
}

export type CommitPlan<T> = { kind: 'skip' } | { kind: 'reset' } | { kind: 'save'; value: T }

/** An invalid draft never saves; a draft that parses to the stored value only snaps back to its canonical text. */
export function planCommit<T>(result: Validation<T>, current: T, saving: boolean): CommitPlan<T> {
  if (!result.ok || saving) return { kind: 'skip' }
  return result.value === current ? { kind: 'reset' } : { kind: 'save', value: result.value }
}

const SAVE_FAILED_MESSAGE = 'Could not save this value. Try again.'

interface UseValidatedDraftOptions<T> {
  /** The id the field's hint and error ids derive from. */
  id: string
  /** The stored value; a change to it (a rename elsewhere) replaces the draft. */
  current: T
  validate: (draft: string) => Validation<T>
  /** Resolves true when the value was stored; a rejection or false shows the save error. */
  onCommit: (value: T) => Promise<boolean>
}

export function useValidatedDraft<T extends string | number>({ id, current, validate, onCommit }: UseValidatedDraftOptions<T>) {
  const text = String(current)
  const [state, dispatch] = useReducer(draftReducer, { draft: text, saveFailed: false })
  const saving = useRef(false)
  const result = validate(state.draft)

  useEffect(() => {
    dispatch({ type: 'reset', text })
  }, [text])

  const commit = (): void => {
    const plan = planCommit(result, current, saving.current)
    if (plan.kind === 'reset') dispatch({ type: 'reset', text })
    if (plan.kind !== 'save') return
    saving.current = true
    void onCommit(plan.value)
      .then((ok) => dispatch({ type: 'save-failed', failed: !ok }))
      .catch(() => dispatch({ type: 'save-failed', failed: true }))
      .finally(() => {
        saving.current = false
      })
  }

  const invalid = !result.ok
  const error = !result.ok ? result.message : state.saveFailed ? SAVE_FAILED_MESSAGE : null
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  return {
    draft: state.draft,
    invalid,
    error,
    hintId,
    errorId,
    onEdit: (next: string) => dispatch({ type: 'edit', text: next }),
    commit,
    revert: () => dispatch({ type: 'reset', text }),
    /** `aria-describedby` for the input: the caller's own ids, then the hint and the error when each shows. */
    describedBy: (extra: string | undefined, hasHint: boolean): string | undefined =>
      [extra, hasHint ? hintId : undefined, error ? errorId : undefined].filter(Boolean).join(' ') || undefined
  }
}

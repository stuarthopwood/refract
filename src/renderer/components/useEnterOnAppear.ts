import { useLayoutEffect, type RefObject } from 'react'
import { ENTER_VARIANT_CLASS, type EnterVariant } from './useEnterOnSwitch'

/** A row counts as new for this long after its `createdAt`. */
const NEW_ROW_WINDOW_MS = 3000

/** True when `createdAt` (an ISO string or epoch ms) is under the new-row window old; undefined or a future time is not. */
export function isFreshRow(createdAt: string | number | undefined, now: number): boolean {
  if (createdAt === undefined) return false
  const age = now - (typeof createdAt === 'number' ? createdAt : Date.parse(createdAt))
  return age >= 0 && age < NEW_ROW_WINDOW_MS
}

/**
 * Fades and lifts a row in only when it was genuinely just created (#678). Restored
 * rows, remounts after Settings, archive moves, search and group expand never animate.
 * `createdAt` is an ISO string or epoch ms; absent means the age is unknown, so no animation.
 */
export function useEnterOnAppear(
  ref: RefObject<HTMLElement | null>,
  createdAt: string | number | undefined,
  variant: EnterVariant = 'view'
): void {
  useLayoutEffect(() => {
    if (isFreshRow(createdAt, Date.now())) ref.current?.classList.add(ENTER_VARIANT_CLASS[variant])
  }, []) // mount only: the class must not be re-added on re-render
}

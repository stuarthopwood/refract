// No jsdom: a hook is rendered by calling it, with state and refs kept between renders and effects run
// inline after each render. Install `reactHooks` with `vi.mock('react', ...)`.
import type { DependencyList } from 'react'

interface EffectSlot {
  deps: DependencyList | undefined
  cleanup: (() => void) | undefined
}

let slots: unknown[] = []
let cursor = 0
let queued: Array<() => void> = []

export const reactHooks = {
  useState<T>(initial: T): [T, (value: T) => void] {
    const index = cursor++
    if (!(index in slots)) slots[index] = initial
    return [slots[index] as T, (value) => void (slots[index] = value)]
  },
  useRef<T>(initial: T): { current: T } {
    const index = cursor++
    if (!(index in slots)) slots[index] = { current: initial }
    return slots[index] as { current: T }
  },
  useEffect(effect: () => void | (() => void), deps?: DependencyList): void {
    const index = cursor++
    const prev = slots[index] as EffectSlot | undefined
    if (prev?.deps && deps && deps.every((dep, i) => Object.is(dep, prev.deps?.[i]))) return
    queued.push(() => {
      prev?.cleanup?.()
      const cleanup = effect()
      slots[index] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined } satisfies EffectSlot
    })
  }
}

/** One render of `hook`: its value, with the effects it queued already run. */
export function renderHook<T>(hook: () => T): T {
  cursor = 0
  const result = hook()
  for (const run of queued.splice(0)) run()
  return result
}

/** Unmounts the rendered hook (cleanups run) and forgets its state. */
export function resetHookHost(): void {
  for (const slot of slots) (slot as Partial<EffectSlot> | undefined)?.cleanup?.()
  slots = []
  queued = []
  cursor = 0
}

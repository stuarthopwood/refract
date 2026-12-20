// No jsdom and no renderer: `useState` and `useMemo` are replaced by a slot store so the note runs as a plain function,
// then the Retry button's own props are read and its handler is driven.
import type * as React from 'react'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RetryButton } from '@/components/RetryButton'

const stand = vi.hoisted(() => {
  const state = { slots: [] as unknown[], cursor: 0 }
  const slot = <T>(init: () => T): T => {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = init()
    return state.slots[index] as T
  }
  return {
    state,
    useState: <T>(initial: T) => {
      const cell = slot(() => ({ value: initial }))
      return [
        cell.value,
        (next: T) => {
          cell.value = next
        }
      ] as const
    },
    useMemo: <T>(make: () => T) => slot(make)
  }
})

const mocks = vi.hoisted(() => ({ gemini: {} as Record<string, unknown> }))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: stand.useState,
  useMemo: stand.useMemo
}))
vi.mock('@/state/voice-gemini-store', () => ({
  useVoiceGeminiStore: (select: (state: object) => unknown) => select(mocks.gemini)
}))

import { GeminiKeyStatusNote } from './GeminiKeyStatusNote'

interface RetryProps {
  busy: boolean
  onRetry(): void
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (!isValidElement<{ children?: ReactNode }>(node)) return ''
  return Children.toArray(node.props.children).map(textOf).join('')
}

function mount(keyStatusError: { code: string; message: string } | null, refreshKeyStatus: () => Promise<void> = () => Promise.resolve()) {
  const store = { keyStatusError, refreshKeyStatus: vi.fn(refreshKeyStatus) }
  mocks.gemini = store
  return {
    ...store,
    read() {
      stand.state.cursor = 0
      const root = GeminiKeyStatusNote({ handoffId: 'target' }) as ReactElement<{ children?: ReactNode }>
      const kids = Children.toArray(root.props.children).filter(isValidElement) as ReactElement<{ role?: string; children?: ReactNode }>[]
      const status = kids.find((child) => child.props.role === 'status')
      const retry = kids.find((child) => child.type === RetryButton)
      return { status: status && textOf(status), retry: retry?.props as RetryProps | undefined }
    }
  }
}

beforeEach(() => {
  stand.state.slots.length = 0
  stand.state.cursor = 0
})

describe('Gemini key status note', () => {
  it('keeps_the_same_status_element_mounted_across_checking_and_failure_so_the_swap_is_announced', () => {
    const checking = mount(null).read()
    expect(checking.status).toBe('Checking the Gemini API key…')
    expect(checking.retry).toBeUndefined()
    const failed = mount({ code: 'keystore_unavailable', message: 'x' }).read()
    expect(failed.status).toBe("Couldn't check the Gemini API key.")
    expect(failed.retry).toBeDefined()
  })

  it('pressing_Retry_refreshes_the_key_status_once_and_clears_the_busy_state_after_the_promise_settles', async () => {
    let resolve: () => void = () => {}
    const promise = new Promise<void>((done) => (resolve = done))
    const note = mount({ code: 'keystore_unavailable', message: 'x' }, () => promise)
    expect(note.read().retry?.busy).toBe(false)
    note.read().retry?.onRetry()
    expect(note.refreshKeyStatus).toHaveBeenCalledOnce()
    expect(note.read().retry?.busy).toBe(true)
    resolve()
    await flush()
    expect(note.read().retry?.busy).toBe(false)
    expect(note.refreshKeyStatus).toHaveBeenCalledOnce()
  })
})

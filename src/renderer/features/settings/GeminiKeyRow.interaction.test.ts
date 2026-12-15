// No jsdom and no renderer: `useState` and `useRef` are replaced by a slot store so the row runs as a plain function, then
// the form's and the buttons' own handlers are driven. The store is stubbed at its hook; the key never leaves the stubs.
import type * as React from 'react'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SecretInput } from '@/components/SecretInput'
import { Button } from '@/components/ui/button'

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
    useRef: <T>(initial: T) => slot(() => ({ current: initial }))
  }
})

const mocks = vi.hoisted(() => ({ gemini: {} as Record<string, unknown> }))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: stand.useState,
  useRef: stand.useRef
}))
vi.mock('@/state/voice-gemini-store', () => ({
  useVoiceGeminiStore: (select: (state: object) => unknown) => select(mocks.gemini)
}))

import { GeminiKeyRow } from './GeminiKeyRow'

interface FormProps {
  children: ReactNode
  onSubmit(event: { preventDefault(): void }): void
}
interface ButtonProps {
  type: string
  children: string
  onClick(): void
}
interface InputProps {
  value: string
  ref: { current: { focus(): void } | null }
  onChange(event: { target: { value: string } }): void
}

function read() {
  stand.state.cursor = 0
  const row = GeminiKeyRow() as ReactElement<{ children: ReactElement<FormProps> }>
  const form = row.props.children
  const kids = Children.toArray(form.props.children).filter(isValidElement)
  const input = kids.find((child) => child.type === SecretInput) as ReactElement<InputProps>
  const buttons = kids.filter((child) => child.type === Button).map((child) => child.props as ButtonProps)
  return { form: form.props, input: input.props, button: (label: string) => buttons.find((props) => props.children === label), labels: buttons.map((props) => props.children) }
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (!isValidElement<{ children?: ReactNode }>(node)) return ''
  return Children.toArray(node.props.children).map(textOf).join('|')
}

function mount({
  keySet = true as boolean | null,
  keyError = null as { code: string; message: string } | null,
  keyStatusError = null as { code: string; message: string } | null,
  saveKey = () => Promise.resolve(true),
  clearKey = () => Promise.resolve(true)
} = {}) {
  const store = { keySet, keyError, keyStatusError, saveKey: vi.fn(saveKey), clearKey: vi.fn(clearKey) }
  mocks.gemini = store
  const focus = vi.fn()
  read().input.ref.current = { focus }
  return {
    ...store,
    focus,
    get view() {
      return read()
    },
    type(text: string) {
      read().input.onChange({ target: { value: text } })
    },
    submit() {
      const event = { preventDefault: vi.fn() }
      read().form.onSubmit(event)
      return event
    }
  }
}

beforeEach(() => {
  stand.state.slots.length = 0
  stand.state.cursor = 0
})

describe('Gemini key form submit', () => {
  it('Enter submits the trimmed key once without a page navigation, then empties the field and refocuses it', async () => {
    const row = mount()
    row.type('  AIza-key  ')
    const event = row.submit()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(row.saveKey).toHaveBeenCalledExactlyOnceWith('AIza-key')
    await flush()
    expect(row.view.input.value).toBe('')
    expect(row.focus).toHaveBeenCalledOnce()
  })

  it('a blank draft submits nothing and offers no Save button', () => {
    const row = mount({ keySet: false })
    row.type('   ')
    row.submit()
    expect(row.saveKey).not.toHaveBeenCalled()
    expect(row.view.labels).toEqual([])
  })

  it('a second submit while a save is in flight is ignored, and so is Clear, until the save settles', async () => {
    let resolve!: (value: boolean) => void
    const promise = new Promise<boolean>((done) => (resolve = done))
    const row = mount({ saveKey: () => promise })
    row.type('AIza-key')
    row.submit()
    row.submit()
    row.view.button('Clear key')?.onClick()
    expect(row.saveKey).toHaveBeenCalledOnce()
    expect(row.clearKey).not.toHaveBeenCalled()
    resolve(true)
    await flush()
    row.type('AIza-next')
    row.submit()
    expect(row.saveKey).toHaveBeenCalledTimes(2)
  })

  it('a refused save keeps what was typed so it can be retried', async () => {
    const row = mount({ saveKey: () => Promise.resolve(false) })
    row.type('AIza-key')
    row.submit()
    await flush()
    expect(row.view.input.value).toBe('AIza-key')
    expect(row.view.button('Save key')).toBeDefined()
  })
})

describe('Gemini key form buttons', () => {
  it('only Save key submits the form, so Enter in the field can never clear or replace the key', () => {
    const row = mount()
    expect(row.view.button('Clear key')?.type).toBe('button')
    expect(row.view.button('Replace key')?.type).toBe('button')
    row.type('AIza-key')
    expect(row.view.button('Save key')?.type).toBe('submit')
    expect(row.view.labels).toEqual(['Save key', 'Clear key'])
  })

  it('Clear key clears the key once and returns focus to the field', async () => {
    const row = mount()
    row.view.button('Clear key')?.onClick()
    row.view.button('Clear key')?.onClick()
    expect(row.clearKey).toHaveBeenCalledOnce()
    await flush()
    expect(row.focus).toHaveBeenCalledOnce()
    expect(row.saveKey).not.toHaveBeenCalled()
  })

  it('Replace key only moves focus to the field and changes nothing', () => {
    const row = mount()
    row.view.button('Replace key')?.onClick()
    expect(row.focus).toHaveBeenCalledOnce()
    expect(row.saveKey).not.toHaveBeenCalled()
    expect(row.clearKey).not.toHaveBeenCalled()
  })

  it('offers Replace and Clear only while a key is set', () => {
    expect(mount({ keySet: false }).view.labels).toEqual([])
    expect(mount({ keySet: true }).view.labels).toEqual(['Replace key', 'Clear key'])
  })
})

describe('Gemini key row status', () => {
  function noteText(overrides: Parameters<typeof mount>[0]): string {
    mount(overrides)
    stand.state.cursor = 0
    const row = GeminiKeyRow() as ReactElement<{ note: ReactNode }>
    return textOf(row.props.note)
  }

  it('a rejected save shows only the rejection, not also an unknown status', () => {
    const text = noteText({ keySet: false, keyError: { code: 'gemini_invalid_key', message: 'x' } })
    expect(text).toContain('Google rejected the Gemini API key.')
    expect(text).toContain('Key not set')
    expect(text).not.toContain('Key status unknown')
  })

  it('a failed status read says the status is unknown and shows that error', () => {
    const text = noteText({ keySet: null, keyStatusError: { code: 'keystore_unavailable', message: 'x' } })
    expect(text).toContain('Key status unknown')
    expect(text).toContain('Windows Credential Manager')
  })

  it('no error shows just the status', () => {
    expect(noteText({ keySet: true })).toBe('Key set')
  })
})

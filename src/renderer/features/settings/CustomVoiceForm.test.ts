// No jsdom: `useState` and `useRef` are replaced by a slot store so the form runs as a plain function, then its fields and submit handler are driven.
import type * as React from 'react'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InlineStatus } from '@/components/InlineStatus'
import { ValidatedTextField } from '@/components/ValidatedTextField'
import { Button } from '@/components/ui/button'
import type { CustomVoice } from '../../../shared/gemini-voice'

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

const mocks = vi.hoisted(() => ({ gemini: {} as Record<string, unknown>, add: vi.fn() }))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: stand.useState,
  useRef: stand.useRef
}))
vi.mock('@/state/voice-gemini-store', () => ({
  useVoiceGeminiStore: (select: (state: object) => unknown) => select(mocks.gemini)
}))

import { CustomVoiceForm } from './CustomVoiceForm'

interface FieldProps {
  id: string
  label: string
  value: string
  describedBy: string
  error: string | null
  inputRef: { current: { focus: () => void } | null }
  validate(draft: string): { ok: true; value: string } | { ok: false; message: string }
  onCommit(value: string): Promise<boolean>
}
interface FormProps {
  children: ReactNode
  onSubmit(event: { preventDefault(): void }): void
}
interface ButtonProps {
  children: string
  'aria-disabled'?: boolean
  'aria-describedby'?: string
}

const mum: CustomVoice = { id: 'voice_mum1', displayName: 'Mum', status: 'checked' }
const focus = { id: vi.fn(), name: vi.fn() }

interface StatusProps {
  tone: string
  children: ReactNode
}
interface FormView {
  form: FormProps
  id: FieldProps
  name: FieldProps
  add: ButtonProps
  statuses: { tone: string; text: string }[]
}

function childrenOf(element: ReactElement): ReactNode {
  const props: { children?: ReactNode } = element.props as { children?: ReactNode }
  return props.children
}

function read(props: Partial<Parameters<typeof CustomVoiceForm>[0]> = {}): FormView {
  stand.state.cursor = 0
  const idRef = { current: { focus: focus.id } }
  const form = CustomVoiceForm({ voices: [], keySet: true, unavailableReasonId: undefined, describedBy: 'note', idRef: idRef as never, ...props }) as ReactElement<FormProps>
  const flat = (node: ReactNode): ReactElement[] =>
    Children.toArray(node)
      .filter(isValidElement)
      .flatMap((child) => [child as ReactElement, ...flat(childrenOf(child))])
  const all = flat(form.props.children)
  const field = (id: string) => (all.find((child) => child.type === ValidatedTextField && (child.props as FieldProps).id === id) as ReactElement<FieldProps>).props
  return {
    form: form.props,
    id: field('voice-custom-id'),
    name: field('voice-custom-name'),
    add: all.find((child) => child.type === Button)!.props as ButtonProps,
    statuses: all.filter((child): child is ReactElement<StatusProps> => child.type === InlineStatus).map((child) => ({ tone: child.props.tone, text: String(child.props.children) }))
  }
}

async function type(view: FormView, id: string, name: string): Promise<void> {
  await view.id.onCommit(id)
  await view.name.onCommit(name)
}

async function submit(view: FormView): Promise<void> {
  view.form.onSubmit({ preventDefault: () => undefined })
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
}

beforeEach(() => {
  stand.state.slots = []
  mocks.add.mockReset().mockResolvedValue(true)
  focus.id.mockReset()
  focus.name.mockReset()
  mocks.gemini = { addCustomVoice: mocks.add, settingsErrors: {} }
})

describe('CustomVoiceForm', () => {
  it('names both fields and ties each to the tier and consent note', () => {
    const view = read()
    expect(view.id.label).toBe('Voice ID')
    expect(view.name.label).toBe('Display name')
    expect(view.id.describedBy).toBe('note')
    expect(view.name.describedBy).toBe('note')
  })

  it('trims what is typed into a field', () => {
    expect(read().id.validate('  voice_abc ')).toEqual({ ok: true, value: 'voice_abc' })
  })

  it('shows a malformed ID under the ID field and sends nothing', async () => {
    let view = read()
    await type(view, 'abc', 'Mum')
    view = read()
    await submit(view)
    view = read()
    expect(view.id.error).toBe('Enter a voice ID that starts with voice_ followed by letters and numbers.')
    expect(view.name.error).toBeNull()
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('refuses a voicekey_ with its own text', async () => {
    let view = read()
    await type(view, 'voicekey_abc', 'Mum')
    await submit(read())
    view = read()
    expect(view.id.error).toContain('voicekey_')
    expect(view.id.error).not.toContain('Enter a voice ID')
  })

  it('shows an empty name under the name field', async () => {
    await type(read(), 'voice_abc', '')
    await submit(read())
    expect(read().name.error).toBe('Enter a display name.')
  })

  it('refuses a duplicate ID or name', async () => {
    await type(read({ voices: [mum] }), 'voice_mum1', 'Other')
    await submit(read({ voices: [mum] }))
    expect(read({ voices: [mum] }).id.error).toBe('This voice ID is already added.')
    await type(read({ voices: [mum] }), 'voice_new', 'mum')
    await submit(read({ voices: [mum] }))
    expect(read({ voices: [mum] }).name.error).toBe('Another custom voice already has this name.')
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('moves focus to the field that has the problem', async () => {
    await type(read(), 'nope', 'Mum')
    await submit(read())
    expect(focus.id).toHaveBeenCalledOnce()
  })

  it('adds a valid pair once, clears both fields and returns focus to the ID field', async () => {
    await type(read(), 'voice_abc', 'Dad')
    await submit(read())
    expect(mocks.add).toHaveBeenCalledExactlyOnceWith('voice_abc', 'Dad')
    const view = read()
    expect(view.id.value).toBe('')
    expect(view.name.value).toBe('')
    expect(focus.id).toHaveBeenCalled()
  })

  it('keeps what was typed when the add fails, shows why, and focuses the ID field', async () => {
    mocks.add.mockResolvedValue(false)
    mocks.gemini = { addCustomVoice: mocks.add, settingsErrors: { customVoices: { code: 'x', message: 'Google has no voice with this ID.' } } }
    await type(read(), 'voice_abc', 'Dad')
    await submit(read())
    const view = read()
    expect(view.id.value).toBe('voice_abc')
    expect(view.statuses).toContainEqual({ tone: 'error', text: 'Google has no voice with this ID.' })
    expect(focus.id).toHaveBeenCalled()
  })

  it('adds the model, status and reason to a failed add only when the backend gave them', async () => {
    const failure = { code: 'gemini_error', message: 'raw' }
    mocks.gemini = { addCustomVoice: mocks.add, settingsErrors: { customVoices: { ...failure, model: 'gemini-3.1-flash-tts-preview', status: 400, reason: 'Voice not allowed' } } }
    expect(read().statuses).toContainEqual({ tone: 'error', text: 'Gemini returned an error. Model gemini-3.1-flash-tts-preview, status 400. Google said: Voice not allowed.' })
    mocks.gemini = { addCustomVoice: mocks.add, settingsErrors: { customVoices: failure } }
    expect(read().statuses).toContainEqual({ tone: 'error', text: 'Gemini returned an error.' })
  })

  it('says a voice is not checked when there is no key, and still adds it', async () => {
    const view = read({ keySet: false })
    expect(view.statuses.some((status) => status.text.startsWith('Not checked'))).toBe(true)
    await type(view, 'voice_abc', 'Dad')
    await submit(read({ keySet: false }))
    expect(mocks.add).toHaveBeenCalledOnce()
  })

  it('shows a loading status and aria-disables Add while Google checks, and ignores a second submit', async () => {
    let finish: (ok: boolean) => void = () => undefined
    mocks.add.mockReturnValue(new Promise<boolean>((resolve) => (finish = resolve)))
    await type(read(), 'voice_abc', 'Dad')
    const pending = submit(read())
    await Promise.resolve()
    const view = read()
    expect(view.statuses.some((status) => status.tone === 'loading')).toBe(true)
    expect(view.add['aria-disabled']).toBe(true)
    view.form.onSubmit({ preventDefault: () => undefined })
    expect(mocks.add).toHaveBeenCalledOnce()
    finish(true)
    await pending
    expect(read().statuses.some((status) => status.tone === 'loading')).toBe(false)
  })

  it('is aria-disabled with the reason, and sends nothing, while Spoken replies uses Local', async () => {
    const view = read({ unavailableReasonId: 'why' })
    expect(view.add['aria-disabled']).toBe(true)
    expect(view.add['aria-describedby']).toBe('why')
    await type(view, 'voice_abc', 'Dad')
    await submit(view)
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('points Add at the failure line only while the store holds an add error', () => {
    expect(read().add['aria-describedby']).toBeUndefined()
    mocks.gemini = { addCustomVoice: mocks.add, settingsErrors: { customVoices: { code: 'x', message: 'no' } } }
    expect(read().add['aria-describedby']).toBe('voice-custom-error')
    expect(read({ unavailableReasonId: 'why' }).add['aria-describedby']).toBe('why voice-custom-error')
  })
})

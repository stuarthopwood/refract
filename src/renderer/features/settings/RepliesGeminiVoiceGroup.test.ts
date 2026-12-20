// No jsdom: hooks are a slot store, so the group runs as a plain function and its element tree is read; the three child panels are stubbed and read through their props.
import type * as React from 'react'
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InlineStatus } from '@/components/InlineStatus'
import { OptionSelect } from '@/components/OptionSelect'
import type { CustomVoice } from '../../../shared/gemini-voice'

const stand = vi.hoisted(() => {
  const state = { slots: [] as unknown[], cursor: 0, effects: [] as (() => void)[] }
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
    useRef: <T>(initial: T) => slot(() => ({ current: initial })),
    useEffect: (effect: () => void) => {
      state.effects.push(effect)
    },
    useMemo: <T>(factory: () => T) => factory()
  }
})

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  gemini: {} as Record<string, unknown>,
  loadVoices: vi.fn(),
  removeCustomVoice: vi.fn(),
  setRepliesVoice: vi.fn()
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: stand.useState,
  useRef: stand.useRef,
  useEffect: stand.useEffect,
  useMemo: stand.useMemo
}))
vi.mock('@/state', () => ({ useSettingsStore: Object.assign((select: (state: object) => unknown) => select({ settings: mocks.settings }), { getState: () => ({ settings: mocks.settings }) }) }))
vi.mock('@/state/voice-gemini-store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useVoiceGeminiStore: (select: (state: object) => unknown) => select(mocks.gemini)
}))
vi.mock('./CustomVoiceForm', () => ({ CustomVoiceForm: () => null }))
vi.mock('./CustomVoiceList', () => ({ CustomVoiceList: () => null }))
vi.mock('./AuditionButton', () => ({ AuditionButton: () => null }))

import { RepliesGeminiVoiceGroup } from './RepliesGeminiVoiceGroup'
import { CustomVoiceForm } from './CustomVoiceForm'
import { CustomVoiceList } from './CustomVoiceList'
import { AuditionButton } from './AuditionButton'

const LOCAL_NOTE = 'Available when Spoken replies uses Gemini. Change it under Settings > Voice.'
const mum: CustomVoice = { id: 'voice_mum1', displayName: 'Mum', status: 'checked' }
const dad: CustomVoice = { id: 'voice_dad1', displayName: 'Dad', status: 'unavailable' }

function setup(options: { keySet?: boolean | null; provider?: 'gemini' | 'local'; selected?: string; custom?: CustomVoice[]; error?: Record<string, unknown> } = {}): void {
  mocks.settings = {
    voiceRepliesProvider: options.provider ?? 'gemini',
    voiceRepliesGeminiVoice: options.selected,
    voiceGeminiCustomVoices: options.custom ?? [mum, dad]
  }
  mocks.gemini = {
    keySet: options.keySet === undefined ? true : options.keySet,
    voices: [{ id: 'Kore', displayName: 'Kore', descriptor: 'Firm' }],
    voicesError: null,
    auditionError: null,
    settingsErrors: {},
    loadVoices: mocks.loadVoices,
    removeCustomVoice: mocks.removeCustomVoice,
    setRepliesVoice: mocks.setRepliesVoice,
    ...options.error
  }
}

function view() {
  stand.state.cursor = 0
  stand.state.effects.length = 0
  const root = RepliesGeminiVoiceGroup() as ReactElement<{ children: ReactNode }>
  const flat = (node: ReactNode): ReactElement[] =>
    Children.toArray(node)
      .filter(isValidElement)
      .flatMap((child) => {
        const props = child.props as { children?: ReactNode; note?: ReactNode }
        return [child as ReactElement, ...flat(props.children), ...flat(props.note)]
      })
  const all = flat(root.props.children)
  const props = <T>(type: unknown) => all.find((child) => child.type === type)?.props as T
  return {
    select: props<{ value: string | null; ariaDisabled?: boolean; describedBy?: string; onChange(value: string | null): void; groups: { label: string; options: string[] }[]; optionLabel(id: string): string }>(OptionSelect),
    audition: props<{ voiceId: string | null; voiceName: string; unavailableReasonId?: string; errorId?: string }>(AuditionButton),
    form: props<{ unavailableReasonId?: string; keySet: boolean | null; describedBy: string }>(CustomVoiceForm),
    list: props<{ disabled: boolean; describedBy?: string; onRemove(voice: CustomVoice): Promise<boolean>; focusIdField(): void }>(CustomVoiceList),
    statuses: all.filter((child) => child.type === InlineStatus).map((child) => ({ id: (child.props as { id?: string }).id, tone: (child.props as { tone?: string }).tone, text: String((child.props as { children: ReactNode }).children) })),
    errorKeys: all.filter((child) => child.type === InlineStatus && (child.props as { tone?: string }).tone === 'error').map((child) => child.key),
    live: all.find((child) => child.type === 'div' && (child.props as { role?: string }).role === 'status')
  }
}

describe('Spoken replies Gemini voice group', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    stand.state.slots.length = 0
    mocks.removeCustomVoice.mockResolvedValue(true)
    mocks.setRepliesVoice.mockResolvedValue(true)
  })

  it('Lists the prebuilt and custom voices in two groups under the named select', () => {
    setup({ selected: 'voice_mum1' })
    const { select } = view()
    expect(select.groups.map((group) => group.label)).toEqual(['Prebuilt voices', 'Custom voices'])
    expect(select.value).toBe('voice_mum1')
    expect(select.optionLabel('voice_dad1')).toBe('Dad (no longer available)')
  })

  it('Saves the chosen voice and null for the default voice', () => {
    setup()
    view().select.onChange('Kore')
    view().select.onChange(null)
    expect(mocks.setRepliesVoice.mock.calls).toEqual([['Kore'], [null]])
  })

  it('Stays in the page with every control aria disabled and one tied note when replies use local', () => {
    setup({ provider: 'local' })
    const html = renderToStaticMarkup(createElement(RepliesGeminiVoiceGroup))
    const { select, audition, form, list, statuses } = view()
    const note = statuses.find((status) => status.text === LOCAL_NOTE)
    expect(note?.id).toBeTruthy()
    expect(html).toContain('Gemini voice')
    expect(select.ariaDisabled).toBe(true)
    for (const described of [select.describedBy, audition.unavailableReasonId, form.unavailableReasonId, list.describedBy]) expect(described).toBe(note?.id)
    expect(list.disabled).toBe(true)
  })

  it('Leaves every control live with no note when replies use gemini with a key', () => {
    setup()
    const { select, audition, form, list, statuses } = view()
    expect(statuses.map((status) => status.text)).not.toContain(LOCAL_NOTE)
    expect(select.ariaDisabled).toBe(false)
    expect(audition.unavailableReasonId).toBeUndefined()
    expect(form.unavailableReasonId).toBeUndefined()
    expect(list.disabled).toBe(false)
  })

  it('Explains why the sample cannot play when there is no key for a saved gemini choice', () => {
    setup({ keySet: false })
    const { audition, statuses } = view()
    const note = statuses.find((status) => status.text === 'Add a Gemini API key first.')
    expect(audition.unavailableReasonId).toBe(note?.id)
  })

  it('Names the selected voice for the sample and the default voice when none is chosen', () => {
    setup({ selected: 'voice_mum1' })
    expect(view().audition).toMatchObject({ voiceId: 'voice_mum1', voiceName: 'Mum' })
    setup()
    expect(view().audition).toMatchObject({ voiceId: null, voiceName: 'Default voice' })
  })

  it('Loads the voice list on mount only with a key', () => {
    setup({ keySet: true })
    view()
    for (const effect of stand.state.effects) effect()
    expect(mocks.loadVoices).toHaveBeenCalledOnce()
    vi.clearAllMocks()
    setup({ keySet: false })
    view()
    for (const effect of stand.state.effects) effect()
    expect(mocks.loadVoices).not.toHaveBeenCalled()
  })

  it('Shows a voice list audition and reply voice error in the backends words', () => {
    setup({
      error: {
        voicesError: { code: 'gemini_offline', message: 'x' },
        auditionError: { code: 'gemini_invalid_key', message: 'y' },
        settingsErrors: { repliesVoice: { code: 'gemini_error', message: 'z' } }
      }
    })
    const errors = view().statuses.filter((status) => status.tone === 'error')
    expect(errors.map((status) => status.text)).toEqual(['Could not reach Google. Check your connection.', 'Gemini returned an error.', 'Google rejected the Gemini API key.'])
  })

  it('Renders the model, status and reason of a stored audition failure, and points Play sample at that line', () => {
    setup({ error: { auditionError: { code: 'gemini_error', message: 'raw', model: 'gemini-3.1-flash-tts-preview', status: 400, reason: 'Voice not allowed' } } })
    const shown = view()
    const errors = shown.statuses.filter((status) => status.tone === 'error')
    expect(errors.map((status) => status.text)).toEqual(['Gemini returned an error. Model gemini-3.1-flash-tts-preview, status 400. Google said: Voice not allowed.'])
    expect(errors[0]?.id).toBeTruthy()
    expect(shown.audition.errorId).toBe(errors[0]?.id)
    setup({ error: { auditionError: { code: 'gemini_error', message: 'raw' } } })
    expect(view().statuses.filter((status) => status.tone === 'error').map((status) => status.text)).toEqual(['Gemini returned an error.'])
    setup()
    expect(view().audition.errorId).toBeUndefined()
  })

  it('Gives every failure line its own React key even when code, message and detail are identical', () => {
    const same = { code: 'gemini_error', message: 'm', status: 400 }
    setup({ error: { voicesError: same, auditionError: same, settingsErrors: { repliesVoice: same, customVoicesCheck: same } } })
    const keys = view().errorKeys
    expect(keys).toHaveLength(4)
    expect(new Set(keys).size).toBe(4)
  })

  it('Puts the failure lines in the row note so they never squeeze the Voice label', () => {
    setup({ error: { auditionError: { code: 'gemini_error', message: 'raw' } } })
    stand.state.cursor = 0
    const root = RepliesGeminiVoiceGroup() as ReactElement<{ children: ReactNode }>
    type RowProps = { id?: string; children?: ReactNode; note?: ReactNode }
    const row = Children.toArray(root.props.children)
      .filter((child): child is ReactElement<RowProps> => isValidElement(child))
      .find((child) => child.props.id === 'voice-replies-gemini-voice')
    const rowProps: RowProps = row?.props ?? {}
    const direct = Children.toArray(rowProps.children).filter(isValidElement)
    expect(direct.some((child) => child.type === InlineStatus)).toBe(false)
    expect(rowProps.note).toBeTruthy()
  })

  it('Resets to the default voice and announces it when the selected voice is removed', async () => {
    setup({ selected: 'voice_mum1' })
    const removed = await view().list.onRemove(mum)
    expect(removed).toBe(true)
    expect(mocks.removeCustomVoice).toHaveBeenCalledWith('voice_mum1')
    expect(mocks.setRepliesVoice).toHaveBeenCalledWith(null)
    expect(String((view().live?.props as { children: ReactNode }).children)).toBe('Removed Mum. Spoken replies now use the default voice.')
  })

  it('Keeps the selection and says only what was removed for another voice', async () => {
    setup({ selected: 'voice_mum1' })
    await view().list.onRemove(dad)
    expect(mocks.setRepliesVoice).not.toHaveBeenCalled()
    expect(String((view().live?.props as { children: ReactNode }).children)).toBe('Removed Dad.')
  })

  it('Announces nothing and keeps the voice when the removal failed', async () => {
    setup({ selected: 'voice_mum1' })
    mocks.removeCustomVoice.mockResolvedValue(false)
    expect(await view().list.onRemove(mum)).toBe(false)
    expect(mocks.setRepliesVoice).not.toHaveBeenCalled()
    expect(String((view().live?.props as { children: ReactNode }).children)).toBe('')
  })
})

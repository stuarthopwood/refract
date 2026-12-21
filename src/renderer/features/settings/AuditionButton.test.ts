// No jsdom: the component runs as a plain function with `useReducer` and `useEffect` replaced, then its button handler is driven.
import type * as React from 'react'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/button'
import type * as StoreModule from '@/state/voice-gemini-store'
import { IDLE_AUDITION, type AuditionState } from './auditionState'

const mocks = vi.hoisted(() => ({
  state: null as unknown,
  dispatch: vi.fn(),
  effects: [] as (() => void)[],
  audition: vi.fn(),
  cancel: vi.fn(),
  speaking: null as unknown,
  auditionError: null as unknown
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useReducer: () => [mocks.state, mocks.dispatch],
  useEffect: (effect: () => void) => {
    mocks.effects.push(effect)
  }
}))
vi.mock('@/state/voice-gemini-store', () => ({
  useVoiceGeminiStore: (select: (state: object) => unknown) => select({ auditionVoice: mocks.audition, auditionError: mocks.auditionError, cancelAudition: mocks.cancel })
}))
vi.mock('@/state/voice-store', () => ({
  useVoiceStore: Object.assign((select: (state: object) => unknown) => select({ speaking: mocks.speaking }), { getState: () => ({ speaking: mocks.speaking }) })
}))

import { AuditionButton } from './AuditionButton'

interface ButtonProps {
  children: ReactNode
  'aria-disabled'?: boolean
  'aria-describedby'?: string
  onClick(): void
}

function view(props: Partial<Parameters<typeof AuditionButton>[0]> = {}) {
  mocks.effects.length = 0
  const element = AuditionButton({ voiceId: 'Kore', voiceName: 'Kore', unavailableReasonId: undefined, ...props }) as ReactElement<{ children: ReactNode }>
  const kids = Children.toArray(element.props.children).filter(isValidElement)
  const button = kids.find((child) => child.type === Button) as ReactElement<ButtonProps>
  return { button: button.props, element, markup: () => renderToStaticMarkup(element) }
}

// The handler starts its async work with void; the mocks resolve immediately, so a few microtask turns settle it.
async function click(button: ButtonProps): Promise<void> {
  button.onClick()
  for (let turn = 0; turn < 5; turn++) await Promise.resolve()
}

beforeEach(() => {
  mocks.state = IDLE_AUDITION
  mocks.speaking = null
  mocks.auditionError = null
  mocks.dispatch.mockReset()
  mocks.audition.mockReset().mockResolvedValue(true)
  mocks.cancel.mockReset()
})

describe('AuditionButton', () => {
  it('offers "Play sample" with an icon, and "Stop" while playing', () => {
    expect(view().markup()).toContain('Play sample')
    mocks.state = { playing: true, sawSpeaking: false, announcement: 'Playing sample of Kore' } satisfies AuditionState
    expect(view().markup()).toContain('Stop')
    expect(view().markup()).not.toContain('Play sample')
  })

  it('keeps one persistent polite status region whose text is the announcement', () => {
    mocks.state = { ...IDLE_AUDITION, announcement: 'Sample finished' }
    expect(view().markup()).toMatch(/<span class="sr-only" role="status">Sample finished<\/span>/)
    mocks.state = IDLE_AUDITION
    expect(view().markup()).toMatch(/<span class="sr-only" role="status"><\/span>/)
  })

  it('is aria-disabled with its reason, never disabled, and ignores a press', async () => {
    const { button, markup } = view({ unavailableReasonId: 'why' })
    expect(button['aria-disabled']).toBe(true)
    expect(button['aria-describedby']).toBe('why')
    expect(markup()).not.toMatch(/<button[^>]* disabled(?:=|>| )/)
    await click(button)
    expect(mocks.audition).not.toHaveBeenCalled()
  })

  it('points at the failure line, and at the reason first while blocked', () => {
    expect(view({ errorId: 'e' }).button['aria-describedby']).toBe('e')
    expect(view({ unavailableReasonId: 'why', errorId: 'e' }).button['aria-describedby']).toBe('why e')
    expect(view().button['aria-describedby']).toBeUndefined()
  })

  it('plays the chosen voice, and announces it once playback started', async () => {
    await click(view({ voiceId: 'voice_aaa', voiceName: 'Mum' }).button)
    expect(mocks.audition).toHaveBeenCalledExactlyOnceWith('voice_aaa')
    expect(mocks.dispatch).toHaveBeenCalledWith({ type: 'started', voiceName: 'Mum' })
  })

  it('plays the default voice as null', async () => {
    await click(view({ voiceId: null, voiceName: 'Default voice' }).button)
    expect(mocks.audition).toHaveBeenCalledExactlyOnceWith(null)
  })

  it('announces nothing when the sample could not start, since the error shows beside it', async () => {
    mocks.audition.mockResolvedValue(false)
    await click(view().button)
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })

  it('counts speech that began before the call returned, so a fast sample is not left playing', async () => {
    mocks.speaking = { sessionId: 's', replyId: 'r' }
    await click(view().button)
    expect(mocks.dispatch).toHaveBeenCalledWith({ type: 'speaking', speaking: true })
  })

  it('Stop cancels the sample by its id through the store, never a global stop, and announces Stopped', async () => {
    mocks.state = { playing: true, sawSpeaking: true, announcement: '' }
    await click(view().button)
    expect(mocks.cancel).toHaveBeenCalledOnce()
    expect(mocks.dispatch).toHaveBeenCalledWith({ type: 'stopped' })
    expect(mocks.audition).not.toHaveBeenCalled()
  })

  it('forwards the speaking flag to the reducer when reply speech starts or ends', () => {
    mocks.speaking = { sessionId: 's', replyId: 'r' }
    view()
    mocks.effects[0]!()
    expect(mocks.dispatch).toHaveBeenCalledWith({ type: 'speaking', speaking: true })
  })

  it('returns to idle when the sample fails after it started, since no speech will end it', () => {
    mocks.auditionError = { code: 'gemini_failed', message: 'nope' }
    view()
    mocks.effects[1]!()
    expect(mocks.dispatch).toHaveBeenCalledWith({ type: 'stopped' })
  })

  it('does not stop the button while there is no audition error', () => {
    view()
    mocks.effects[1]!()
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })
})

// The button runs against the real store here, since the bug was the pair disagreeing: the store stopped the sample, the button still said Stop.
describe('a sample cancelled before its call returns (#3046)', () => {
  const bridge = { geminiAudition: vi.fn(), stopSpeaking: vi.fn() }
  let real: typeof StoreModule.useVoiceGeminiStore
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve()
  }

  beforeEach(async () => {
    bridge.geminiAudition.mockReset()
    bridge.stopSpeaking.mockReset()
    vi.stubGlobal('window', { refract: { voice: bridge } })
    real = (await vi.importActual<typeof StoreModule>('@/state/voice-gemini-store')).useVoiceGeminiStore
    real.setState(real.getInitialState(), true)
    mocks.audition.mockImplementation((voiceId: string | null) => real.getState().auditionVoice(voiceId))
    mocks.cancel.mockImplementation(() => real.getState().cancelAudition())
  })
  afterEach(() => vi.unstubAllGlobals())

  async function pressThenChangeVoice(): Promise<void> {
    const pressed = click(view().button)
    await pressed
    mocks.cancel()
  }

  it('stops the late sample by its id, keeps "Play sample", announces nothing and shows no error', async () => {
    let finish: (result: unknown) => void = () => undefined
    bridge.geminiAudition.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    await pressThenChangeVoice()
    finish({ ok: true, value: { replyId: 'audition-9' } })
    await settle()
    expect(bridge.stopSpeaking).toHaveBeenCalledExactlyOnceWith('audition-9')
    expect(mocks.dispatch).not.toHaveBeenCalled()
    expect(view().markup()).toContain('Play sample')
    expect(real.getState().auditionError).toBeNull()
  })

  it('sends no stop when the call fails, since there is no id, and still announces and shows nothing', async () => {
    let rejectCall: (reason: unknown) => void = () => undefined
    bridge.geminiAudition.mockReturnValueOnce(new Promise((_resolve, reject) => (rejectCall = reject)))
    await pressThenChangeVoice()
    rejectCall(new Error('ipc closed'))
    await settle()
    expect(bridge.stopSpeaking).not.toHaveBeenCalled()
    expect(mocks.dispatch).not.toHaveBeenCalled()
    expect(view().markup()).toContain('Play sample')
    expect(real.getState().auditionError).toBeNull()
  })
})

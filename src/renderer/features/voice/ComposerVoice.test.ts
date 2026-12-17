// The repo has no DOM, so the view renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { useVoiceStore } from '@/state/voice-store'
import { chooseLocalForDictation, chooseLocalForReplies, ComposerVoiceView, type ComposerVoiceViewProps } from './ComposerVoice'
import { formatElapsed } from './ListeningStatus'
import { micClickAction, micKeyAction } from './MicButton'
import { chordDisplay } from './voiceChord'

// A closed Radix tooltip renders no content, so its text is made visible to assert the chord keys.
vi.mock('@/components/ui/tooltip', () => {
  const passthrough = ({ children }: { children?: unknown }) => children
  return { TooltipProvider: passthrough, Tooltip: passthrough, TooltipTrigger: passthrough, TooltipContent: passthrough }
})

const noop = () => undefined
const base: ComposerVoiceViewProps = {
  enabled: true,
  chord: ['Ctrl', 'Shift', 'Space'],
  phase: null,
  elapsedMs: 0,
  motionReduced: false,
  errorCode: null,
  downloadPercent: null,
  onStart: noop,
  onStop: noop,
  onCancel: noop,
  onErrorAction: noop
}
const render = (props: Partial<ComposerVoiceViewProps> = {}): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ComposerVoiceView, { ...base, ...props })))

const key = (init: Partial<Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>>) => ({
  key: ' ',
  repeat: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...init
})

describe('ComposerVoiceView', () => {
  test('Given voice is off, Then nothing renders', () => {
    expect(render({ enabled: false })).toBe('')
  })

  test('Given voice is on, Then the Dictate button is present and not pressed', () => {
    const html = render()
    expect(html).toContain('aria-label="Dictate"')
    expect(html).toContain('aria-pressed="false"')
    expect(html).not.toContain('data-voice-status')
  })

  test('Given a rebound chord, Then the tooltip shows its printed keys and the attribute names them', () => {
    const html = render({ chord: chordDisplay('Ctrl+Alt+KeyD') })
    expect([...html.matchAll(/<kbd[^>]*>([^<]*)<\/kbd>/g)].map((match) => match[1])).toEqual(['Ctrl', 'Alt', 'D'])
    expect(html).toContain('aria-keyshortcuts="Control+Alt+D"')
  })

  test('Given a recording on this composer, Then the button is pressed and the clock shows', () => {
    const html = render({ phase: 'listening', elapsedMs: 7000 })
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('Listening')
    expect(html).toContain('0:07')
  })

  test('Given transcribing, Then the button is not pressed and the status says so', () => {
    const html = render({ phase: 'transcribing' })
    expect(html).toContain('Transcribing')
    expect(html).toContain('aria-pressed="false"')
  })

  test('Given reduced motion, Then the pulse class is gone', () => {
    expect(render({ phase: 'listening' })).toContain('animate-pulse')
    expect(render({ phase: 'listening', motionReduced: true })).not.toContain('animate-pulse')
  })

  test('Given a retryable error, Then the message and a Retry button show', () => {
    const html = render({ errorCode: 'mic_silent' })
    expect(html).toContain('role="alert"')
    expect(html).toContain('Let desktop apps access your microphone')
    expect(html).toContain('Retry')
  })

  test('Given a missing model, Then the error offers the download instead of Retry', () => {
    const html = render({ errorCode: 'model_missing' })
    expect(html).toContain('Download model')
    expect(html).not.toContain('>Retry<')
  })

  test('Given a download in progress, Then the percent shows', () => {
    expect(render({ downloadPercent: 40 })).toContain('Downloading voice model 40%')
  })
})

describe('formatElapsed', () => {
  test('Given elapsed times, Then it formats m:ss and caps at 2:00', () => {
    expect(formatElapsed(7000)).toBe('0:07')
    expect(formatElapsed(65_000)).toBe('1:05')
    expect(formatElapsed(500_000)).toBe('2:00')
    expect(formatElapsed(-5)).toBe('0:00')
  })
})

describe('micKeyAction', () => {
  test('Given Space pressed twice, Then it starts then stops', () => {
    expect(micKeyAction(key({}), false)).toBe('start')
    expect(micKeyAction(key({ key: 'Enter' }), true)).toBe('stop')
  })

  test('Given a held or modified key or another key, Then nothing happens', () => {
    expect(micKeyAction(key({ repeat: true }), false)).toBeNull()
    expect(micKeyAction(key({ ctrlKey: true }), false)).toBeNull()
    expect(micKeyAction(key({ key: 'a' }), false)).toBeNull()
  })
})

describe('micClickAction', () => {
  test('Given a synthetic click, Then it toggles', () => {
    expect(micClickAction(0, false)).toBe('start')
    expect(micClickAction(0, true)).toBe('stop')
  })

  test('Given a real pointer click, Then it does nothing because the pointer path already ran', () => {
    expect(micClickAction(1, false)).toBeNull()
    expect(micClickAction(2, true)).toBeNull()
  })
})

describe('Gemini dictation error action', () => {
  test('Given a Gemini dictation error, Then the one action is Use local this time named for Dictation', () => {
    const html = render({ errorCode: 'gemini_offline' })
    expect(html).toContain('Could not reach Google. Check your connection.')
    expect(html).toContain('aria-label="Use local this time for Dictation"')
    expect(html).not.toContain('Retry')
  })

  test('Given a Gemini dictation error with a detail line, Then the model, status and reason show under the message', () => {
    const html = render({ errorCode: 'gemini_error', errorMessage: 'raw backend text', errorDetail: 'Model gemini-3-flash, status 503. Google said: The model is overloaded.' })
    expect(html).toContain('Model gemini-3-flash, status 503. Google said: The model is overloaded.')
    expect(html).not.toContain('raw backend text')
  })

  test('Given a spoken-reply Gemini error with a detail line, Then the detail shows under the reply message', () => {
    const speech = { speaking: false, motionReduced: false, errorCode: 'gemini_error', errorDetail: 'Model gemini-3.1-flash-tts-preview, status 400. Google said: Voice not allowed.', onStop: noop, onErrorAction: noop }
    expect(render({ enabled: false, speech })).toContain('Model gemini-3.1-flash-tts-preview, status 400. Google said: Voice not allowed.')
    expect(render({ enabled: false, speech: { ...speech, errorDetail: null } })).not.toContain('Google said')
  })

  test('Given a non-Gemini dictation error, Then it keeps its old action and no Use local button', () => {
    const retry = render({ errorCode: 'mic_silent' })
    expect(retry).toContain('Retry')
    expect(retry).not.toContain('Use local')
    const download = render({ errorCode: 'model_missing' })
    expect(download).toContain('Download model')
    expect(download).not.toContain('Use local')
  })

  test('Given a Gemini reply error with and without a retry, Then Use local this time shows only with a retry', () => {
    const speech = { speaking: false, motionReduced: false, errorCode: 'gemini_rate_limited', onStop: noop, onErrorAction: noop }
    expect(render({ speech: { ...speech, canUseLocal: false } })).not.toContain('Use local this time')
    expect(render({ speech: { ...speech, canUseLocal: true } })).toContain('Use local this time')
  })
})

describe('Use local this time handlers', () => {
  const composer = { focus: vi.fn() }
  const inside = { closest: () => ({ querySelector: () => composer }) } as unknown as Element
  const initial = { gemini: useVoiceGeminiStore.getState(), voice: useVoiceStore.getState() }
  afterEach(() => {
    useVoiceGeminiStore.setState(initial.gemini)
    useVoiceStore.setState(initial.voice)
    composer.focus.mockClear()
  })

  test('Given a failed Dictation, When Use local is pressed, Then the next recording is local once, the error clears and focus goes to the composer', () => {
    const useLocalThisTime = vi.fn()
    const clearError = vi.fn()
    useVoiceGeminiStore.setState({ useLocalThisTime })
    useVoiceStore.setState({ clearError })
    chooseLocalForDictation(inside)
    expect(useLocalThisTime).toHaveBeenCalledExactlyOnceWith('dictation')
    expect(clearError).toHaveBeenCalledOnce()
    expect(composer.focus).toHaveBeenCalledOnce()
  })

  test('Given a failed reply, When Use local is pressed, Then that reply is spoken locally once and focus goes to the composer', () => {
    const speakLocalOnce = vi.fn().mockResolvedValue(true)
    const useLocalThisTime = vi.fn()
    useVoiceStore.setState({ speakLocalOnce })
    useVoiceGeminiStore.setState({ useLocalThisTime })
    chooseLocalForReplies(inside)
    expect(speakLocalOnce).toHaveBeenCalledOnce()
    expect(useLocalThisTime).not.toHaveBeenCalled()
    expect(composer.focus).toHaveBeenCalledOnce()
  })
})

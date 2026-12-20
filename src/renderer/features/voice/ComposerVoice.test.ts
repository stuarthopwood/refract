// The repo has no DOM, so the view renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Settings } from '../../../shared/model'
import { useSettingsStore } from '@/state/settings-store'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { useVoiceStore } from '@/state/voice-store'
import { chooseGeminiForDictation, chooseLocalForDictation, chooseLocalForReplies, ComposerVoiceView, detailLineOf, dictationMicAvailable, type ComposerVoiceViewProps } from './ComposerVoice'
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

  test('Given a failure carrying model, status and reason, Then its detail line names all three', () => {
    expect(detailLineOf({ model: 'gemini-3-flash', status: 503, reason: 'The model is overloaded.' })).toBe('Model gemini-3-flash, status 503. Google said: The model is overloaded.')
  })

  test('Given no failure or a failure with no detail, Then there is no detail line', () => {
    expect(detailLineOf(null)).toBeNull()
    expect(detailLineOf(undefined)).toBeNull()
    expect(detailLineOf({})).toBeNull()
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

  test('Given a missing local model, Then the alert names it, offers Download model then Use Gemini in that order, and neither truncates', () => {
    const html = render({ errorCode: 'model_missing', onUseGemini: noop })
    expect(html).toContain('Local dictation needs the speech model.')
    expect(html.indexOf('>Download model</button>')).toBeGreaterThan(-1)
    expect(html.indexOf('>Download model</button>')).toBeLessThan(html.indexOf('>Use Gemini</button>'))
    expect(html).toContain('aria-label="Use Gemini for Dictation"')
    expect(html).toContain('flex-wrap')
    expect(html).not.toMatch(/truncate|text-ellipsis/)
  })

  test('Given a missing local model and no saved key, Then Use Gemini is absent', () => {
    const html = render({ errorCode: 'model_missing' })
    expect(html).toContain('Download model')
    expect(html).not.toContain('Use Gemini')
  })

  test('Given a Gemini error and no local model, Then the one action is Download model, not Use local this time', () => {
    const html = render({ errorCode: 'gemini_offline', localModelReady: false })
    expect(html).toContain('Download model')
    expect(html).not.toContain('Use local')
    expect(render({ errorCode: 'gemini_offline', localModelReady: true })).toContain('Use local this time')
  })
})

describe('dictationMicAvailable', () => {
  const settings = (provider?: 'gemini' | 'local') => ({ voiceDictationProvider: provider }) as Settings

  test('Given Gemini plus a saved key and no local model, Then the mic shows', () => {
    expect(dictationMicAvailable(settings('gemini'), true, false)).toBe(true)
    expect(dictationMicAvailable(settings(), true, false)).toBe(true)
  })

  test('Given Gemini without a key (or an unread key), Then the mic is hidden', () => {
    expect(dictationMicAvailable(settings('gemini'), false, true)).toBe(false)
    expect(dictationMicAvailable(settings('gemini'), null, true)).toBe(false)
  })

  test('Given Local with no model, Then the mic still shows so its press can offer Download model; with the model it shows', () => {
    expect(dictationMicAvailable(settings('local'), true, false)).toBe(true)
    expect(dictationMicAvailable(settings(), false, false)).toBe(true)
    expect(dictationMicAvailable(settings('local'), true, true)).toBe(true)
  })
})

describe('Use local this time handlers', () => {
  const composer = { focus: vi.fn() }
  const inside = { closest: () => ({ querySelector: () => composer }) } as unknown as Element
  const initial = { gemini: useVoiceGeminiStore.getState(), voice: useVoiceStore.getState(), settings: useSettingsStore.getState() }
  afterEach(() => {
    useVoiceGeminiStore.setState(initial.gemini)
    useVoiceStore.setState(initial.voice)
    useSettingsStore.setState(initial.settings)
    composer.focus.mockClear()
  })

  test('Given a failed Dictation, When Use local is pressed, Then the start retries once at once with localOnce and no flag stays armed', async () => {
    const startRecording = vi.fn(async () => true)
    useVoiceStore.setState({ startRecording })
    await expect(chooseLocalForDictation(inside, 'session-1')).resolves.toBe(true)
    expect(startRecording).toHaveBeenCalledExactlyOnceWith('session-1', true)
    expect(useVoiceGeminiStore.getState().localOnce.dictation).toBeUndefined()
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

describe('Use Gemini handler', () => {
  const mic = { focus: vi.fn() }
  const composer = { focus: vi.fn() }
  const inside = {
    closest: () => ({ querySelector: (selector: string) => (selector.includes('Dictate') ? mic : composer) })
  } as unknown as Element
  const initial = { gemini: useVoiceGeminiStore.getState(), voice: useVoiceStore.getState() }
  afterEach(() => {
    useVoiceGeminiStore.setState(initial.gemini)
    useVoiceStore.setState(initial.voice)
    mic.focus.mockClear()
    composer.focus.mockClear()
  })

  test('Given the local model is missing, When Use Gemini is pressed, Then Dictation is saved as Gemini, the error clears, the start re-runs and focus is on the mic', async () => {
    const calls: string[] = []
    useVoiceGeminiStore.setState({ setProvider: vi.fn(async () => { calls.push('setProvider'); return true }) })
    useVoiceStore.setState({
      clearError: vi.fn(() => { calls.push('clearError') }),
      startRecording: vi.fn(async () => { calls.push('startRecording'); return true })
    })
    await expect(chooseGeminiForDictation(inside, 'session-1')).resolves.toBe(true)
    expect(useVoiceGeminiStore.getState().setProvider).toHaveBeenCalledExactlyOnceWith('dictation', 'gemini')
    expect(useVoiceStore.getState().startRecording).toHaveBeenCalledExactlyOnceWith('session-1')
    expect(calls).toEqual(['setProvider', 'clearError', 'startRecording'])
    expect(mic.focus).toHaveBeenCalledOnce()
    expect(composer.focus).not.toHaveBeenCalled()
  })

  test('Given the provider save is refused, When Use Gemini is pressed, Then nothing is retried and the error stays', async () => {
    const clearError = vi.fn()
    const startRecording = vi.fn()
    useVoiceGeminiStore.setState({ setProvider: vi.fn(async () => false) })
    useVoiceStore.setState({ clearError, startRecording })
    await expect(chooseGeminiForDictation(inside, 'session-1')).resolves.toBe(false)
    expect(clearError).not.toHaveBeenCalled()
    expect(startRecording).not.toHaveBeenCalled()
  })
})

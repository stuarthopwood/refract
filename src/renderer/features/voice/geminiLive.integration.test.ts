// No DOM here: the store runs against a fake bridge and the composer markup renders to a string, with the props ComposerVoice derives from the store.
// Named .test.ts, not .tsx, because vitest.config.ts only includes `src/**/*.test.ts`.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useVoiceStore } from '@/state/voice-store'
import type { LiveErrorCode, VoiceApi, VoiceLiveError, VoiceLiveState } from '../../../shared/ipc-voice'
import { ComposerVoiceView } from './ComposerVoice'
import { focusEndOrComposer, focusEndStep, focusEndWish, liveEndAnnouncement, liveViewOf } from './LiveControls'

const SESSION = 'p1'
const ok = { ok: true as const, value: undefined }
const noop = () => undefined

interface FakeBridge {
  api: Pick<VoiceApi, 'liveStart' | 'liveStop'>
  /** Every Live request in order, e.g. `liveStart`, `liveStart:localOnce`, `liveStop`. */
  calls: string[]
  /** The next `liveStart` is refused with this code. */
  refuseNextStart(code: string): void
}

function fakeBridge(): FakeBridge {
  const calls: string[] = []
  let refusal: string | null = null
  const api = {
    liveStart: async (_sessionId: string, options?: { localOnce?: boolean }) => {
      calls.push(options?.localOnce ? 'liveStart:localOnce' : 'liveStart')
      if (!refusal) return ok
      const code = refusal
      refusal = null
      return { ok: false as const, error: { code, message: `backend ${code}` } } as never
    },
    liveStop: async () => {
      calls.push('liveStop')
      return ok
    }
  }
  return { api, calls, refuseNextStart: (code) => (refusal = code) }
}

const failure = (code: LiveErrorCode, canUseLocal: boolean): VoiceLiveError => ({ sessionId: SESSION, code, message: 'backend words', canUseLocal })
const liveState = (patch: Partial<VoiceLiveState> = {}): VoiceLiveState => ({ sessionId: SESSION, state: 'listening', provider: 'gemini', ...patch })

function renderLive(sessionId = SESSION, localOnce = false): string {
  const { live, liveError } = useVoiceStore.getState()
  const view = liveViewOf(live, liveError, sessionId, localOnce)
  const props = { ...view, onStart: noop, onEnd: noop, onRetry: noop, onUseLocal: async () => true, onOpenSettings: noop }
  const composer = createElement(ComposerVoiceView, {
    enabled: false,
    chord: [],
    phase: null,
    recordingStyle: 'click',
    elapsedMs: 0,
    motionReduced: false,
    errorCode: null,
    downloadPercent: null,
    onStart: noop,
    onStop: noop,
    onCancel: noop,
    onErrorAction: noop,
    live: props
  })
  return renderToStaticMarkup(createElement(TooltipProvider, null, composer))
}

// No DOM here, so drop tags by scanning rather than by regex.
const stripTags = (markup: string): string => {
  let text = ''
  let inTag = false
  for (const char of markup) {
    if (char === '<') inTag = true
    else if (char === '>' && inTag) inTag = false
    else if (!inTag) text += char
  }
  return text
}
const buttonLabels = (html: string): string[] => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => stripTags(match[1] ?? '').trim())
const alertLabels = (html: string): string[] => buttonLabels(html).filter((label) => label !== '')

describe('Gemini Live composer with a fake bridge (#2504)', () => {
  let bridge: FakeBridge

  beforeEach(() => {
    bridge = fakeBridge()
    vi.stubGlobal('window', { refract: { voice: bridge.api } })
    useVoiceStore.setState({ live: null, liveError: null, liveNotices: {}, voiceTurns: {} })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('Given no Live conversation, Then Start shows and no engine line does', () => {
    const html = renderLive()
    expect(html).toContain('aria-label="Start Live conversation"')
    expect(html).not.toContain('Microphone on')
  })

  it('Given Start is pressed, Then liveStart reaches the bridge once with no options', async () => {
    await expect(useVoiceStore.getState().startLive(SESSION)).resolves.toBe(true)
    expect(bridge.calls).toEqual(['liveStart'])
  })

  it('Given a Gemini run, Then End and "Microphone on · Gemini" show', () => {
    useVoiceStore.getState().applyLiveState(liveState())
    const html = renderLive()
    expect(html).toContain('aria-label="End Live conversation"')
    expect(html).toContain('Microphone on · Gemini')
  })

  it('Given a local run, Then the engine reads Local, and "Local (this session)" after a one-off start', () => {
    useVoiceStore.getState().applyLiveState(liveState({ provider: 'local' }))
    expect(renderLive()).toContain('Microphone on · Local<')
    expect(renderLive(SESSION, true)).toContain('Microphone on · Local (this session)')
  })

  it('Given a run in another Session, Then this composer shows Start', () => {
    useVoiceStore.getState().applyLiveState(liveState({ sessionId: 'other' }))
    expect(renderLive()).toContain('aria-label="Start Live conversation"')
  })

  it('Given a run that ended, Then Start shows again', () => {
    useVoiceStore.getState().applyLiveState(liveState({ state: 'ended', reason: 'user' }))
    expect(renderLive()).toContain('aria-label="Start Live conversation"')
  })

  it('Given Use local this time, Then liveStart carries localOnce', async () => {
    await useVoiceStore.getState().startLive(SESSION, true)
    expect(bridge.calls).toEqual(['liveStart:localOnce'])
  })

  it.each([
    ['gemini_offline', true, ['Retry', 'Use local this time']],
    ['gemini_rate_limited', true, ['Retry', 'Use local this time']],
    ['gemini_missing_key', true, ['Use local this time', 'Open Voice settings']],
    ['gemini_invalid_key', true, ['Use local this time', 'Open Voice settings']],
    ['gemini_voice_rejected', true, ['Use local this time', 'Open Voice settings']],
    ['live_local_unavailable', true, ['Open Voice settings']]
  ] as const)('Given %s with canUseLocal %s, Then the actions are %j', (code, canUseLocal, actions) => {
    useVoiceStore.getState().applyLiveError(failure(code, canUseLocal))
    expect(alertLabels(renderLive())).toEqual([...actions])
  })

  it.each(['gemini_offline', 'gemini_rate_limited', 'gemini_missing_key', 'gemini_invalid_key', 'gemini_voice_rejected'] as const)(
    'Given %s and canUseLocal false, Then "Use local this time" is hidden',
    (code) => {
      useVoiceStore.getState().applyLiveError(failure(code, false))
      expect(renderLive()).not.toContain('Use local this time')
    }
  )

  it('Given the rejected voice, Then the copy names Paid Tier 3', () => {
    useVoiceStore.getState().applyLiveError(failure('gemini_voice_rejected', true))
    expect(renderLive()).toContain('Paid Tier 3')
  })

  it('Given a failure arriving over the bridge, Then it shows as a status', () => {
    useVoiceStore.getState().applyLiveError(failure('gemini_offline', true))
    expect(renderLive()).toContain('role="status"')
  })

  it('Given a failure with model, status and reason, Then the visible alert shows the detail line', () => {
    useVoiceStore.getState().applyLiveError({ ...failure('gemini_error', true), model: 'gemini-nonexistent-live', status: 1008, reason: 'Model not found' })
    expect(renderLive()).toContain('[overflow-wrap:anywhere]">Model gemini-nonexistent-live, status 1008. Google said: Model not found.</')
  })

  it('Given a failure with no detail fields, Then the visible alert shows no detail line', () => {
    useVoiceStore.getState().applyLiveError(failure('gemini_error', true))
    const html = renderLive()
    expect(html).toContain('role="status"')
    expect(html).not.toMatch(/Google said|, status \d/)
  })

  it('Given a start refused with live_local_unavailable, Then only Open Voice settings shows, with no local option', async () => {
    bridge.refuseNextStart('live_local_unavailable')
    await expect(useVoiceStore.getState().startLive(SESSION, true)).resolves.toBe(false)
    const html = renderLive()
    expect(alertLabels(html)).toEqual(['Open Voice settings'])
    expect(html).toContain("Local Live isn&#x27;t available yet. Add a Gemini key in Voice settings.")
  })

  it('Given a failure in another Session, Then this composer shows no alert', () => {
    useVoiceStore.getState().applyLiveError({ ...failure('gemini_offline', true), sessionId: 'other' })
    expect(renderLive()).not.toContain('role="status"')
  })

  it('Given a new start, Then the last failure clears', async () => {
    useVoiceStore.getState().applyLiveError(failure('gemini_offline', true))
    await useVoiceStore.getState().startLive(SESSION)
    expect(renderLive()).not.toContain('role="status"')
  })

  it('Given End is pressed, Then liveStop reaches the bridge', async () => {
    await useVoiceStore.getState().stopLive()
    expect(bridge.calls).toEqual(['liveStop'])
  })

  it('Given a start refused with internal (the sidecar failed to launch), Then Retry shows', async () => {
    bridge.refuseNextStart('internal')
    await expect(useVoiceStore.getState().startLive(SESSION)).resolves.toBe(false)
    expect(alertLabels(renderLive())).toEqual(['Retry'])
  })

  it('Given End is refused while a run is active, Then the message shows with no Retry', async () => {
    const refused = { ok: false as const, error: { code: 'internal', message: 'backend internal' } }
    vi.stubGlobal('window', { refract: { voice: { ...bridge.api, liveStop: async () => refused } } })
    useVoiceStore.getState().applyLiveState(liveState())
    await useVoiceStore.getState().stopLive()
    const html = renderLive()
    expect(html).toContain('role="status"')
    expect(alertLabels(html)).toEqual([])
  })
})

describe('focusEndOrComposer', () => {
  it('Given End exists, Then End takes focus', () => {
    const end = { focus: vi.fn() }
    const composer = { focus: vi.fn() }
    expect(focusEndOrComposer(end, composer)).toBe(true)
    expect(end.focus).toHaveBeenCalledOnce()
    expect(composer.focus).not.toHaveBeenCalled()
  })

  it('Given no End, Then the composer takes focus', () => {
    const composer = { focus: vi.fn() }
    expect(focusEndOrComposer(null, composer)).toBe(true)
    expect(composer.focus).toHaveBeenCalledOnce()
  })

  it('Given neither, Then nothing is focused', () => {
    expect(focusEndOrComposer(null, null)).toBe(false)
  })
})

describe('liveEndAnnouncement', () => {
  const ended = (reason: NonNullable<VoiceLiveState['reason']>): VoiceLiveState => liveState({ state: 'ended', reason })
  const entry = (kind: 'idle-timeout' | 'limit' | 'playback-dropped', message: string, at = 1) => ({ notice: { sessionId: SESSION, kind, message }, at })

  it('Given a failure before the end, Then the generic line is skipped so the failure stays the last thing heard', () => {
    expect(liveEndAnnouncement(true, ended('error'), undefined, 'Live conversation ended', null)).toBeNull()
  })

  it.each([
    ['idle-timeout', 'The conversation ended after a long silence.'],
    ['limit', 'The Gemini Live session reached its limit.']
  ] as const)('Given a %s close, Then the notice text is announced, not the generic line', (reason, message) => {
    expect(liveEndAnnouncement(false, ended(reason), [entry(reason, message, 500)], 'Live conversation ended', 100)).toBe(`Live conversation ended: ${message}`)
  })

  it('Given an idle close with an older limit notice only, Then the generic line is used', () => {
    expect(liveEndAnnouncement(false, ended('idle-timeout'), [entry('limit', 'old')], 'Live conversation ended', null)).toBe('Live conversation ended')
  })

  it('Given a user close with a leftover notice, Then the generic line is used', () => {
    expect(liveEndAnnouncement(false, ended('user'), [entry('limit', 'old')], 'Live conversation ended', null)).toBe('Live conversation ended')
  })

  it('Given a limit close whose only limit notice came from an earlier run, Then the generic line is used, not the stale notice', () => {
    const stale = entry('limit', 'The previous run reached its limit.', 100)
    expect(liveEndAnnouncement(false, ended('limit'), [stale], 'Live conversation ended', 200)).toBe('Live conversation ended')
  })

  it('Given limit notices from an earlier and the current run, Then the current run notice is announced', () => {
    const notices = [entry('limit', 'previous', 100), entry('limit', 'current', 300)]
    expect(liveEndAnnouncement(false, ended('limit'), notices, 'Live conversation ended', 200)).toBe('Live conversation ended: current')
  })
})

describe('focusEndStep', () => {
  it('Given a pending focus and End now showing, Then End takes focus once and the flag is spent', () => {
    expect(focusEndStep(true, true, false, false)).toEqual({ focus: true, pending: false })
  })

  it('Given a pending focus and the run not yet active, Then it keeps waiting', () => {
    expect(focusEndStep(true, false, false, false)).toEqual({ focus: false, pending: true })
  })

  it('Given a pending focus and the run ended before End took focus, Then the flag is dropped so the next Start does not refocus End', () => {
    expect(focusEndStep(true, false, true, false)).toEqual({ focus: false, pending: false })
  })

  it('Given a pending focus and a failure, Then the flag is dropped', () => {
    expect(focusEndStep(true, false, false, true)).toEqual({ focus: false, pending: false })
  })

  it('Given no pending focus, Then nothing is focused', () => {
    expect(focusEndStep(false, true, false, false)).toEqual({ focus: false, pending: false })
  })
})

describe('focusEndWish', () => {
  it('Given the local start was accepted and the run is still starting, Then the focus wish is set', () => {
    expect(focusEndWish(true, false, false)).toBe(true)
  })

  it('Given the local start was accepted and End is already showing, Then the focus wish is set', () => {
    expect(focusEndWish(true, true, true)).toBe(true)
  })

  it('Given the run came and ended before the start call resolved, Then no wish is left to refocus End on a later Start', () => {
    expect(focusEndWish(true, false, true)).toBe(false)
  })

  it('Given the start was refused, Then no wish is set', () => {
    expect(focusEndWish(false, false, false)).toBe(false)
  })
})

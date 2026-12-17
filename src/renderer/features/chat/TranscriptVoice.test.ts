// No DOM here: the real Transcript renders to a string over the real stores. zustand reads its initial state on a
// server render, so each store's initial-state object is overwritten with the live state just before the render.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

// `@/state` registers its stores on `window` when it loads, so the stub must exist first: a static import would load it too early.
vi.hoisted(() => vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined }))
const { useTranscriptStore } = await import('@/state')
const { useVoiceStore } = await import('@/state/voice-store')
const { Transcript } = await import('./Transcript')

const SESSION = 'p1'

const stores = [useVoiceStore, useTranscriptStore]
const pristine = stores.map((store) => ({ ...store.getInitialState() }))

function renderTranscript(): string {
  stores.forEach((store) => Object.assign(store.getInitialState(), store.getState()))
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(Transcript, { sessionId: SESSION, hasHistory: true })))
}

describe('Transcript with a Live conversation', () => {
  beforeEach(() => {
    useVoiceStore.setState({ voiceTurns: {}, liveNotices: {} })
    useTranscriptStore.getState().reset(SESSION, [{ kind: 'user', id: 'u1', text: 'typed question', at: 1000 }])
  })

  afterEach(() => {
    stores.forEach((store, index) => Object.assign(store.getInitialState(), pristine[index]))
  })

  it('Given a spoken turn and an ended Live conversation, Then the transcript shows the turn and the ended notice in order', () => {
    const voice = useVoiceStore.getState()
    voice.applyTurnAdded({ sessionId: SESSION, turn: { id: 't1', liveSessionId: 'l1', role: 'user', text: 'spoken question', at: 2000 } })
    voice.applyLiveNotice({ sessionId: SESSION, kind: 'idle-timeout', message: 'Stopped after silence.' })
    const html = renderTranscript()
    expect(html).toContain('typed question')
    expect(html).toContain('spoken question')
    expect(html).toContain('Live conversation ended: Stopped after silence.')
    expect(html.indexOf('typed question')).toBeLessThan(html.indexOf('spoken question'))
    expect(html.indexOf('spoken question')).toBeLessThan(html.indexOf('Live conversation ended'))
  })

  it('Given dropped audio, Then the transcript shows the warning', () => {
    useVoiceStore.getState().applyLiveNotice({ sessionId: SESSION, kind: 'playback-dropped', message: '' })
    expect(renderTranscript()).toContain('Some Live audio was dropped.')
  })

  it('Given a turn in another Session, Then this transcript does not show it', () => {
    useVoiceStore.getState().applyTurnAdded({ sessionId: 'other', turn: { id: 't9', liveSessionId: 'l1', role: 'user', text: 'elsewhere', at: 2000 } })
    expect(renderTranscript()).not.toContain('elsewhere')
  })
})

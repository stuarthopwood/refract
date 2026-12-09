// No jsdom: the corner is rendered to a string over mocked stores and a stubbed canvas, since the
// canvas has its own tests. Effects are collected and run after the render, with the DOM edges
// (document, window.refract, the two buttons' refs) stubbed. Covers the Personal-only gate, hide and
// restore with focus hand-off, composer activity, and which pane animates.
import { createElement } from 'react'
import type * as ReactModule from 'react'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useDraftStore } from '@/state/draft-store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CharacterCanvasProps } from './CharacterCanvas'
import type { CharacterState } from './useCharacterState'
import { PersonalAgentCharacter, CHARACTER_CORNER_CLASS } from './PersonalAgentCharacter'
import { ShowCharacterButton } from './ShowCharacterButton'
import { setCharacterHidden } from './characterHidden'
import { validManifest } from './manifest.fixture.spec'

type Effect = () => void | (() => void)
interface ButtonProps {
  onClick: () => void
  ref?: { current: { focus: () => void } | null }
  'aria-label'?: string
  className?: string
  label?: string
  children?: unknown
}

const mocks = vi.hoisted(() => ({
  sessions: [] as { id: string; kind: string; status: string }[],
  settings: {} as Record<string, unknown>,
  split: { paneSessionIds: ['s1'], focusedIndex: 0 },
  character: null as unknown,
  effects: [] as Effect[],
  hide: null as unknown,
  show: null as unknown
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactModule>()),
  useEffect: (effect: Effect) => void mocks.effects.push(effect)
}))
vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions }),
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: mocks.settings }),
  useSplitStore: (select: (state: object) => unknown) => select(mocks.split),
  useTranscriptStore: (select: (state: object) => unknown) => select({ bySession: {} })
}))
vi.mock('./useCharacterState', () => ({ useCharacterState: (sessionId: string | null) => (sessionId === null ? null : mocks.character) }))
vi.mock('./CharacterCanvas', () => ({
  CharacterCanvas: (props: CharacterCanvasProps) =>
    createElement('canvas', { role: 'img', 'aria-label': `character ${props.emotion}`, 'data-pane-focused': String(props.paneFocused) })
}))
// The buttons are replaced so a test can press them and see which one a focus request reaches.
vi.mock('@/components/IconButton', () => ({
  IconButton: (props: ButtonProps) => {
    mocks.hide = props
    return createElement('button', { 'aria-label': props.label, className: props.className }, props.children as never)
  }
}))
vi.mock('@/components/ui/button', () => ({
  Button: (props: ButtonProps) => {
    mocks.show = props
    return createElement('button', { 'aria-label': props['aria-label'] }, props.children as never)
  }
}))

const PERSONAL = { id: 's1', kind: 'personal', status: 'idle' }
const PROJECT = { id: 's1', kind: 'default', status: 'idle' }
const STATE: CharacterState = { emotion: 'thinking', restEmotion: 'thinking', frameKey: 'thinking', manifest: validManifest() }

const cleanups: (() => void)[] = []
const dom = { userActive: vi.fn(), composerFocus: vi.fn(), hideFocus: vi.fn(), showFocus: vi.fn(), query: vi.fn() }

/** Renders, then runs the effects the render queued, with each button's ref pointing at a spy. */
function mount(element: ReactElement): string {
  const html = renderToStaticMarkup(element)
  const hide = mocks.hide as ButtonProps | null
  const show = mocks.show as ButtonProps | null
  if (hide?.ref) hide.ref.current = { focus: dom.hideFocus }
  if (show?.ref) show.ref.current = { focus: dom.showFocus }
  for (const effect of mocks.effects.splice(0)) {
    const cleanup = effect()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
  return html
}

const corner = (paneIndex = 0) => mount(createElement(TooltipProvider, null, createElement(PersonalAgentCharacter, { sessionId: 's1', paneIndex })))
const showButton = () => mount(createElement(ShowCharacterButton, { sessionId: 's1' }))

describe('PersonalAgentCharacter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.sessions = [PERSONAL]
    mocks.settings = {}
    mocks.split = { paneSessionIds: ['s1'], focusedIndex: 0 }
    mocks.character = STATE
    mocks.hide = null
    mocks.show = null
    for (const spy of Object.values(dom)) spy.mockReset()
    dom.query.mockReturnValue({ focus: dom.composerFocus })
    useDraftStore.setState({ bySession: {} })
    vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), querySelector: dom.query })
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    vi.stubGlobal('window', { refract: { avatar: { userActive: dom.userActive } } })
  })
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
    setCharacterHidden('s1', false)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('Given a Project Session, When rendered, Then no character and no Show button', () => {
    mocks.sessions = [PROJECT]
    expect(corner()).toBe('')
    setCharacterHidden('s1', true)
    expect(showButton()).toBe('')
  })

  it('Given the Personal Agent Session, When rendered, Then the corner holds the canvas and one named Hide button of at least 36px', () => {
    const html = corner()
    expect(html).toContain(CHARACTER_CORNER_CLASS)
    expect(html).toContain('aria-label="character thinking"')
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Hide character"')
    expect(html).toContain('size-9')
    expect(html).toContain('bg-surface-1')
    expect(html).not.toContain('tabindex')
  })

  it('Given Show character is off, When rendered, Then nothing shows; a missing key reads as on', () => {
    mocks.settings = { personalAgentCharacter: false }
    expect(corner()).toBe('')
    mocks.settings = {}
    expect(corner()).toContain(CHARACTER_CORNER_CLASS)
  })

  it('Given the manifest has not validated, When rendered, Then no corner and so no gutter', () => {
    mocks.character = null
    expect(corner()).toBe('')
  })

  it('Given Hide character is pressed, When rendered, Then the corner goes, Show character appears, and pressing it restores', () => {
    expect(showButton()).toBe('')
    setCharacterHidden('s1', true)
    expect(corner()).toBe('')
    const html = showButton()
    expect(html).toContain('aria-label="Show character, Personal Agent"')
    setCharacterHidden('s1', false)
    expect(corner()).toContain(CHARACTER_CORNER_CLASS)
    expect(showButton()).toBe('')
  })

  it('Given two panes, When the second has focus, Then only it is told it is focused', () => {
    mocks.split = { paneSessionIds: ['s1', 's2'], focusedIndex: 1 }
    expect(corner(0)).toContain('data-pane-focused="false"')
    expect(corner(1)).toContain('data-pane-focused="true"')
  })

  it('Given one pane, When rendered, Then it is focused whatever the focused index says', () => {
    mocks.split = { paneSessionIds: ['s1'], focusedIndex: 3 }
    expect(corner(0)).toContain('data-pane-focused="true"')
  })

  describe('composer activity', () => {
    it('Given the Personal Agent Session is mounted, When the composer draft gains text, Then the character is told the developer is active', () => {
      corner()
      useDraftStore.getState().setText('s1', 'hello')
      expect(dom.userActive.mock.calls).toEqual([['s1', true]])
    })

    it('Given a Project Session is mounted, When its composer draft gains text, Then nothing is sent', () => {
      mocks.sessions = [PROJECT]
      corner()
      useDraftStore.getState().setText('s1', 'hello')
      expect(dom.userActive).not.toHaveBeenCalled()
    })
  })

  describe('focus on hide and show', () => {
    const pressHide = () => (mocks.hide as ButtonProps).onClick()
    const pressShow = () => (mocks.show as ButtonProps).onClick()

    it('Given the corner shows, When Hide is pressed and the Show button mounts, Then Show takes focus and the composer does not', () => {
      corner()
      pressHide()
      showButton()
      vi.advanceTimersByTime(5000)
      expect(dom.showFocus).toHaveBeenCalledTimes(1)
      expect(dom.composerFocus).not.toHaveBeenCalled()
    })

    it("Given the corner shows, When Hide is pressed and no Show button mounts, Then focus falls back to this pane's composer", () => {
      corner()
      pressHide()
      expect(dom.composerFocus).not.toHaveBeenCalled()
      vi.advanceTimersByTime(300)
      expect(dom.query).toHaveBeenCalledWith('[data-session-pane="s1"] [aria-label="Message"]')
      expect(dom.composerFocus).toHaveBeenCalledTimes(1)
    })

    it('Given the character is hidden, When Show is pressed and the corner remounts, Then Hide takes focus', () => {
      setCharacterHidden('s1', true)
      showButton()
      pressShow()
      expect(corner()).toContain(CHARACTER_CORNER_CLASS)
      expect(dom.hideFocus).toHaveBeenCalledTimes(1)
    })

    it('Given no focus request is pending, When the corner mounts, Then Hide does not take focus', () => {
      corner()
      expect(dom.hideFocus).not.toHaveBeenCalled()
    })
  })
})

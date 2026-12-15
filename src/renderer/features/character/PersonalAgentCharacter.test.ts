// No jsdom: the corner is rendered to a string over mocked stores and a stubbed canvas, since the
// canvas has its own tests. Effects are collected and run after the render, with the DOM edges
// (document, window.refract) stubbed. Covers the Personal-only gate, Hide writing the persisted
// setting with focus going to the composer, composer activity, and which pane animates.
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
import { validManifest } from './manifest.fixture.spec'

type Effect = () => void | (() => void)
interface ButtonProps {
  onClick: () => void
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
  setCharacterOn: vi.fn()
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactModule>()),
  useEffect: (effect: Effect) => void mocks.effects.push(effect)
}))
vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions }),
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: mocks.settings, setPersonalAgentCharacter: mocks.setCharacterOn }),
  useSplitStore: (select: (state: object) => unknown) => select(mocks.split),
  useTranscriptStore: (select: (state: object) => unknown) => select({ bySession: {} })
}))
vi.mock('./useCharacterState', () => ({ useCharacterState: (sessionId: string | null) => (sessionId === null ? null : mocks.character) }))
vi.mock('./CharacterCanvas', () => ({
  CharacterCanvas: (props: CharacterCanvasProps) =>
    createElement('canvas', { role: 'img', 'aria-label': `character ${props.emotion}`, 'data-pane-focused': String(props.paneFocused), 'data-size-px': String(props.sizePx) })
}))
// The button is replaced so a test can press it.
vi.mock('@/components/IconButton', () => ({
  IconButton: (props: ButtonProps) => {
    mocks.hide = props
    return createElement('button', { 'aria-label': props.label, className: props.className }, props.children as never)
  }
}))

const PERSONAL = { id: 's1', kind: 'personal', status: 'idle' }
const PROJECT = { id: 's1', kind: 'default', status: 'idle' }
const STATE: CharacterState = { emotion: 'thinking', restEmotion: 'thinking', frameKey: 'thinking', manifest: validManifest() }

const cleanups: (() => void)[] = []
const dom = { userActive: vi.fn(), composerFocus: vi.fn(), query: vi.fn() }

/** Renders, then runs the effects the render queued. */
function mount(element: ReactElement): string {
  const html = renderToStaticMarkup(element)
  for (const effect of mocks.effects.splice(0)) {
    const cleanup = effect()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
  return html
}

const corner = (paneIndex = 0) => mount(createElement(TooltipProvider, null, createElement(PersonalAgentCharacter, { sessionId: 's1', paneIndex })))

describe('PersonalAgentCharacter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.sessions = [PERSONAL]
    mocks.settings = {}
    mocks.split = { paneSessionIds: ['s1'], focusedIndex: 0 }
    mocks.character = STATE
    mocks.hide = null
    mocks.setCharacterOn.mockReset()
    for (const spy of Object.values(dom)) spy.mockReset()
    dom.query.mockReturnValue({ focus: dom.composerFocus })
    useDraftStore.setState({ bySession: {} })
    vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), querySelector: dom.query })
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    vi.stubGlobal('window', { refract: { avatar: { userActive: dom.userActive } } })
  })
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('Given a Project Session, When rendered, Then no character', () => {
    mocks.sessions = [PROJECT]
    expect(corner()).toBe('')
  })

  it('Given the Personal Agent Session, When rendered, Then the corner holds the canvas and one named 24px Hide button revealed only by opacity', () => {
    const html = corner()
    expect(html).toContain(CHARACTER_CORNER_CLASS)
    expect(html).toContain('aria-label="character thinking"')
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Hide character"')
    expect((mocks.hide as ButtonProps & { size: string }).size).toBe('icon-xs')
    expect(html).not.toContain('size-9')
    expect(html).toContain('bg-surface-1')
    expect(html).toContain('opacity-0')
    expect(html).toContain('group-hover/character:opacity-100')
    expect(html).toContain('group-focus-within/character:opacity-100')
    expect(html).not.toMatch(/class="[^"]*(?<![\w-])(hidden|invisible)(?![\w-])/)
    expect(html).not.toContain('tabindex')
  })

  it('Given the corner shows, When rendered, Then the wrapper lets clicks through and only a revealed Hide takes the pointer', () => {
    const html = corner()
    const wrapper = html.match(/<div[^>]*character-corner[^>]*>/)?.[0] ?? ''
    const hide = html.match(/<button[^>]*>/)?.[0] ?? ''
    expect(wrapper).toContain('pointer-events-none')
    expect(wrapper).not.toContain('pointer-events-auto')
    expect(hide).toContain('pointer-events-none')
    for (const reveal of ['group-hover/character', 'group-focus-within/character']) expect(hide).toContain(`${reveal}:pointer-events-auto`)
  })

  it('Given a device without hover or forced colours, When rendered, Then Hide is always revealed and offset off the character', () => {
    const hide = corner().match(/<button[^>]*>/)?.[0] ?? ''
    expect(hide).toContain('[@media(hover:none)]:opacity-100')
    expect(hide).toContain('[@media(hover:none)]:pointer-events-auto')
    expect(hide).toContain('forced-colors:opacity-100')
    expect(hide).toContain('forced-colors:pointer-events-auto')
    expect(hide).toContain('-top-2')
    expect(hide).toContain('-right-2')
  })

  it.each([
    ['small', 64],
    ['medium', 128],
    ['large', 256]
  ])('Given the corner size is %s, When rendered, Then the canvas is %i px and the gutter keys on the size', (size, px) => {
    mocks.settings = { personalAgentCharacterCornerSize: size }
    const html = corner()
    expect(html).toContain(`data-size-px="${px}"`)
    expect(html).toContain(`data-character-size="${size}"`)
  })

  it('Given no corner size is stored, When rendered, Then the corner is medium', () => {
    expect(corner()).toContain('data-character-size="medium"')
  })

  it('Given only a Session list placement is on, When rendered, Then no corner shows but composer activity is still reported', () => {
    mocks.settings = { personalAgentCharacter: false, personalAgentCharacterRow: true }
    expect(corner()).toBe('')
    useDraftStore.getState().setText('s1', 'hello')
    expect(dom.userActive.mock.calls).toEqual([['s1', true]])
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

  it('Given the Settings switch is turned back on, When rendered, Then the corner returns with no Show button', () => {
    mocks.settings = { personalAgentCharacter: false }
    expect(corner()).toBe('')
    mocks.settings = { personalAgentCharacter: true }
    const html = corner()
    expect(html).toContain(CHARACTER_CORNER_CLASS)
    expect(html).not.toContain('Show character')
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

  describe('Hide character', () => {
    const pressHide = () => (mocks.hide as ButtonProps).onClick()

    it('Given the corner shows, When Hide is pressed, Then the persisted setting is turned off once', () => {
      corner()
      pressHide()
      expect(mocks.setCharacterOn).toHaveBeenCalledExactlyOnceWith(false)
    })

    it("Given the corner shows, When Hide is pressed, Then focus goes to this pane's composer", () => {
      corner()
      pressHide()
      expect(dom.query).toHaveBeenCalledWith('[data-session-pane="s1"] [aria-label="Message"]')
      expect(dom.composerFocus).toHaveBeenCalledTimes(1)
    })
  })
})

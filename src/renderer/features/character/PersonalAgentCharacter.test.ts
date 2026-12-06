// No jsdom: the corner is rendered to a string over mocked stores and a stubbed canvas, since the
// canvas has its own tests. Covers the Personal-only gate, hide and restore, and which pane animates.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TooltipProvider } from '@/components/ui/tooltip'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CharacterCanvasProps } from './CharacterCanvas'
import type { CharacterState } from './useCharacterState'
import { PersonalAgentCharacter, CHARACTER_CORNER_CLASS } from './PersonalAgentCharacter'
import { ShowCharacterButton } from './ShowCharacterButton'
import { setCharacterHidden } from './characterHidden'
import { validManifest } from './testManifest'

const mocks = vi.hoisted(() => ({
  sessions: [] as { id: string; kind: string; status: string }[],
  settings: {} as Record<string, unknown>,
  split: { paneSessionIds: ['s1'], focusedIndex: 0 },
  character: null as unknown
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

const PERSONAL = { id: 's1', kind: 'personal', status: 'idle' }
const PROJECT = { id: 's1', kind: 'default', status: 'idle' }
const STATE: CharacterState = { emotion: 'thinking', restEmotion: 'thinking', frameKey: 'thinking', manifest: validManifest() }

const corner = (paneIndex = 0) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(PersonalAgentCharacter, { sessionId: 's1', paneIndex })))
const showButton = () => renderToStaticMarkup(createElement(ShowCharacterButton, { sessionId: 's1' }))

describe('PersonalAgentCharacter', () => {
  beforeEach(() => {
    mocks.sessions = [PERSONAL]
    mocks.settings = {}
    mocks.split = { paneSessionIds: ['s1'], focusedIndex: 0 }
    mocks.character = STATE
  })
  afterEach(() => setCharacterHidden('s1', false))

  it('Given a Project Session, When rendered, Then no character and no Show button', () => {
    mocks.sessions = [PROJECT]
    expect(corner()).toBe('')
    setCharacterHidden('s1', true)
    expect(showButton()).toBe('')
  })

  it('Given the Personal Agent Session, When rendered, Then the corner holds the canvas and one named Hide button', () => {
    const html = corner()
    expect(html).toContain(CHARACTER_CORNER_CLASS)
    expect(html).toContain('aria-label="character thinking"')
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Hide character"')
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
    expect(showButton()).toContain('Show character')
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
})

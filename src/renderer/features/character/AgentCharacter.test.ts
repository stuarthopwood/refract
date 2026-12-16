// No jsdom: each placement is rendered to a string over mocked stores and a stubbed canvas.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CharacterCanvasProps } from './CharacterCanvas'
import type { CharacterState } from './useCharacterState'
import { AgentCharacter } from './AgentCharacter'
import { validManifest } from './manifest.fixture.spec'

const mocks = vi.hoisted(() => ({
  sessions: [] as { id: string; kind: string; status: string }[],
  settings: {} as Record<string, unknown>,
  character: null as unknown
}))

vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions }),
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: mocks.settings }),
  useTranscriptStore: (select: (state: object) => unknown) => select({ bySession: {} })
}))
vi.mock('./useCharacterState', () => ({ useCharacterState: (sessionId: string | null) => (sessionId === null ? null : mocks.character) }))
vi.mock('./CharacterCanvas', () => ({
  CharacterCanvas: (props: CharacterCanvasProps) => createElement('canvas', { 'data-size-px': String(props.sizePx), 'data-pane-focused': String(props.paneFocused) })
}))

const STATE: CharacterState = { emotion: 'idle', restEmotion: 'idle', frameKey: 'idle', manifest: validManifest() }
const render = (props: Partial<Parameters<typeof AgentCharacter>[0]> = {}): string =>
  renderToStaticMarkup(createElement(AgentCharacter, { sessionId: 's1', placement: 'row', ...props }))

describe('AgentCharacter', () => {
  beforeEach(() => {
    mocks.sessions = [{ id: 's1', kind: 'personal', status: 'idle' }]
    mocks.settings = {}
    mocks.character = STATE
  })

  it('Given the row and footer switches are unset, When rendered, Then they show nothing while the corner does', () => {
    expect(render({ placement: 'row' })).toBe('')
    expect(render({ placement: 'footer' })).toBe('')
    expect(render({ placement: 'corner' })).toContain('data-character-placement="corner"')
  })

  it.each([
    ['row', 'personalAgentCharacterRow'],
    ['footer', 'personalAgentCharacterFooter']
  ] as const)('Given the %s switch is on, When rendered, Then only that placement shows', (placement, key) => {
    mocks.settings = { personalAgentCharacter: false, [key]: true }
    expect(render({ placement })).toContain(`data-character-placement="${placement}"`)
    expect(render({ placement: 'corner' })).toBe('')
  })

  it('Given a switch is on, When the Session is not the Personal Agent Session, Then nothing shows and no height is reserved', () => {
    mocks.settings = { personalAgentCharacterRow: true }
    mocks.sessions = [{ id: 's1', kind: 'default', status: 'idle' }]
    expect(render({ placement: 'row' })).toBe('')
  })

  it('Given the manifest has not validated, When rendered, Then nothing shows', () => {
    mocks.character = null
    expect(render({ placement: 'corner' })).toBe('')
  })

  it('Given each placement has its own size, When rendered, Then each canvas takes its own', () => {
    mocks.settings = {
      personalAgentCharacterRow: true,
      personalAgentCharacterFooter: true,
      personalAgentCharacterCornerSize: 'small',
      personalAgentCharacterRowSize: 'medium',
      personalAgentCharacterFooterSize: 'large'
    }
    expect(render({ placement: 'corner' })).toContain('data-size-px="64"')
    expect(render({ placement: 'row' })).toContain('data-size-px="128"')
    expect(render({ placement: 'footer' })).toContain('data-size-px="256"')
  })

  it('Given a stored size outside the contract, When rendered, Then it reads as medium', () => {
    mocks.settings = { personalAgentCharacterCornerSize: 'huge' }
    expect(render({ placement: 'corner' })).toContain('data-size-px="128"')
  })

  it('Given a fitted size, When rendered, Then it wins over the chosen size but the chosen size stays on the root', () => {
    mocks.settings = { personalAgentCharacterRow: true, personalAgentCharacterRowSize: 'large' }
    const html = render({ placement: 'row', sizePx: 64 })
    expect(html).toContain('data-size-px="64"')
    expect(html).toContain('data-character-size="large"')
  })

  it('Given a pane that is not focused, When rendered, Then its canvas is told so and defaults to focused', () => {
    expect(render({ placement: 'corner', paneFocused: false })).toContain('data-pane-focused="false"')
    expect(render({ placement: 'corner' })).toContain('data-pane-focused="true"')
  })

  it('Given overlay children, When rendered, Then they sit inside the hover group', () => {
    const html = render({ placement: 'corner', children: createElement('b', null, 'overlay') })
    expect(html).toContain('group/character')
    expect(html).toContain('<b>overlay</b>')
  })
})

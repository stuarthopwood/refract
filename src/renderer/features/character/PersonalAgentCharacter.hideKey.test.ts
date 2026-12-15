// Hide and the Settings switch share one persisted key. The settings store here is the real one over a
// stubbed IPC that echoes the row it is given, so this fails if Hide and the switch write different keys.
// The store is read through getState, since a static server render only sees a store's initial state.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TooltipProvider } from '@/components/ui/tooltip'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../../shared/model'
import { DEFAULT_SETTINGS, useSettingsStore } from '@/state/settings-store'
import type { CharacterState } from './useCharacterState'
import { PersonalAgentCharacter, CHARACTER_CORNER_CLASS } from './PersonalAgentCharacter'
import { validManifest } from './manifest.fixture.spec'

interface ButtonProps {
  onClick: () => void
}

const mocks = vi.hoisted(() => ({ hide: null as unknown }))

vi.mock('@/state/notify', () => ({ notify: vi.fn() }))
vi.mock('@/state', async () => {
  // Imported inside the hoisted factory so it can read the same store module the test imports.
  const store = await vi.importActual<{ useSettingsStore: typeof useSettingsStore }>('@/state/settings-store')
  return {
    useSettingsStore: (select: (state: object) => unknown) => select(store.useSettingsStore.getState()),
    useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [{ id: 's1', kind: 'personal', status: 'idle' }] }),
    useSplitStore: (select: (state: object) => unknown) => select({ paneSessionIds: ['s1'], focusedIndex: 0 }),
    useTranscriptStore: (select: (state: object) => unknown) => select({ bySession: {} })
  }
})
vi.mock('./useCharacterState', () => ({
  useCharacterState: (sessionId: string | null): CharacterState | null =>
    sessionId === null ? null : { emotion: 'thinking', restEmotion: 'thinking', frameKey: 'thinking', manifest: validManifest() }
}))
vi.mock('./useComposerActivity', () => ({ useComposerActivity: vi.fn() }))
vi.mock('./CharacterCanvas', () => ({ CharacterCanvas: () => createElement('canvas', { role: 'img' }) }))
vi.mock('@/components/IconButton', () => ({
  IconButton: (props: ButtonProps) => {
    mocks.hide = props
    return createElement('button', { 'aria-label': 'Hide character' })
  }
}))

const corner = () => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(PersonalAgentCharacter, { sessionId: 's1', paneIndex: 0 })))

describe('PersonalAgentCharacter Hide and the Settings switch', () => {
  beforeEach(() => {
    let row: Settings = { ...DEFAULT_SETTINGS, personalAgentCharacter: true }
    const setPersonalAgentCharacter = vi.fn(async (enabled: boolean) => {
      row = { ...row, personalAgentCharacter: enabled }
      return { ok: true, value: row }
    })
    vi.stubGlobal('window', { refract: { settings: { setPersonalAgentCharacter } } })
    vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null })
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    useSettingsStore.setState({ settings: row })
    mocks.hide = null
  })
  afterEach(() => {
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
    vi.unstubAllGlobals()
  })

  it('Given the character shows, When Hide is pressed and then the switch is turned on, Then the character leaves and returns', async () => {
    expect(corner()).toContain(CHARACTER_CORNER_CLASS)

    ;(mocks.hide as ButtonProps).onClick()
    await vi.waitFor(() => expect(useSettingsStore.getState().settings.personalAgentCharacter).toBe(false))
    expect(corner()).toBe('')

    await useSettingsStore.getState().setPersonalAgentCharacter(true)
    expect(corner()).toContain(CHARACTER_CORNER_CLASS)
  })
})

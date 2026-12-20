// Issue #1778: the palette's Open Usage uses the same gauge icon as the left and right rails.
import { GaugeIcon } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  voice: {} as Record<string, any>,
  focused: 's1' as string | null
}))

// The real `@/state` barrel wires every store to `window` at import time; registration needs none of it.
vi.mock('@/state', () => ({
  useViewStore: { getState: () => ({ view: 'chat', openUsage: vi.fn() }) },
  useSplitStore: { getState: () => ({ paneSessionIds: [] }) },
  useRightPaneStore: { getState: () => ({ chatCollapsed: false }) },
  useSessionsStore: { getState: () => ({ sessions: [] }) },
  useThemeStore: { getState: () => ({ resetToDark: vi.fn() }) },
  useSettingsStore: { getState: () => ({ settings: mocks.settings }) }
}))
vi.mock('@/state/voice-store', () => ({ useVoiceStore: { getState: () => mocks.voice } }))
vi.mock('@/features/chat/pauseActions', () => ({ canTogglePause: () => false, setAllPaused: vi.fn(), setSessionPaused: vi.fn() }))
vi.mock('@/features/chat/closeChatPane', () => ({ closeChatPane: vi.fn() }))
vi.mock('@/features/chat/restoreQueue', () => ({ stopAndRestore: vi.fn() }))
vi.mock('@/features/right-pane/toggle-chat-pane', () => ({ canToggleChat: () => false, effectiveChatCollapsed: () => false, toggleChatPane: vi.fn() }))
vi.mock('@/features/right-pane/toggle-right-pane', () => ({ toggleRightPane: vi.fn() }))
vi.mock('@/features/sessions/newSessionInFocusedPane', () => ({
  focusedPaneRepository: () => undefined,
  focusedPaneSessionId: () => mocks.focused,
  newSessionInFocusedPane: vi.fn()
}))
vi.mock('@/features/sessions/ItemSessionDialogHost', () => ({ useItemSessionDialogStore: { getState: () => ({ open: vi.fn() }) } }))
vi.mock('@/lib/focus', () => ({ focusSessionPane: vi.fn(), isFocusStranded: () => false }))
vi.mock('./paletteStore', () => ({ usePaletteStore: { getState: () => ({ setOpen: vi.fn() }) } }))
import { canToggleSessionList, toggleSessionList } from '@/features/sessions/toggle-session-list'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { chordMatches, findAction, getActions, type Chord } from './actionRegistry'
import { registerBuiltinActions } from './builtinActions'

describe('built-in palette actions', () => {
  let unregister: (() => void) | undefined
  afterEach(() => unregister?.())

  it('open_usage_uses_the_gauge_icon', () => {
    unregister = registerBuiltinActions()
    expect(findAction('open-usage')?.icon).toBe(GaugeIcon)
  })

  // #453: the real entry, with the real guard and handler, so dropping the chord, the yield flag or the guard fails here.
  it('registers_the_session_list_toggle_as_ctrl_b_yielding_to_a_handled_key_and_guarded_by_the_panel', () => {
    unregister = registerBuiltinActions()
    const action = findAction('toggle-session-list')
    expect(action?.chord).toEqual(['Ctrl', 'B'])
    expect(action?.yieldsToHandledKey).toBe(true)
    expect(action?.when).toBe(canToggleSessionList)
    expect(action?.run).toBe(toggleSessionList)
  })

  describe('dictate (#2500)', () => {
    const dictate = () => {
      unregister = registerBuiltinActions()
      return findAction('dictate')!
    }
    const setup = (enabled: boolean, model: string, extra: Record<string, unknown> = {}, keySet: boolean | null = null) => {
      mocks.settings = { voiceInputEnabled: enabled, ...extra }
      mocks.voice = { status: { model }, activeSessionId: null, startRecording: vi.fn(), stopRecording: vi.fn() }
      useVoiceGeminiStore.setState({ keySet })
    }

    it('is_unavailable_when_voice_is_off', () => {
      setup(false, 'ready')
      expect(dictate().when()).toBe(false)
    })

    it('is_unavailable_when_the_model_is_missing', () => {
      setup(true, 'missing')
      expect(dictate().when()).toBe(false)
    })

    it('is_available_when_enabled_and_the_model_is_ready', () => {
      setup(true, 'ready')
      expect(dictate().when()).toBe(true)
    })

    it.each([
      ['Gemini is chosen', { voiceDictationProvider: 'gemini' }],
      ['the provider is unset', {}]
    ] as const)('is_available_with_no_speech_model_and_a_saved_key_when_%s (#3019)', (_name, provider) => {
      setup(true, 'missing', provider, true)
      expect(dictate().when()).toBe(true)
    })

    it('is_unavailable_for_Local_with_no_speech_model_even_with_a_key (#3019)', () => {
      setup(true, 'missing', { voiceDictationProvider: 'local' }, true)
      expect(dictate().when()).toBe(false)
    })

    it('is_unavailable_for_Gemini_without_a_key_and_when_voice_input_is_off (#3019)', () => {
      const action = dictate()
      setup(true, 'ready', { voiceDictationProvider: 'gemini' }, false)
      expect(action.when()).toBe(false)
      setup(false, 'missing', { voiceDictationProvider: 'gemini' }, true)
      expect(action.when()).toBe(false)
    })

    it('starts_for_the_focused_session_then_stops_while_recording', () => {
      setup(true, 'ready')
      const action = dictate()
      action.run()
      expect(mocks.voice.startRecording).toHaveBeenCalledWith('s1')
      mocks.voice.activeSessionId = 's1'
      action.run()
      expect(mocks.voice.stopRecording).toHaveBeenCalledTimes(1)
      expect(mocks.voice.startRecording).toHaveBeenCalledTimes(1)
    })
  })

  describe('stop speaking (#2502)', () => {
    const stopSpeaking = () => {
      unregister = registerBuiltinActions()
      return findAction('stop-speaking')!
    }
    const setup = (repliesEnabled: boolean, speaking: { sessionId: string; replyId: string } | null) => {
      mocks.settings = { voiceRepliesEnabled: repliesEnabled }
      mocks.voice = { speaking, stopSpeaking: vi.fn() }
    }

    it.each([
      ['replies are on and nothing is speaking', true, null, false],
      ['replies are off and nothing is speaking', false, null, false],
      ['replies are off and a reply is still speaking out', false, { sessionId: 'p', replyId: 'r' }, false],
      ['replies are on and a reply is speaking', true, { sessionId: 'p', replyId: 'r' }, true]
    ])('when %s, availability is %s', (_, enabled, speaking, expected) => {
      setup(enabled, speaking)
      expect(stopSpeaking().when()).toBe(expected)
    })

    it('runs_stopSpeaking_once_per_run', () => {
      setup(true, { sessionId: 'p', replyId: 'r' })
      stopSpeaking().run()
      expect(mocks.voice.stopSpeaking).toHaveBeenCalledTimes(1)
    })

    // No chord to clash: every other chord still reaches exactly its own action.
    it('has_no_chord_and_every_registered_chord_matches_exactly_one_action', () => {
      setup(true, null)
      expect(stopSpeaking().chord).toBeUndefined()
      expect(stopSpeaking().aliasChord).toBeUndefined()
      const modifierFlags = { Ctrl: 'ctrlKey', Shift: 'shiftKey', Alt: 'altKey', Meta: 'metaKey' } as const
      const eventFor = (chord: Chord) => {
        const key = chord[chord.length - 1]!
        const flags = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false }
        for (const token of chord.slice(0, -1)) flags[modifierFlags[token as keyof typeof modifierFlags]] = true
        return { key, code: /^\d$/.test(key) ? `Digit${key}` : '', ...flags } as KeyboardEvent
      }
      const chords = getActions().flatMap((action) => [action.chord, action.aliasChord].filter((chord): chord is Chord => chord !== undefined).map((chord) => ({ id: action.id, chord })))
      expect(chords.length).toBeGreaterThan(0)
      for (const { id, chord } of chords) {
        const owners = getActions().filter((action) => [action.chord, action.aliasChord].some((other) => other && chordMatches(eventFor(chord), other)))
        expect(owners.map((action) => action.id), `chord ${chord.join('+')}`).toEqual([id])
      }
    })
  })
})

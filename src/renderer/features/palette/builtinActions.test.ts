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
import { findAction } from './actionRegistry'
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
    const setup = (enabled: boolean, model: string) => {
      mocks.settings = { voiceInputEnabled: enabled }
      mocks.voice = { status: { model }, activeSessionId: null, startRecording: vi.fn(), stopRecording: vi.fn() }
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
})

import { ArrowLeftRightIcon, CommandIcon, GaugeIcon, MessagesSquareIcon, MicIcon, PanelLeftIcon, PanelRightIcon, PauseIcon, PlayIcon, PlusIcon, RotateCcwIcon, SettingsIcon, SquareIcon, Volume2Icon, XIcon } from 'lucide-react'
import { canTogglePause, setAllPaused, setSessionPaused } from '@/features/chat/pauseActions'
import { closeChatPane } from '@/features/chat/closeChatPane'
import { stopAndRestore } from '@/features/chat/restoreQueue'
import { canToggleChat, effectiveChatCollapsed, toggleChatPane } from '@/features/right-pane/toggle-chat-pane'
import { CHAT_TOGGLE_CHORD, RIGHT_PANE_TOGGLE_CHORD } from '@/features/right-pane/rail-toggle-shortcuts'
import { toggleRightPane } from '@/features/right-pane/toggle-right-pane'
import { canToggleSessionList, toggleSessionList } from '@/features/sessions/toggle-session-list'
import { focusedPaneRepository, focusedPaneSessionId, newSessionInFocusedPane } from '@/features/sessions/newSessionInFocusedPane'
import { useItemSessionDialogStore } from '@/features/sessions/ItemSessionDialogHost'
import { focusSessionPane } from '@/lib/focus'
import { useRightPaneStore, useSessionsStore, useSettingsStore, useSplitStore, useThemeStore, useViewStore } from '@/state'
import { useVoiceGeminiStore, voiceReadiness } from '@/state/voice-gemini-store'
import { useVoiceStore } from '@/state/voice-store'
import { registerActions, type PaletteAction } from './actionRegistry'
import { usePaletteStore } from './paletteStore'

function focusedSession() {
  const id = focusedPaneSessionId()
  return id ? useSessionsStore.getState().sessions.find((session) => session.id === id) : undefined
}

function liveSessions() {
  return useSessionsStore.getState().sessions.filter((session) => !session.archivedAt)
}

/** The chat view's real state, so each chat chord guard reads the same view and Session count the toggle helpers do. */
function chatAreaState() {
  const view = useViewStore.getState().view
  const hasSession = useSplitStore.getState().paneSessionIds.length > 0
  return { view, hasSession, hidden: effectiveChatCollapsed(useRightPaneStore.getState().chatCollapsed, view, hasSession) }
}

const BUILTIN_ACTIONS: readonly PaletteAction[] = [
  {
    id: 'open-palette',
    icon: CommandIcon,
    label: 'Command palette',
    group: 'General',
    chord: ['Ctrl', 'K'],
    aliasChord: ['Ctrl', 'Shift', 'P'],
    when: () => true,
    run: () => usePaletteStore.getState().setOpen(true)
  },
  {
    id: 'stop',
    icon: SquareIcon,
    label: 'Stop',
    group: 'Message box',
    chord: ['Ctrl', 'Shift', 'X'],
    chordUnguarded: true,
    keywords: ['cancel', 'turn', 'interrupt'],
    when: () => focusedSession()?.status === 'working',
    run: () => {
      const id = focusedPaneSessionId()
      if (id) void stopAndRestore(id, () => focusSessionPane(id))
    }
  },
  {
    id: 'new-session',
    icon: PlusIcon,
    label: 'New session',
    group: 'Sessions',
    chord: ['Ctrl', 'N'],
    keywords: ['create', 'worktree'],
    when: () => useViewStore.getState().view === 'chat',
    run: newSessionInFocusedPane
  },
  {
    id: 'new-session-from-issue',
    icon: PlusIcon,
    label: 'New session from issue…',
    group: 'Sessions',
    keywords: ['github', 'issue', 'kickoff'],
    when: () => !!focusedPaneRepository(),
    run: () => useItemSessionDialogStore.getState().open('issue')
  },
  {
    id: 'new-session-from-pull-request',
    icon: PlusIcon,
    label: 'New session from pull request…',
    group: 'Sessions',
    keywords: ['github', 'pr', 'review', 'kickoff'],
    when: () => !!focusedPaneRepository(),
    run: () => useItemSessionDialogStore.getState().open('pull-request')
  },
  {
    id: 'pause-session',
    icon: PauseIcon,
    label: 'Pause session',
    group: 'Pause',
    when: () => {
      const session = focusedSession()
      return session !== undefined && canTogglePause(session) && !session.pause
    },
    run: () => {
      const id = focusedPaneSessionId()
      if (id) void setSessionPaused(id, true)
    }
  },
  {
    id: 'resume-session',
    icon: PlayIcon,
    label: 'Resume session',
    group: 'Pause',
    when: () => !!focusedSession()?.pause,
    run: () => {
      const id = focusedPaneSessionId()
      if (id) void setSessionPaused(id, false)
    }
  },
  {
    id: 'pause-all',
    icon: PauseIcon,
    label: 'Pause all',
    group: 'Pause',
    when: () => liveSessions().some((session) => session.status !== 'stopped' && !session.pause),
    run: () => void setAllPaused(true)
  },
  {
    id: 'resume-all',
    icon: PlayIcon,
    label: 'Resume all',
    group: 'Pause',
    when: () => liveSessions().some((session) => !!session.pause),
    run: () => void setAllPaused(false)
  },
  {
    id: 'close-chat-pane',
    icon: XIcon,
    label: 'Close chat pane',
    group: 'Chat pane',
    chord: ['Ctrl', 'W'],
    // Hidden chat keeps its Sessions mounted but inert, so this chord must not run on them (FR-020).
    when: () => {
      const { view, hasSession, hidden } = chatAreaState()
      return canToggleChat({ view, hasSession }) && !hidden
    },
    run: () => {
      const { paneSessionIds, focusedIndex } = useSplitStore.getState()
      closeChatPane(paneSessionIds.length === 2 ? focusedIndex : 0)
    }
  },
  {
    id: 'toggle-right-pane',
    icon: PanelRightIcon,
    label: 'Collapse or expand the right pane',
    group: 'Right pane',
    chord: RIGHT_PANE_TOGGLE_CHORD,
    keywords: ['toggle', 'hide', 'show'],
    when: () => useViewStore.getState().view === 'chat',
    run: toggleRightPane
  },
  {
    id: 'toggle-session-list',
    icon: PanelLeftIcon,
    label: 'Hide or show the session list',
    group: 'Sessions',
    chord: ['Ctrl', 'B'],
    keywords: ['toggle', 'collapse', 'expand', 'sidebar', 'left pane'],
    yieldsToHandledKey: true,
    when: canToggleSessionList,
    run: toggleSessionList
  },
  {
    id: 'toggle-chat-pane',
    icon: MessagesSquareIcon,
    label: 'Hide or show chat',
    group: 'Chat pane',
    chord: CHAT_TOGGLE_CHORD,
    keywords: ['toggle', 'hide', 'show', 'collapse', 'chat'],
    // Same rule as the rail toggle: with no Session open there is nothing to hide, so no no-op entry (FR-020).
    when: () => {
      const { view, hasSession } = chatAreaState()
      return canToggleChat({ view, hasSession })
    },
    run: () => toggleChatPane({ viaKeyboard: true })
  },
  {
    id: 'focus-other-pane',
    icon: ArrowLeftRightIcon,
    label: 'Move focus to the other pane',
    group: 'Split view',
    chord: ['Ctrl', 'Shift', '\\'],
    when: () => useSplitStore.getState().paneSessionIds.length === 2 && !chatAreaState().hidden,
    run: () => useSplitStore.getState().focusOther()
  },
  {
    id: 'open-settings',
    icon: SettingsIcon,
    label: 'Open Settings',
    group: 'General',
    chord: ['Ctrl', ','],
    keywords: ['preferences'],
    when: () => useViewStore.getState().view !== 'settings',
    run: () => useViewStore.getState().openSettings()
  },
  {
    id: 'open-usage',
    icon: GaugeIcon,
    label: 'Open Usage',
    group: 'General',
    when: () => useViewStore.getState().view !== 'usage',
    run: () => useViewStore.getState().openUsage()
  },
  {
    id: 'reset-theme',
    icon: RotateCcwIcon,
    label: 'Reset theme to Dark',
    group: 'General',
    chord: ['Ctrl', 'Shift', '0'],
    chordUnguarded: true,
    keywords: ['appearance', 'custom theme', 'recover'],
    when: () => true,
    run: () => void useThemeStore.getState().resetToDark()
  },
  {
    id: 'dictate',
    icon: MicIcon,
    label: 'Dictate (start or stop)',
    group: 'Message box',
    keywords: ['voice', 'speech', 'microphone', 'push to talk'],
    when: () => {
      const settings = useSettingsStore.getState().settings
      const localReady = useVoiceStore.getState().status?.model === 'ready'
      return settings.voiceInputEnabled === true && voiceReadiness(settings, useVoiceGeminiStore.getState().keySet, 'dictation', localReady) === 'ready'
    },
    run: () => {
      const voice = useVoiceStore.getState()
      if (voice.activeSessionId) return void voice.stopRecording()
      const id = focusedPaneSessionId()
      if (id) void voice.startRecording(id)
    }
  },
  {
    id: 'stop-speaking',
    icon: Volume2Icon,
    label: 'Stop speaking',
    group: 'Message box',
    keywords: ['voice', 'speech', 'spoken reply', 'silence', 'mute'],
    // No chord: the composer's Stop button and a new message already stop speech, and a spare chord would be one more to learn.
    when: () => useSettingsStore.getState().settings.voiceRepliesEnabled === true && useVoiceStore.getState().speaking !== null,
    run: () => void useVoiceStore.getState().stopSpeaking()
  }
]

/** Registers the app's built-in actions; returns the unregister function. */
export function registerBuiltinActions(): () => void {
  return registerActions(BUILTIN_ACTIONS)
}

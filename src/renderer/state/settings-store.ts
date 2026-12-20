import { create } from 'zustand'
import { DEFAULT_CONVERSATION_RETENTION, DEFAULT_SESSION_CLEANUP, DEFAULT_SESSION_LIST_COLLAPSE, DEFAULT_SESSION_READOUT, DEFAULT_TRANSCRIPT_DISPLAY } from '../../shared/model'
import type { Alarm, ApprovalMode, CharacterSize, ConversationRetention, PersonalAgentOrbPlacement, ReadoutKind, SessionCleanupSettings, Settings, ToolTargets, TranscriptDisplayFlag, VoiceRecordingStyle } from '../../shared/model'
import type { CharacterPlacement, CharacterSizePlacement } from '../../shared/ipc-avatar'
import type { McpPolicy } from '../../shared/mcpPolicy'
import type { AgentPersonaTone } from '../../shared/agentPersonas'
import type { DefaultWorkingMode } from '../../shared/workingMode'
import type { ActivityText } from '../../shared/activity'
import type { StatusStyle } from '../../shared/statusStyle'
import type { ChatRowDensity } from '../../shared/chatRowDensity'
import { DEFAULT_CHECKLIST_VIEW, type ChecklistView } from '../../shared/checklistView'
import { DEFAULT_RIGHT_PANE } from '../../shared/rightPane'
import { PULL_REQUESTS_LIST_DEFAULT_WIDTH_PX } from './pull-requests-layout-store'
import { notify } from './notify'
import type { Result } from '../../shared/ipc'
import { voiceApi } from './voice-api'
import { useChatScrollStore } from './scroll-store'

interface SettingsState {
  settings: Settings
  setSettings(settings: Settings): void
  setApprovalMode(mode: ApprovalMode): Promise<void>
  setReadoutVisibility(kind: ReadoutKind, visible: boolean): Promise<void>
  setWatermarkEnabled(enabled: boolean): Promise<void>
  setHolidayTouches(value: Settings['holidayTouches']): Promise<void>
  setActivityText(value: ActivityText): Promise<void>
  setStatusStyle(value: StatusStyle): Promise<void>
  setChatRowDensity(value: ChatRowDensity): Promise<void>
  setChecklistView(value: ChecklistView): Promise<void>
  setChecklistShowCompleted(enabled: boolean): Promise<void>
  setTranscriptDisplay(field: TranscriptDisplayFlag, visible: boolean): Promise<void>
  setToolTargets(value: ToolTargets): Promise<void>
  setShowSampleData(enabled: boolean): Promise<void>
  setDetectImagePathsOnPaste(enabled: boolean): Promise<void>
  setShowContextUsageBar(enabled: boolean): Promise<void>
  setWordPredictionEnabled(enabled: boolean): Promise<void>
  /** Issue #1205 (FR-107): resolves `true` on success, so **Don't show again** only toasts a real change. */
  setShowAgentStoppedBar(enabled: boolean): Promise<boolean>
  setSummariseAgentCards(enabled: boolean): Promise<boolean>
  setAiCommitMessage(enabled: boolean): Promise<boolean>
  /** Resolves `true` on success; applies from the next Director launch. */
  setDirectorStrict(enabled: boolean): Promise<boolean>
  /** Resolves `true` on success; applies to Sessions started afterwards, never one already running. */
  setDefaultWorkingMode(mode: DefaultWorkingMode): Promise<boolean>
  /** Resolves `true` on success; ON applies from the next Conversation, OFF at once. */
  setAutoHandoff(enabled: boolean): Promise<boolean>
  /** Resolves `true` on success; changes only what a Director may create from then on. */
  setUseManagers(enabled: boolean): Promise<boolean>
  setAgentPersonas(enabled: boolean): Promise<boolean>
  setAgentPersonaTone(tone: AgentPersonaTone): Promise<boolean>
  /** Resolves to the refusal message, or null once saved; applies from the next Director launch. */
  setDirectorMcpAllow(names: string[]): Promise<string | null>
  setShowAiCredits(enabled: boolean): Promise<void>
  setAnimatedStatusText(enabled: boolean): Promise<boolean>
  setCodeLigatures(enabled: boolean): Promise<void>
  setReduceMotion(enabled: boolean): Promise<void>
  setShowScrollbarMap(enabled: boolean): Promise<void>
  setStackedPullRequests(enabled: boolean): Promise<void>
  setPersonalAgentOrb(placement: PersonalAgentOrbPlacement, enabled: boolean): Promise<void>
  setPersonalAgentCharacter(enabled: boolean): Promise<void>
  setPersonalAgentCharacterId(id: string): Promise<void>
  setPersonalAgentCharacterPlacement(placement: CharacterPlacement, enabled: boolean): Promise<void>
  setPersonalAgentCharacterSize(placement: CharacterSizePlacement, size: CharacterSize): Promise<void>
  setPersonalAgentMessageable(enabled: boolean): Promise<void>
  /** #2500: each resolves `true` on success; `false` when Rust refused or the shell ships no voice bridge. */
  setVoiceInputEnabled(enabled: boolean): Promise<boolean>
  setVoicePushToTalkKey(chord: string): Promise<boolean>
  setVoiceSendOnRelease(enabled: boolean): Promise<boolean>
  setVoiceRecordingStyle(style: VoiceRecordingStyle): Promise<boolean>
  setVoiceRepliesEnabled(enabled: boolean): Promise<boolean>
  /** #2161: resolves `true` on success; Rust clamps `days`. */
  setConversationRetention(value: ConversationRetention): Promise<boolean>
  /** #476: whole-row write; resolves `true` on success. Main rejects a period outside the allowed choices. */
  setSessionCleanup(value: Pick<SessionCleanupSettings, 'archiveAfterDays' | 'deleteAfterDays'>): Promise<boolean>
  /** #846: `null` is Never; resolves `true` on success. Rust rejects minutes outside 5..10080. */
  setIdleStopMinutes(minutes: number | null): Promise<boolean>
  setShowFinishedTurnTimes(enabled: boolean): Promise<void>
  setSessionNotificationSounds(enabled: boolean): Promise<void>
  setAlarmSounds(enabled: boolean): Promise<void>
  /** Resolves `true` on success so the form closes only after a real save. */
  upsertAlarm(alarm: Alarm): Promise<boolean>
  deleteAlarm(id: string): Promise<boolean>
}

/** Matches the Rust default so the composer binds the right chord before the settings row arrives. */
export const DEFAULT_VOICE_PUSH_TO_TALK_KEY = 'Ctrl+Shift+Space'

/** A row from before the setting, or a wrong-typed value, reads as click (FR-980). */
export function resolveRecordingStyle(settings: Settings): VoiceRecordingStyle {
  return settings.voiceRecordingStyle === 'hold' ? 'hold' : 'click'
}

function commitVoiceSetting(set: (partial: Pick<SettingsState, 'settings'>) => void, result: Result<Settings> | undefined): boolean {
  if (!result) return false
  if (result.ok) set({ settings: result.value })
  else notify(result.error)
  return result.ok
}

// The app-wide Settings (contracts/ipc.md "Settings"): Approval mode and (spec 004) which
// readout chips show.
export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  approvalMode: 'ask',
  sessionReadout: DEFAULT_SESSION_READOUT,
  split: null,
  theme: 'dark',
  watermarkEnabled: true,
  chatWidth: 'full',
  customTheme: null,
  holidayTouches: 'full',
  transcriptDisplay: DEFAULT_TRANSCRIPT_DISPLAY,
  showSampleData: false,
  detectImagePathsOnPaste: true,
  personalAgentCharacter: true,
  personalAgentOrbComposer: true,
  personalAgentOrbRow: true,
  sessionListCollapse: DEFAULT_SESSION_LIST_COLLAPSE,
  conversationRetention: DEFAULT_CONVERSATION_RETENTION,
  sessionCleanup: DEFAULT_SESSION_CLEANUP,
  rightPane: DEFAULT_RIGHT_PANE,
  pullRequestsListWidthPx: PULL_REQUESTS_LIST_DEFAULT_WIDTH_PX, // #930: default and remembered-width floor; see `pull-requests-layout-store.ts`
  checklistView: DEFAULT_CHECKLIST_VIEW,
  checklistShowCompleted: false,
  // Placeholder until the real row arrives (Rust default is `false`); `true` keeps ghost text from flickering off meanwhile.
  wordPredictionEnabled: true,
  voiceInputEnabled: false,
  voicePushToTalkKey: DEFAULT_VOICE_PUSH_TO_TALK_KEY,
  voiceSendOnRelease: false,
  voiceRepliesEnabled: false,
  useManagers: true,
  agentPersonas: true,
  agentPersonaTone: 'normal'
}

/** #2155: a settings row from before the MCP policy has no field; that reads as no policy (every server on and on). */
export function mcpPolicyOf(settings: Settings): McpPolicy {
  return settings.mcpPolicy ?? {}
}

export const useSettingsStore = create<SettingsState>((set) => ({
  settings: DEFAULT_SETTINGS,
  setSettings: (settings) => set({ settings }),
  setApprovalMode: async (mode) => {
    const result = await window.refract.settings.setApprovalMode(mode)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setReadoutVisibility: async (kind, visible) => {
    const result = await window.refract.settings.setReadoutVisibility(kind, visible)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setWatermarkEnabled: async (enabled) => {
    const result = await window.refract.settings.setWatermarkEnabled(enabled)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setHolidayTouches: async (value) => {
    const result = await window.refract.settings.setHolidayTouches(value)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setActivityText: async (value) => {
    const result = await window.refract.settings.setActivityText(value)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setStatusStyle: async (value) => {
    const result = await window.refract.settings.setStatusStyle(value)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setChatRowDensity: async (value) => {
    const result = await window.refract.settings.setChatRowDensity(value)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setChecklistView: async (value) => {
    const result = await window.refract.settings.setChecklistView(value)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setChecklistShowCompleted: async (enabled) => {
    const result = await window.refract.settings.setChecklistShowCompleted(enabled)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setToolTargets: async (value) => {
    const result = await window.refract.settings.setToolTargets(value)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setTranscriptDisplay: async (field, visible) => {
    const result = await window.refract.settings.setTranscriptDisplay(field, visible)
    if (result.ok) {
      set({ settings: result.value })
      // Issue #457 quality-gate fix (code review, Medium / a11y, Low): a remembered "detached"
      // scroll position was recorded against the pre-toggle row layout; restoring it once every
      // pane remounts (`App.tsx` replaces the whole chat area while Settings is open) can land on
      // unrelated content once hidden rows change the layout's height. Falls back to #485's own
      // default (the end) for every pane instead.
      useChatScrollStore.getState().clearAll()
    } else {
      notify(result.error)
    }
  },
  setShowSampleData: async (enabled) => {
    const result = await window.refract.settings.setShowSampleData(enabled)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setDetectImagePathsOnPaste: async (enabled) => {
    const result = await window.refract.settings.setDetectImagePathsOnPaste(enabled)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setShowContextUsageBar: async (enabled) => {
    const result = await window.refract.settings.setShowContextUsageBar(enabled)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setWordPredictionEnabled: async (enabled) => {
    const result = await window.refract.settings.setWordPredictionEnabled(enabled)
    if (result.ok) {
      set({ settings: result.value })
    } else {
      notify(result.error)
    }
  },
  setShowAgentStoppedBar: async (enabled) => {
    const result = await window.refract.settings.setShowAgentStoppedBar(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setAgentPersonas: async (enabled) => {
    const result = await window.refract.settings.setAgentPersonas(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setAgentPersonaTone: async (tone) => {
    const result = await window.refract.settings.setAgentPersonaTone(tone)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setSummariseAgentCards: async (enabled) => {
    const result = await window.refract.settings.setSummariseAgentCards(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setAiCommitMessage: async (enabled) => {
    const result = await window.refract.settings.setAiCommitMessage(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setDirectorStrict: async (enabled) => {
    const result = await window.refract.settings.setDirectorStrict(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setDefaultWorkingMode: async (mode) => {
    const result = await window.refract.settings.setDefaultWorkingMode(mode)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setAutoHandoff: async (enabled) => {
    const result = await window.refract.settings.setAutoHandoff(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setUseManagers: async (enabled) => {
    const result = await window.refract.settings.setUseManagers(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setDirectorMcpAllow: async (names) => {
    const result = await window.refract.settings.setDirectorMcpAllow(names)
    if (!result.ok) return result.error.message
    set({ settings: result.value })
    return null
  },
  setShowAiCredits: async (enabled) => {
    const result = await window.refract.settings.setShowAiCredits(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setAnimatedStatusText: async (enabled) => {
    const result = await window.refract.settings.setAnimatedStatusText(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setCodeLigatures: async (enabled) => {
    const result = await window.refract.settings.setCodeLigatures(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setReduceMotion: async (enabled) => {
    const result = await window.refract.settings.setReduceMotion(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setShowScrollbarMap: async (enabled) => {
    const result = await window.refract.settings.setShowScrollbarMap(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setStackedPullRequests: async (enabled) => {
    const result = await window.refract.settings.setStackedPullRequests(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setPersonalAgentOrb: async (placement, enabled) => {
    const result = await window.refract.settings.setPersonalAgentOrb(placement, enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setPersonalAgentCharacter: async (enabled) => {
    const result = await window.refract.settings.setPersonalAgentCharacter(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setPersonalAgentCharacterId: async (id) => {
    const result = await window.refract.settings.setPersonalAgentCharacterId(id)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setPersonalAgentCharacterPlacement: async (placement, enabled) => {
    const result = await window.refract.settings.setPersonalAgentCharacterPlacement(placement, enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setPersonalAgentCharacterSize: async (placement, size) => {
    const result = await window.refract.settings.setPersonalAgentCharacterSize(placement, size)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setPersonalAgentMessageable: async (enabled) => {
    const result = await window.refract.settings.setPersonalAgentMessageable(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setVoiceInputEnabled: async (enabled) => commitVoiceSetting(set, await voiceApi()?.setInputEnabled(enabled)),
  setVoicePushToTalkKey: async (chord) => commitVoiceSetting(set, await voiceApi()?.setPushToTalkKey(chord)),
  setVoiceSendOnRelease: async (enabled) => commitVoiceSetting(set, await voiceApi()?.setSendOnRelease(enabled)),
  setVoiceRecordingStyle: async (style) => commitVoiceSetting(set, await voiceApi()?.setRecordingStyle(style)),
  setVoiceRepliesEnabled: async (enabled) => commitVoiceSetting(set, await voiceApi()?.setRepliesEnabled(enabled)),
  setConversationRetention: async (value) => {
    const result = await window.refract.settings.setConversationRetention(value)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setSessionCleanup: async (value) => {
    const result = await window.refract.settings.setSessionCleanup(value)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setIdleStopMinutes: async (minutes) => {
    const result = await window.refract.settings.setIdleStopMinutes(minutes)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  setShowFinishedTurnTimes: async (enabled) => {
    const result = await window.refract.settings.setShowFinishedTurnTimes(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setSessionNotificationSounds: async (enabled) => {
    const result = await window.refract.settings.setSessionNotificationSounds(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  setAlarmSounds: async (enabled) => {
    const result = await window.refract.settings.setAlarmSounds(enabled)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
  },
  upsertAlarm: async (alarm) => {
    const result = await window.refract.settings.upsertAlarm(alarm)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  },
  deleteAlarm: async (id) => {
    const result = await window.refract.settings.deleteAlarm(id)
    if (result.ok) set({ settings: result.value })
    else notify(result.error)
    return result.ok
  }
}))

// Issue #1246: globals.css reads this root attribute to turn Code font ligatures off.
function applyCodeLigatures(settings: Settings): void {
  if (settings.codeLigatures === false) document.documentElement.dataset.codeLigatures = 'off'
  else delete document.documentElement.dataset.codeLigatures
}

function applyReduceMotion(settings: Settings): void {
  const root = document.documentElement
  const next = settings.reduceMotion === true ? 'on' : undefined
  // The subscriber runs on every settings change; skip the DOM write (and its style invalidation) when nothing moved.
  if (root.dataset.reduceMotion === next) return
  if (next) root.dataset.reduceMotion = next
  else delete root.dataset.reduceMotion
}

useSettingsStore.subscribe((state) => applyCodeLigatures(state.settings))

// Issue #566: globals.css and `isMotionReduced` (lib/reducedMotion.ts) read this root attribute; the OS preference is handled by the media query.
useSettingsStore.subscribe((state) => applyReduceMotion(state.settings))

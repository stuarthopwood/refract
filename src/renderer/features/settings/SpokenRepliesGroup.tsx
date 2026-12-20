// Settings > Personal Agent > Spoken replies: the switch follows the resolved provider. Gemini needs a saved key and no
// local model; Local stays off until the reply voice model is verified. A reference clip is optional because a default
// British voice downloads with the model; the picker follows so a user can swap it.
import { useEffect } from 'react'
import { SettingRow } from '@/components/settings/SettingRow'
import { Button } from '@/components/ui/button'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'
import { useViewStore } from '@/state/view-store'
import { effectiveProvider, useVoiceGeminiStore, voiceReadiness, type VoiceReadiness } from '@/state/voice-gemini-store'
import { useVoiceStore } from '@/state/voice-store'
import type { TtsModelState } from '../../../shared/ipc-voice'
import { GEMINI_KEY_CHECKING_TEXT } from './gemini-voice-text'
import { GeminiKeyStatusNote } from './GeminiKeyStatusNote'
import { ReplyClipPicker } from './ReplyClipPicker'
import { RepliesGeminiVoiceGroup } from './RepliesGeminiVoiceGroup'
import { VoiceModelPanel } from './VoiceModelPanel'

interface BlockerInput {
  available: boolean
  model: TtsModelState | null
  readiness: VoiceReadiness
}

/** Why the switch cannot be turned on, or null when it can. */
export function spokenRepliesBlocker({ available, model, readiness }: BlockerInput): string | null {
  if (!available) return 'Spoken replies are not available in this build of Refract.'
  if (readiness === 'ready') return null
  if (readiness === 'gemini_missing_key') return 'Add a Gemini API key in Settings > Voice to turn this on.'
  if (model === 'downloading' || model === 'verifying') return 'The reply voice model is still downloading. Turn this on once it is ready.'
  return 'Download the reply voice model below to turn this on.'
}

const PROVIDER_LINK_ID = 'voice-replies-provider-link'

export function SpokenRepliesGroup() {
  const available = useVoiceStore((state) => state.available)
  const model = useVoiceStore((state) => state.status?.tts.model ?? null)
  const enabled = useSettingsStore((state) => state.settings.voiceRepliesEnabled === true)
  const setEnabled = useSettingsStore((state) => state.setVoiceRepliesEnabled)
  const keySet = useVoiceGeminiStore((state) => state.keySet)
  const keyStatusError = useVoiceGeminiStore((state) => state.keyStatusError)
  const refreshKeyStatus = useVoiceGeminiStore((state) => state.refreshKeyStatus)
  const settings = useSettingsStore((state) => state.settings)
  const provider = effectiveProvider(settings, keySet === true, 'replies')
  // This page may open before the Voice page has read the key status, and the key decides an unset provider.
  useEffect(() => {
    if (keySet === null) void refreshKeyStatus()
  }, [keySet, refreshKeyStatus])
  const readiness = voiceReadiness(settings, keySet, 'replies', model === 'ready')
  // A saved Gemini choice reads as missing a key until the first status read answers, so say so instead of asking for one.
  const keyUnread = available && keySet === null && readiness === 'gemini_missing_key'
  const blocker = keyUnread ? GEMINI_KEY_CHECKING_TEXT : spokenRepliesBlocker({ available, model, readiness })
  // The key status lines (checking, or the failure with Retry) live on this card once; the Provider row stays neutral.
  // A saved Local choice never needs the key, so the failure must not mask the download text.
  const keyNote = available && keySet === null && settings.voiceRepliesProvider !== 'local' && (keyUnread || keyStatusError) ? <GeminiKeyStatusNote handoffId={PROVIDER_LINK_ID} /> : null

  return (
    <>
      <SettingsGroup title="Spoken replies">
        <SettingSwitchRow
          id="voice-replies"
          label="Spoken replies"
          description="Read the Personal Agent's replies aloud, one sentence at a time. A Project Session is never read aloud, and the text stays on screen."
          note={keyNote ?? blocker ?? undefined}
          checked={enabled && blocker === null}
          disabled={blocker !== null}
          onCheckedChange={(checked) => void setEnabled(checked)}
        />
        <SettingRow
          id="voice-replies-provider"
          label="Provider"
          labelAsText
          description={
            keySet === null
              ? keyStatusError
                ? "Couldn't check which provider spoken replies use."
                : 'Checking which provider spoken replies use…'
              : `Spoken replies use ${provider === 'gemini' ? 'Gemini' : 'Local'}.`
          }
        >
          <Button id={PROVIDER_LINK_ID} type="button" variant="link" size="xs" onClick={() => useViewStore.getState().openSettings('voice')}>
            Change in Settings &gt; Voice
          </Button>
        </SettingRow>
      </SettingsGroup>
      <VoiceModelPanel kind="tts" />
      <ReplyClipPicker />
      <RepliesGeminiVoiceGroup />
    </>
  )
}

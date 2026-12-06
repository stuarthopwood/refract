// Settings > Personal Agent > Spoken replies (#2502, FR-001, FR-002, FR-014): the switch stays off until the reply voice
// model is verified and a reference clip is chosen, and each missing piece is named beside it. The model panel and the clip
// picker follow as their own groups so the next step is the next thing on the page.
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'
import { useVoiceStore } from '@/state/voice-store'
import type { TtsModelState } from '../../../shared/ipc-voice'
import { ReplyClipPicker } from './ReplyClipPicker'
import { VoiceModelPanel } from './VoiceModelPanel'

interface BlockerInput {
  available: boolean
  model: TtsModelState | null
  hasClip: boolean
}

/** Why the switch cannot be turned on, or null when it can. */
export function spokenRepliesBlocker({ available, model, hasClip }: BlockerInput): string | null {
  if (!available) return 'Spoken replies are not available in this build of Refract.'
  if (model === 'downloading' || model === 'verifying') return 'The reply voice model is still downloading. Turn this on once it is ready.'
  if (model !== 'ready') return hasClip ? 'Download the reply voice model below to turn this on.' : 'Download the reply voice model and choose a reference clip below to turn this on.'
  return hasClip ? null : 'Choose a reference clip below to turn this on.'
}

export function SpokenRepliesGroup() {
  const available = useVoiceStore((state) => state.available)
  const model = useVoiceStore((state) => state.status?.tts.model ?? null)
  const hasClip = useVoiceStore((state) => state.status?.tts.clip != null)
  const enabled = useSettingsStore((state) => state.settings.voiceRepliesEnabled === true)
  const setEnabled = useSettingsStore((state) => state.setVoiceRepliesEnabled)
  const blocker = spokenRepliesBlocker({ available, model, hasClip })

  return (
    <>
      <SettingsGroup title="Spoken replies">
        <SettingSwitchRow
          id="voice-replies"
          label="Spoken replies"
          description="Read the Personal Agent's replies aloud, one sentence at a time. A Project Session is never read aloud, and the text stays on screen."
          note={blocker ?? undefined}
          checked={enabled && blocker === null}
          disabled={blocker !== null}
          onCheckedChange={(checked) => void setEnabled(checked)}
        />
      </SettingsGroup>
      <VoiceModelPanel kind="tts" />
      <ReplyClipPicker />
    </>
  )
}

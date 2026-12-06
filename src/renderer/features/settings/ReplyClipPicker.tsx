// Settings > Personal Agent > Reference voice (#2502, FR-004, FR-014): choose or remove the one WAV clip the reply voice
// imitates. The backend owns the file dialog and the validation; this shows the result and the reason a clip was refused.
import { InlineStatus } from '@/components/InlineStatus'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { Button } from '@/components/ui/button'
import { useSettingsStore } from '@/state'
import { useVoiceStore } from '@/state/voice-store'

export const CLIP_CONSENT = "Refract uses this clip only on this machine and never uploads or ships it. Use a voice only with that person's consent."

/** Kilobytes below a megabyte, so a short clip never reads as "0 MB". */
export function formatClipSize(bytes: number): string {
  return bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`
}

export function ReplyClipPicker() {
  const available = useVoiceStore((state) => state.available)
  const ready = useVoiceStore((state) => state.status?.tts.model === 'ready')
  const clip = useVoiceStore((state) => state.status?.tts.clip ?? null)
  const lastError = useVoiceStore((state) => state.lastError)
  const lastErrorModel = useVoiceStore((state) => state.lastErrorModel)
  const pickReplyClip = useVoiceStore((state) => state.pickReplyClip)
  const removeReplyClip = useVoiceStore((state) => state.removeReplyClip)
  const enabled = useSettingsStore((state) => state.settings.voiceRepliesEnabled === true)
  const setEnabled = useSettingsStore((state) => state.setVoiceRepliesEnabled)
  const failure = lastError && lastErrorModel === 'tts' && lastError.code.startsWith('clip_') ? lastError.message : null
  const chooseBlocked = !available || !ready

  const remove = async () => {
    if (!(await removeReplyClip())) return
    // Without a clip the toggle is unusable; writing it off too keeps it from coming back on by itself when a new clip is chosen.
    if (enabled) void setEnabled(false)
  }

  return (
    <SettingsGroup title="Reference voice">
      <SettingRow
        id="voice-reply-clip"
        label="Reference clip"
        labelAsText
        description={CLIP_CONSENT}
        note={
          ready || !available ? undefined : (
            <span id="voice-reply-clip-note" className="text-xs text-muted-foreground">
              Download the reply voice model first.
            </span>
          )
        }
      >
        <Button
          type="button"
          variant={clip ? 'outline' : 'default'}
          aria-disabled={chooseBlocked}
          aria-describedby={ready ? undefined : 'voice-reply-clip-note'}
          className="aria-disabled:opacity-50"
          onClick={() => {
            if (!chooseBlocked) void pickReplyClip()
          }}
        >
          Choose clip
        </Button>
      </SettingRow>
      {clip && (
        <SettingRow id="voice-reply-clip-file" label="Chosen clip" labelAsText description={`${clip.name}, ${formatClipSize(clip.bytes)}`}>
          <Button type="button" variant="text-destructive" onClick={() => void remove()}>
            Remove clip
          </Button>
        </SettingRow>
      )}
      {failure && (
        <div className="py-4">
          <InlineStatus tone="error" className="p-0">
            {failure}
          </InlineStatus>
        </div>
      )}
    </SettingsGroup>
  )
}

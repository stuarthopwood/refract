// Settings > Voice > Speech model (#2500, FR-001, FR-010): size, destination, licence, download with progress,
// and Remove model last. The backend owns the model state; this only reflects `useVoiceStore`.
import { useRef, useState } from 'react'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { ExternalLink } from '@/components/ExternalLink'
import { InlineStatus } from '@/components/InlineStatus'
import { ProgressStrip } from '@/components/ProgressStrip'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { Button } from '@/components/ui/button'
import { useVoiceStore } from '@/state/voice-store'
import type { ModelState } from '../../../shared/ipc-voice'

export const CC_BY_4_URL = 'https://creativecommons.org/licenses/by/4.0/'
export const MODEL_DESTINATION = '<app data>/voice/fluid-speech-pro/'

// Errors of a recording belong to the composer, not to the model panel.
const RECORDING_ERROR_CODE: Record<string, true> = { mic_unavailable: true, mic_disconnected: true, mic_silent: true, busy: true, 'voice-disabled': true }

const STATE_TEXT: Record<ModelState, string> = {
  missing: 'Not downloaded',
  downloading: 'Downloading',
  ready: 'Ready',
  corrupt: 'Damaged: download it again'
}

/** Decimal megabytes, the unit the model's published size uses (800.9 MB is "801 MB"). */
export function formatModelSize(bytes: number): string {
  return `${Math.round(bytes / 1e6)} MB`
}

export function VoiceModelPanel() {
  const available = useVoiceStore((state) => state.available)
  const status = useVoiceStore((state) => state.status)
  const progress = useVoiceStore((state) => state.progress)
  const lastError = useVoiceStore((state) => state.lastError)
  const download = useVoiceStore((state) => state.download)
  const cancelDownload = useVoiceStore((state) => state.cancelDownload)
  const removeModel = useVoiceStore((state) => state.removeModel)
  const [confirming, setConfirming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const downloadRef = useRef<HTMLButtonElement>(null)
  const removedRef = useRef(false)

  const model = status?.model ?? null
  const recording = status?.recording != null
  const size = formatModelSize(status?.totalBytes ?? 0)
  const errorMessage = lastError && !RECORDING_ERROR_CODE[lastError.code] ? lastError.message : null
  const stateText = !available ? 'Not available in this build' : model ? STATE_TEXT[model] : 'Checking'
  const downloaded = progress?.downloadedBytes ?? status?.downloadedBytes ?? 0
  const total = progress?.totalBytes ?? status?.totalBytes ?? 0

  const confirmRemoval = async () => {
    setRemoving(true)
    removedRef.current = await removeModel()
    setRemoving(false)
    if (removedRef.current) setConfirming(false)
  }

  return (
    <SettingsGroup title="Speech model">
      <SettingRow
        id="voice-model"
        label="Fluid Speech Pro"
        labelAsText
        description={
          <>
            {size} download, stored in <code>{MODEL_DESTINATION}</code>. Licensed under{' '}
            <ExternalLink href={CC_BY_4_URL} className="underline">
              CC BY 4.0
            </ExternalLink>
            .
          </>
        }
      >
        <span role="status" className="text-sm">
          {stateText}
        </span>
      </SettingRow>
      {model === 'downloading' && (
        <SettingRow id="voice-model-progress" label="Downloading" labelAsText layout="stacked">
          <ProgressStrip value={downloaded} max={total} label={`Downloading: ${formatModelSize(downloaded)} of ${formatModelSize(total)}`} />
          <Button type="button" variant="outline" className="self-start" onClick={() => void cancelDownload()}>
            Cancel
          </Button>
        </SettingRow>
      )}
      {(model === 'missing' || model === 'corrupt') && (
        <SettingRow id="voice-model-download" label={model === 'corrupt' ? 'Download again' : 'Download'} labelAsText description="Nothing is downloaded until you press the button.">
          <Button ref={downloadRef} type="button" disabled={!available} onClick={() => void download()}>
            {model === 'corrupt' ? 'Download again' : 'Download'}
          </Button>
        </SettingRow>
      )}
      {errorMessage && !confirming && (
        <div className="py-4">
          <InlineStatus tone="error" className="p-0">
            {errorMessage}
          </InlineStatus>
        </div>
      )}
      {(model === 'ready' || model === 'corrupt') && (
        <SettingRow
          id="voice-model-remove"
          label="Remove model"
          labelAsText
          description={`Deletes the downloaded files (${size}) from this computer. You can download them again.`}
          note={recording ? <span id="voice-model-remove-note" className="text-xs text-muted-foreground">Stop dictating to remove the model.</span> : undefined}
        >
          <Button
            type="button"
            variant="text-destructive"
            aria-disabled={recording}
            aria-describedby={recording ? 'voice-model-remove-note' : undefined}
            onClick={() => {
              if (!recording) setConfirming(true)
            }}
          >
            Remove model
          </Button>
        </SettingRow>
      )}
      <ConfirmAlertDialog
        open={confirming}
        busy={removing}
        tone="destructive"
        title="Remove the speech model?"
        description={`This deletes ${size} of files from ${MODEL_DESTINATION}. Voice input stays off until you download the model again.`}
        confirmLabel="Remove model"
        busyLabel="Removing"
        error={confirming ? errorMessage : undefined}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void confirmRemoval()}
        // The Remove button is gone once the model is, so focus moves to the Download button that replaces it.
        onCloseAutoFocus={() => {
          if (!removedRef.current) return false
          removedRef.current = false
          downloadRef.current?.focus()
        }}
      />
    </SettingsGroup>
  )
}

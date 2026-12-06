// Settings > Voice and Personal Agent > a speech model (#2500 FR-001 FR-010, #2502 FR-001 FR-003): size, destination, licence,
// download with progress, and Remove model last. The backend owns the model state; this only reflects `useVoiceStore`.
import { useEffect, useRef, useState } from 'react'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { ExternalLink } from '@/components/ExternalLink'
import { InlineStatus } from '@/components/InlineStatus'
import { ProgressStrip } from '@/components/ProgressStrip'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { Button } from '@/components/ui/button'
import { selectDictationError, useVoiceStore } from '@/state/voice-store'
import type { TtsModelState, VoiceModelKind } from '../../../shared/ipc-voice'
import { createAnnouncementDeduper, createDownloadAnnouncer, percentOf } from '../voice/voiceMessages'

export const CC_BY_4_URL = 'https://creativecommons.org/licenses/by/4.0/'
export const MODEL_DESTINATION = '<app data>/voice/fluid-speech-pro/'
export const TTS_MODEL_DESTINATION = '<app data>/voice/pockettts/'
/** The archive is unpacked next to itself, so the drive needs room for both before a download may start. */
export const TTS_MIN_FREE_BYTES = 300_000_000

// Errors of a recording belong to the composer, not to the model panel.
const RECORDING_ERROR_CODE: Record<string, true> = { mic_unavailable: true, mic_disconnected: true, mic_silent: true, busy: true, 'voice-disabled': true }

const STATE_TEXT: Record<TtsModelState, string> = {
  missing: 'Not downloaded',
  downloading: 'Downloading',
  verifying: 'Verifying the download',
  ready: 'Ready',
  corrupt: 'Damaged: download it again'
}

interface PanelCopy {
  title: string
  label: string
  destination: string
  idBase: string
  /** What the licence line adds after the CC BY 4.0 link. */
  licenceNote: string
  /** The size the files take once installed, when it differs from the download. */
  installedSize: (downloadSize: string) => string
  afterRemoval: string
}

const PANEL_COPY: Record<VoiceModelKind, PanelCopy> = {
  stt: { title: 'Speech model', label: 'Fluid Speech Pro', destination: MODEL_DESTINATION, idBase: 'voice-model', licenceNote: '.', installedSize: (size) => size, afterRemoval: 'Voice input stays off until you download the model again.' },
  tts: {
    title: 'Reply voice model',
    label: 'PocketTTS',
    destination: TTS_MODEL_DESTINATION,
    idBase: 'voice-tts-model',
    licenceNote: ', converted to ONNX by sherpa-onnx.',
    installedSize: () => 'about 200 MB',
    afterRemoval: 'Spoken replies stay off until you download the model again.'
  }
}

/** Decimal megabytes, the unit the model's published size uses (800.9 MB is "801 MB"). */
export function formatModelSize(bytes: number): string {
  return `${Math.round(bytes / 1e6)} MB`
}

/** The text a screen reader hears while the model downloads: once per 10 percent, and nothing outside a download. */
function useDownloadAnnouncement(percent: number | null): string {
  const [text, setText] = useState('')
  const announcer = useRef(createDownloadAnnouncer(createAnnouncementDeduper()))
  useEffect(() => {
    const fresh = announcer.current(percent)
    if (fresh !== null) setText(fresh)
    else if (percent === null) setText('')
  }, [percent])
  return text
}

interface VoiceModelPanelProps {
  /** Which model the panel manages; the speech-to-text model by default. */
  kind?: VoiceModelKind
}

export function VoiceModelPanel({ kind = 'stt' }: VoiceModelPanelProps) {
  const copy = PANEL_COPY[kind]
  const available = useVoiceStore((state) => state.available)
  const status = useVoiceStore((state) => state.status)
  const progress = useVoiceStore((state) => (kind === 'tts' ? state.ttsProgress : state.progress))
  const lastError = useVoiceStore((state) => state.lastError)
  const dictationError = useVoiceStore(selectDictationError)
  const lastErrorModel = useVoiceStore((state) => state.lastErrorModel)
  const download = useVoiceStore((state) => state.download)
  const cancelDownload = useVoiceStore((state) => state.cancelDownload)
  const removeModel = useVoiceStore((state) => state.removeModel)
  const [confirming, setConfirming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const downloadRef = useRef<HTMLButtonElement>(null)
  const removedRef = useRef(false)

  const modelStatus = kind === 'tts' ? status?.tts : status
  const model: TtsModelState | null = modelStatus?.model ?? null
  const recording = kind === 'stt' && status?.recording != null
  const size = formatModelSize(modelStatus?.totalBytes ?? 0)
  const installed = copy.installedSize(size)
  // A clip problem belongs to the clip picker, and a recording's to the composer.
  const ownError = kind === 'tts' ? lastErrorModel === 'tts' && !lastError?.code.startsWith('clip_') : dictationError !== null && !RECORDING_ERROR_CODE[dictationError.code]
  const errorMessage = lastError && ownError ? lastError.message : null
  const stateText = !available ? 'Not available in this build' : model ? STATE_TEXT[model] : 'Checking'
  const downloaded = progress?.downloadedBytes ?? modelStatus?.downloadedBytes ?? 0
  const total = progress?.totalBytes ?? modelStatus?.totalBytes ?? 0
  const announcement = useDownloadAnnouncement(kind === 'tts' && model === 'downloading' ? percentOf(downloaded, total) : null)
  const freeBytes = status?.tts.freeBytes ?? 0
  const lowSpace = kind === 'tts' && (model === 'missing' || model === 'corrupt') && freeBytes < TTS_MIN_FREE_BYTES
  const id = copy.idBase
  const downloadBlocked = !available || lowSpace
  const downloadText = model === 'corrupt' ? 'Download again' : 'Download'

  const confirmRemoval = async () => {
    setRemoving(true)
    removedRef.current = await removeModel(kind)
    setRemoving(false)
    if (removedRef.current) setConfirming(false)
  }

  return (
    <SettingsGroup title={copy.title}>
      <SettingRow
        id={id}
        label={copy.label}
        labelAsText
        description={
          <>
            {size} download{kind === 'tts' ? `, ${installed} installed` : ''}, stored in <code>{copy.destination}</code>. Licensed under{' '}
            <ExternalLink href={CC_BY_4_URL} className="underline">
              CC BY 4.0
            </ExternalLink>
            {copy.licenceNote}
          </>
        }
      >
        <span role="status" className="text-sm">
          {stateText}
        </span>
      </SettingRow>
      {model === 'downloading' && (
        <SettingRow id={`${id}-progress`} label="Downloading" labelAsText layout="stacked">
          <ProgressStrip value={downloaded} max={total} label={`Downloading: ${formatModelSize(downloaded)} of ${formatModelSize(total)}`} />
          <Button type="button" variant="outline" className="self-start" onClick={() => void cancelDownload(kind)}>
            Cancel
          </Button>
        </SettingRow>
      )}
      {(model === 'missing' || model === 'corrupt') && (
        <SettingRow
          id={`${id}-download`}
          label={downloadText}
          labelAsText
          description="Nothing is downloaded until you press the button."
          note={
            lowSpace ? (
              <span id={`${id}-space-note`} className="text-xs text-muted-foreground">
                Not enough free space: the download needs {formatModelSize(TTS_MIN_FREE_BYTES)} free and this drive has {formatModelSize(freeBytes)}.
              </span>
            ) : undefined
          }
        >
          <Button
            ref={downloadRef}
            type="button"
            aria-label={`${downloadText} (${copy.title.toLowerCase()})`}
            aria-disabled={downloadBlocked}
            aria-describedby={lowSpace ? `${id}-space-note` : undefined}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (!downloadBlocked) void download(kind)
            }}
          >
            {downloadText}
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
          id={`${id}-remove`}
          label="Remove model"
          labelAsText
          description={`Deletes the downloaded files (${installed}) from this computer. You can download them again.`}
          note={recording ? <span id={`${id}-remove-note`} className="text-xs text-muted-foreground">Stop dictating to remove the model.</span> : undefined}
        >
          <Button
            type="button"
            variant="text-destructive"
            aria-label={`Remove model (${copy.title.toLowerCase()})`}
            aria-disabled={recording}
            aria-describedby={recording ? `${id}-remove-note` : undefined}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (!recording) setConfirming(true)
            }}
          >
            Remove model
          </Button>
        </SettingRow>
      )}
      {kind === 'tts' && (
        <div role="status" aria-live="polite" className="sr-only">
          {announcement}
        </div>
      )}
      <ConfirmAlertDialog
        open={confirming}
        busy={removing}
        tone="destructive"
        title="Remove the speech model?"
        description={`This deletes ${installed} of files from ${copy.destination}. ${copy.afterRemoval}`}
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

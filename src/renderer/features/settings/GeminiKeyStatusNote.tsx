// The one line a voice page shows while the Gemini key status is unread: "Checking…", or the failure with Retry.
import { useMemo, useState } from 'react'
import { RetryButton } from '@/components/RetryButton'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { GEMINI_KEY_CHECKING_TEXT, GEMINI_KEY_CHECK_FAILED_TEXT } from './gemini-voice-text'

/** `handoffId` names a focusable element that takes focus when a focused Retry goes because the read succeeded. */
export function GeminiKeyStatusNote({ handoffId }: { handoffId: string }) {
  const keyStatusError = useVoiceGeminiStore((state) => state.keyStatusError)
  const refreshKeyStatus = useVoiceGeminiStore((state) => state.refreshKeyStatus)
  const [busy, setBusy] = useState(false)
  const handoffTo = useMemo(
    () => ({
      get current(): HTMLElement | null {
        return document.getElementById(handoffId)
      }
    }),
    [handoffId]
  )
  // The status element is always mounted so the checking-to-failure swap is announced; Retry stays outside it so it is not read as status text.
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <span role="status">{keyStatusError ? GEMINI_KEY_CHECK_FAILED_TEXT : GEMINI_KEY_CHECKING_TEXT}</span>
      {keyStatusError && (
        <RetryButton
          busy={busy}
          handoffTo={handoffTo}
          onRetry={() => {
            setBusy(true)
            void refreshKeyStatus().finally(() => setBusy(false))
          }}
        />
      )}
    </span>
  )
}

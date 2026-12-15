// Settings > Voice > Gemini: the API key is typed here, sent once to Rust and never read back; only "set" or "not set" shows.
import { useState } from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { SecretInput } from '@/components/SecretInput'
import { SettingRow } from '@/components/settings/SettingRow'
import { Button } from '@/components/ui/button'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { geminiErrorText } from './gemini-voice-text'

export function GeminiKeyRow() {
  const keySet = useVoiceGeminiStore((state) => state.keySet)
  const keyError = useVoiceGeminiStore((state) => state.keyError)
  const saveKey = useVoiceGeminiStore((state) => state.saveKey)
  const clearKey = useVoiceGeminiStore((state) => state.clearKey)
  const [draft, setDraft] = useState('')
  const trimmed = draft.trim()
  return (
    <SettingRow
      id="gemini-key"
      controlId="gemini-key-input"
      label="Gemini API key"
      layout="stacked"
      description="Kept in Windows Credential Manager. Refract never shows it again after you save it."
      note={
        <div role="status" aria-live="polite" className="flex flex-col gap-1">
          <InlineStatus tone="notice" density="compact" className="px-0">
            {keySet === null ? 'Checking the key…' : keySet ? 'Key set' : 'Key not set'}
          </InlineStatus>
          {keyError && (
            <InlineStatus tone="notice" density="compact" className="px-0 text-destructive">
              {geminiErrorText(keyError)}
            </InlineStatus>
          )}
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <SecretInput
          id="gemini-key-input"
          aria-describedby="gemini-key-description"
          aria-labelledby="gemini-key-label"
          value={draft}
          placeholder={keySet ? 'Paste a new key to replace it' : 'Paste your key'}
          maxLength={512}
          wrapperClassName="w-64"
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button
          variant="outline"
          size="sm"
          disabled={trimmed === ''}
          onClick={() => {
            void saveKey(trimmed).then((ok) => {
              if (ok) setDraft('')
            })
          }}
        >
          {keySet ? 'Replace key' : 'Save key'}
        </Button>
        {keySet && (
          <Button variant="outline" size="sm" onClick={() => void clearKey()}>
            Clear key
          </Button>
        )}
      </div>
    </SettingRow>
  )
}

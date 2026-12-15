// Settings > Voice > Gemini: the API key is typed here, sent once to Rust and never read back; only "set" or "not set" shows.
import { useRef, useState, type FormEvent } from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { SecretInput } from '@/components/SecretInput'
import { SettingRow } from '@/components/settings/SettingRow'
import { Button } from '@/components/ui/button'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { geminiErrorText } from './gemini-voice-text'

function keyStatusText(keySet: boolean | null, failed: boolean): string {
  if (failed) return 'Key status unknown'
  if (keySet === null) return 'Checking the key…'
  return keySet ? 'Key set' : 'Key not set'
}

export function GeminiKeyRow() {
  const keySet = useVoiceGeminiStore((state) => state.keySet)
  const keyStatusError = useVoiceGeminiStore((state) => state.keyStatusError)
  const keyError = useVoiceGeminiStore((state) => state.keyError)
  const shownError = keyError ?? keyStatusError
  const saveKey = useVoiceGeminiStore((state) => state.saveKey)
  const clearKey = useVoiceGeminiStore((state) => state.clearKey)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const trimmed = draft.trim()
  const dirty = trimmed !== ''

  // A save or clear unmounts the focused button, so focus returns to the field instead of falling to the page.
  const run = (action: () => Promise<boolean>, onDone?: () => void) => {
    if (busy.current) return
    busy.current = true
    void action()
      .then((ok) => {
        if (ok) onDone?.()
      })
      .finally(() => {
        busy.current = false
        inputRef.current?.focus()
      })
  }
  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (dirty) run(() => saveKey(trimmed), () => setDraft(''))
  }

  return (
    <SettingRow
      id="gemini-key"
      controlId="gemini-key-input"
      label="Gemini API key"
      layout="stacked"
      description="Kept in Windows Credential Manager. Refract never shows it again after you save it."
      note={
        <div className="flex flex-col gap-1">
          <InlineStatus tone="notice" density="compact" className="px-0">
            {keyStatusText(keySet, keyStatusError !== null)}
          </InlineStatus>
          {shownError && (
            <InlineStatus tone="error" density="compact" className="px-0">
              {geminiErrorText(shownError)}
            </InlineStatus>
          )}
        </div>
      }
    >
      <form className="flex flex-wrap items-center gap-2" onSubmit={onSubmit}>
        <SecretInput
          ref={inputRef}
          id="gemini-key-input"
          aria-describedby="gemini-key-description"
          aria-labelledby="gemini-key-label"
          value={draft}
          placeholder={keySet ? 'Paste a new key to replace it' : 'Paste your key'}
          maxLength={512}
          wrapperClassName="w-full max-w-64"
          onChange={(event) => setDraft(event.target.value)}
        />
        {dirty && (
          <Button type="submit" size="sm">
            Save key
          </Button>
        )}
        {keySet && !dirty && (
          <Button type="button" variant="ghost" size="sm" onClick={() => inputRef.current?.focus()}>
            Replace key
          </Button>
        )}
        {keySet && (
          <Button type="button" variant="ghost" size="sm" onClick={() => run(clearKey)}>
            Clear key
          </Button>
        )}
      </form>
    </SettingRow>
  )
}

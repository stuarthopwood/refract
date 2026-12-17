import { useRef, useState, type FormEvent, type RefObject } from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { ValidatedTextField } from '@/components/ValidatedTextField'
import { Button } from '@/components/ui/button'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import type { CustomVoice } from '../../../shared/gemini-voice'
import { geminiFailureText } from './gemini-voice-text'
import { MAX_VOICE_NAME_CHARS, validateCustomVoice, type CustomVoiceProblem } from './customVoiceValidation'

interface CustomVoiceFormProps {
  voices: CustomVoice[]
  /** Null while the key status is unknown; a custom voice is only checked with Google when a key is set. */
  keySet: boolean | null
  /** The id of the tier and consent note that describes both fields. */
  describedBy: string
  /** Set while Spoken replies uses Local: Add stays focusable but does nothing, and this note says why. */
  unavailableReasonId: string | undefined
  /** The ID field, owned by the parent so removing the last voice can send focus here. */
  idRef: RefObject<HTMLInputElement | null>
}

const trimmed = (draft: string) => ({ ok: true as const, value: draft.trim() })
const ERROR_ID = 'voice-custom-error'

/** The two fields and the Add button for a custom voice; every rule is checked on Add, so no field shows an error mid-typing. */
export function CustomVoiceForm({ voices, keySet, describedBy, unavailableReasonId, idRef }: CustomVoiceFormProps) {
  const addCustomVoice = useVoiceGeminiStore((state) => state.addCustomVoice)
  const storeError = useVoiceGeminiStore((state) => state.settingsErrors.customVoices)
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [problem, setProblem] = useState<CustomVoiceProblem | null>(null)
  const [checking, setChecking] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const blocked = checking || unavailableReasonId !== undefined

  const onSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (blocked) return
    const found = validateCustomVoice(id, name, voices)
    setProblem(found)
    if (found) {
      ;(found.field === 'id' ? idRef : nameRef).current?.focus()
      return
    }
    setChecking(keySet === true)
    const added = await addCustomVoice(id, name)
    setChecking(false)
    if (added) {
      setId('')
      setName('')
    }
    idRef.current?.focus()
  }

  return (
    <form className="flex flex-col gap-2" onSubmit={(event) => void onSubmit(event)}>
      <div className="flex flex-wrap items-start gap-2">
        <ValidatedTextField
          id="voice-custom-id"
          label="Voice ID"
          inputRef={idRef}
          value={id}
          placeholder="voice_…"
          className="font-mono"
          describedBy={describedBy}
          error={problem?.field === 'id' ? problem.message : null}
          validate={trimmed}
          onCommit={async (next) => {
            setId(next)
            setProblem(null)
            return true
          }}
        />
        <ValidatedTextField
          id="voice-custom-name"
          label="Display name"
          inputRef={nameRef}
          value={name}
          hint={(draft) => `${[...draft.trim()].length}/${MAX_VOICE_NAME_CHARS}`}
          describedBy={describedBy}
          error={problem?.field === 'name' ? problem.message : null}
          validate={trimmed}
          onCommit={async (next) => {
            setName(next)
            setProblem(null)
            return true
          }}
        />
        <Button type="submit" size="sm" className="mt-6" aria-disabled={blocked || undefined} aria-describedby={[unavailableReasonId, storeError ? ERROR_ID : undefined].filter(Boolean).join(' ') || undefined}>
          Add
        </Button>
      </div>
      {checking && (
        <InlineStatus tone="loading" density="compact" className="px-0">
          Checking this voice with Google…
        </InlineStatus>
      )}
      {!checking && keySet === false && (
        <InlineStatus tone="info" density="compact" className="px-0">
          Not checked: add a Gemini API key to check this voice with Google.
        </InlineStatus>
      )}
      {storeError && (
        <InlineStatus id={ERROR_ID} tone="error" density="compact" className="px-0 [overflow-wrap:anywhere]">
          {geminiFailureText(storeError)}
        </InlineStatus>
      )}
    </form>
  )
}

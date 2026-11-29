// The inline form that edits a command's description and prompt, or adds a command (#2049, FR-315, FR-316).
// Focus moves into the first field on open; the owner returns it to its button on close. The backend's refusal
// text shows under the fields, and Escape cancels.
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { FieldLabel } from '@/components/FieldLabel'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { PreinstalledCommandInput } from '../../../shared/ipc-preinstalled'
import { canSubmit, formKeyAction, promptCounterText, PROMPT_LIMIT, promptCount, toInput } from './preinstalledForm'
import type { CommandDraft } from './preinstalledForm'

interface PreinstalledCommandFormProps {
  /** `add` asks for a name; `edit` keeps the fixed name and changes only the description and prompt. */
  mode: 'add' | 'edit'
  initial: CommandDraft
  /** Resolves the backend's refusal text, or null once saved. */
  onSave(input: PreinstalledCommandInput): Promise<string | null>
  onCancel(): void
}

export function PreinstalledCommandForm({ mode, initial, onSave, onCancel }: PreinstalledCommandFormProps) {
  const id = useId()
  const [draft, setDraft] = useState(initial)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const firstField = useRef<HTMLInputElement>(null)

  useEffect(() => {
    firstField.current?.focus()
  }, [])

  const submit = async (): Promise<void> => {
    if (saving || !canSubmit(draft)) return
    setSaving(true)
    setRefusal(null)
    const message = await onSave(toInput(draft))
    // A saved form is unmounted by its owner, so only a refusal leaves this component alive to update.
    if (message !== null) {
      setRefusal(message)
      setSaving(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>): void => {
    const target = event.target instanceof HTMLTextAreaElement ? 'textarea' : event.target instanceof HTMLInputElement ? 'input' : null
    if (target === null) return
    const action = formKeyAction({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, target })
    if (action === null) return
    event.preventDefault()
    event.stopPropagation()
    if (action === 'cancel') onCancel()
    else void submit()
  }

  const over = promptCount(draft.prompt) > PROMPT_LIMIT
  const errorId = `${id}-error`
  return (
    <form
      aria-label={mode === 'add' ? 'Add command' : `Edit ${initial.name} command`}
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      className="flex flex-col gap-4 pb-4"
    >
      {mode === 'add' && (
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
          <Input
            ref={firstField}
            id={`${id}-name`}
            value={draft.name}
            spellCheck={false}
            autoComplete="off"
            aria-describedby={`${id}-name-hint`}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
          <span id={`${id}-name-hint`} className="text-xs text-muted-foreground">
            Typed after a slash in the message box.
          </span>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${id}-description`}>{mode === 'add' ? 'Description (optional)' : 'Description'}</FieldLabel>
        <Input
          ref={mode === 'add' ? undefined : firstField}
          id={`${id}-description`}
          value={draft.description}
          onChange={(event) => setDraft({ ...draft, description: event.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${id}-prompt`}>Prompt</FieldLabel>
        <Textarea
          id={`${id}-prompt`}
          value={draft.prompt}
          aria-invalid={over || undefined}
          aria-describedby={`${id}-counter${refusal === null ? '' : ` ${errorId}`}`}
          onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
        />
        <span id={`${id}-counter`} className={over ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
          {promptCounterText(draft.prompt)}
        </span>
      </div>
      {refusal !== null && (
        <InlineStatus id={errorId} tone="error" density="compact" className="px-0">
          {refusal}
        </InlineStatus>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={saving} aria-disabled={!canSubmit(draft) || undefined}>
          {mode === 'add' ? 'Add command' : 'Save'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

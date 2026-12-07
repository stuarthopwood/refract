// The shared list editor for short text entries (folder paths, tool names): one row per entry with
// a Remove button and an entry field, plus an optional folder picker. Every change is saved straight
// away through `onChange`, which returns an error message or null; the list shown is always the
// saved one. An entry `validate` refuses is never saved. While a save runs the controls stay
// focusable (`aria-disabled`), so focus is never dropped.
import { useEffect, useId, useRef, useState } from 'react'
import { FolderOpenIcon, PlusIcon, XIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const SAVE_FAILED = 'Could not save the list. Try again.'
const BUSY_CLASS = 'aria-disabled:pointer-events-none aria-disabled:opacity-50'

export interface StringListEditorProps {
  /** Accessible name of the list, for example "Restricted folders". */
  label: string
  items: string[]
  /** Saves the whole next list; resolves to an error message, or null once saved. */
  onChange(next: string[]): Promise<string | null>
  /** Placeholder of the entry field, for example "Folder path". */
  placeholder: string
  /** Checks a trimmed entry before it is saved; returns the message to show, or null when it is fine. */
  validate?(entry: string): string | null
  /** Opens the system folder picker and adds the chosen folder; null when the user cancels. Omit for no Browse button. */
  pickFolder?(): Promise<string | null>
  emptyText?: string
}

/** The list with `entry` appended, or the same list when it is already there (compared as typed). */
export function withEntry(items: string[], entry: string): string[] {
  const trimmed = entry.trim()
  return trimmed === '' || items.includes(trimmed) ? items : [...items, trimmed]
}

export function StringListEditor({ label, items, onChange, placeholder, validate, pickFolder, emptyText = 'Nothing added yet.' }: StringListEditorProps) {
  const errorId = useId()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const listRef = useRef<HTMLUListElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Row index to focus once the saved list (without the removed row) arrives.
  const refocusIndex = useRef<number | null>(null)

  useEffect(() => {
    const index = refocusIndex.current
    if (index === null) return
    refocusIndex.current = null
    const removeButtons = listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-remove]') ?? []
    // The next row slid into the removed row's index; past the end, the previous row is the last one.
    const target = removeButtons[Math.min(index, removeButtons.length - 1)] ?? inputRef.current
    target?.focus()
  }, [items])

  async function save(next: string[]): Promise<boolean> {
    setBusy(true)
    try {
      const message = await onChange(next)
      setError(message)
      return message === null
    } catch {
      setError(SAVE_FAILED)
      return false
    } finally {
      setBusy(false)
    }
  }

  async function add(entry: string): Promise<void> {
    if (busy) return
    const next = withEntry(items, entry)
    if (next === items) {
      setDraft('')
      return
    }
    const refusal = validate?.(entry.trim()) ?? null
    if (refusal !== null) {
      setError(refusal)
      return
    }
    if (await save(next)) {
      setDraft('')
      setAnnouncement(`Added ${entry.trim()}`)
    }
  }

  async function remove(entry: string, index: number): Promise<void> {
    if (busy) return
    refocusIndex.current = index
    if (await save(items.filter((item) => item !== entry))) setAnnouncement(`Removed ${entry}`)
    else refocusIndex.current = null
  }

  async function browse(): Promise<void> {
    if (busy || pickFolder === undefined) return
    const picked = await pickFolder()
    if (picked !== null) await add(picked)
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {items.length === 0 ? (
        <InlineStatus density="compact" className="px-0">
          {emptyText}
        </InlineStatus>
      ) : (
        <ul ref={listRef} aria-label={label} className="flex min-w-0 flex-col gap-1">
          {items.map((item, index) => (
            <li key={item} className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 break-all font-mono text-xs">{item}</span>
              <IconButton
                label={`Remove ${item}`}
                data-remove=""
                aria-disabled={busy || undefined}
                className={BUSY_CLASS}
                onClick={() => void remove(item, index)}
              >
                <XIcon aria-hidden />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex min-w-0 items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void add(draft)
        }}
      >
        <Input
          ref={inputRef}
          aria-label={`Add to ${label}`}
          aria-describedby={error === null ? undefined : errorId}
          aria-invalid={error !== null}
          placeholder={placeholder}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            setError(null)
          }}
          className="min-w-0 flex-1 font-mono text-xs"
        />
        <Button type="submit" variant="ghost" size="sm" aria-disabled={busy || draft.trim() === '' || undefined} className={BUSY_CLASS}>
          <PlusIcon aria-hidden />
          Add
        </Button>
        {pickFolder !== undefined && (
          <Button type="button" variant="ghost" size="sm" aria-disabled={busy || undefined} className={BUSY_CLASS} onClick={() => void browse()}>
            <FolderOpenIcon aria-hidden />
            Browse
          </Button>
        )}
      </form>
      {error !== null && (
        <InlineStatus id={errorId} tone="error" density="compact" className="px-0">
          {error}
        </InlineStatus>
      )}
      <InlineStatus tone="notice" density="compact" className="sr-only">
        {announcement}
      </InlineStatus>
    </div>
  )
}

// The shared list editor for folder paths: one row per folder with a Remove button, a path field
// (a `~` is expanded by the host on save) and a folder picker. Every change is saved straight away
// through `onChange`, which returns an error message or null; the list shown is always the saved one.
// While a save runs the controls stay focusable (`aria-disabled`), so focus is never dropped.
import { useEffect, useId, useRef, useState } from 'react'
import { FolderOpenIcon, PlusIcon, XIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const SAVE_FAILED = 'Could not save the folders. Try again.'
const BUSY_CLASS = 'aria-disabled:pointer-events-none aria-disabled:opacity-50'

export interface FolderListEditorProps {
  /** Accessible name of the list, for example "Restricted folders". */
  label: string
  folders: string[]
  /** Saves the whole next list; resolves to an error message, or null once saved. */
  onChange(next: string[]): Promise<string | null>
  /** Opens the system folder picker; null when the user cancels. */
  pickFolder(): Promise<string | null>
  emptyText?: string
}

/** The list with `folder` appended, or the same list when it is already there (compared as typed). */
export function withFolder(folders: string[], folder: string): string[] {
  const trimmed = folder.trim()
  return trimmed === '' || folders.includes(trimmed) ? folders : [...folders, trimmed]
}

export function FolderListEditor({ label, folders, onChange, pickFolder, emptyText = 'No folders yet.' }: FolderListEditorProps) {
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
  }, [folders])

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

  async function add(folder: string): Promise<void> {
    if (busy) return
    const next = withFolder(folders, folder)
    if (next === folders) {
      setDraft('')
      return
    }
    if (await save(next)) {
      setDraft('')
      setAnnouncement(`Added ${folder.trim()}`)
    }
  }

  async function remove(folder: string, index: number): Promise<void> {
    if (busy) return
    refocusIndex.current = index
    if (await save(folders.filter((f) => f !== folder))) setAnnouncement(`Removed ${folder}`)
    else refocusIndex.current = null
  }

  async function browse(): Promise<void> {
    if (busy) return
    const picked = await pickFolder()
    if (picked !== null) await add(picked)
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {folders.length === 0 ? (
        <InlineStatus density="compact" className="px-0">
          {emptyText}
        </InlineStatus>
      ) : (
        <ul ref={listRef} aria-label={label} className="flex min-w-0 flex-col gap-1">
          {folders.map((folder, index) => (
            <li key={folder} className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 break-all font-mono text-xs">{folder}</span>
              <IconButton
                label={`Remove ${folder}`}
                data-remove=""
                aria-disabled={busy || undefined}
                className={BUSY_CLASS}
                onClick={() => void remove(folder, index)}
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
          placeholder="Folder path"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="min-w-0 flex-1 font-mono text-xs"
        />
        <Button type="submit" variant="ghost" size="sm" aria-disabled={busy || draft.trim() === '' || undefined} className={BUSY_CLASS}>
          <PlusIcon aria-hidden />
          Add
        </Button>
        <Button type="button" variant="ghost" size="sm" aria-disabled={busy || undefined} className={BUSY_CLASS} onClick={() => void browse()}>
          <FolderOpenIcon aria-hidden />
          Browse
        </Button>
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

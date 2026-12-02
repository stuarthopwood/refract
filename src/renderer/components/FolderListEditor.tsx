// The shared list editor for folder paths: one row per folder with a Remove button, a path field
// (a `~` is expanded by the host on save) and a folder picker. Every change is saved straight away
// through `onChange`, which returns an error message or null; the list shown is always the saved one.
import { useId, useState } from 'react'
import { FolderOpenIcon, PlusIcon, XIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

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

  async function save(next: string[]): Promise<boolean> {
    setBusy(true)
    const message = await onChange(next)
    setBusy(false)
    setError(message)
    return message === null
  }

  async function add(folder: string): Promise<void> {
    const next = withFolder(folders, folder)
    if (next === folders) {
      setDraft('')
      return
    }
    if (await save(next)) setDraft('')
  }

  async function browse(): Promise<void> {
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
        <ul aria-label={label} className="flex min-w-0 flex-col gap-1">
          {folders.map((folder) => (
            <li key={folder} className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 break-all font-mono text-xs">{folder}</span>
              <IconButton label={`Remove ${folder}`} disabled={busy} onClick={() => void save(folders.filter((f) => f !== folder))}>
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
          aria-label={`Add to ${label}`}
          aria-describedby={error === null ? undefined : errorId}
          aria-invalid={error !== null}
          placeholder="Folder path"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="min-w-0 flex-1 font-mono text-xs"
        />
        <Button type="submit" variant="ghost" size="sm" disabled={busy || draft.trim() === ''}>
          <PlusIcon aria-hidden />
          Add
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void browse()}>
          <FolderOpenIcon aria-hidden />
          Browse
        </Button>
      </form>
      {error !== null && (
        <InlineStatus id={errorId} tone="error" density="compact" className="px-0">
          {error}
        </InlineStatus>
      )}
    </div>
  )
}

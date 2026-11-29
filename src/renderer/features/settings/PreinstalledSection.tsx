// Settings > Commands, skills and hooks (#2049, FR-303, FR-314 to FR-317): what Refract ships and the developer's
// own, one list per kind. Edit on a command opens an inline form; on a skill or hook it opens the file. A reset
// or a delete asks first. Focus returns to the row's Edit button when a form or dialog closes, and to the page
// heading when a Retry brings the list back.
import { useEffect, useRef, useState } from 'react'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { InlineStatus } from '@/components/InlineStatus'
import { SkeletonLines } from '@/components/LoadingSkeletons'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { Button } from '@/components/ui/button'
import { useSessionsStore } from '@/state'
import type { PreinstalledCommandInput } from '../../../shared/ipc-preinstalled'
import { PreinstalledCommandForm } from './PreinstalledCommandForm'
import { PreinstalledList } from './PreinstalledList'
import { hasLiveSession, itemTitle, rowKey, spokenName } from './preinstalledRows'
import type { PreinstalledRowItem } from './preinstalledRows'
import { usePreinstalled } from './usePreinstalled'

type Editing = { mode: 'edit'; key: string } | { mode: 'add' } | null
type Confirm = { action: 'reset' | 'delete'; item: PreinstalledRowItem }

const ADD_KEY = 'add'
const SKILL_NOTE = 'A change to a skill reaches a Session when it next starts. Edit opens the file.'
const HOOK_NOTE = 'A change to a hook reaches a Session when it next starts. Edit shows the file in its folder.'

export function PreinstalledSection() {
  const controller = usePreinstalled()
  const { load, retrying } = controller
  const liveSession = useSessionsStore((state) => hasLiveSession(state.sessions))
  const [editing, setEditing] = useState<Editing>(null)
  // `confirm` outlives the dialog's close so its text does not blank out during the exit animation; `confirmOpen` is what closes it.
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [announced, setAnnounced] = useState('')
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const editButtons = useRef(new Map<string, HTMLButtonElement>())
  const addButton = useRef<HTMLButtonElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const wasRetrying = useRef(false)
  const confirmKey = useRef(ADD_KEY)

  const restoreFocus = (key: string): void => {
    // A deleted row has no button left, so focus goes to the add control rather than to <body>.
    const target = key === ADD_KEY ? addButton.current : (editButtons.current.get(key) ?? addButton.current)
    target?.focus()
  }

  // The form unmounts on close, so focus moves in an effect, after the Edit button is back in the document.
  useEffect(() => {
    if (editing === null && focusKey !== null) {
      restoreFocus(focusKey)
      setFocusKey(null)
    }
  }, [editing, focusKey])

  // A successful Retry unmounts the Retry button, which would drop focus to <body>; the heading takes it instead.
  useEffect(() => {
    if (wasRetrying.current && !retrying && load.status === 'ready') headingRef.current?.focus()
    wasRetrying.current = retrying
  }, [retrying, load.status])

  const closeForm = (key: string): void => {
    setEditing(null)
    setFocusKey(key)
  }

  const saveAndClose = async (key: string, verb: 'Saved' | 'Added', input: PreinstalledCommandInput): Promise<string | null> => {
    const refusal = await controller.saveCommand(input)
    if (refusal === null) {
      setAnnounced(`${verb} /${input.name} command`)
      closeForm(key)
    }
    return refusal
  }

  const edit = (item: PreinstalledRowItem): void => {
    if (item.kind === 'command') setEditing({ mode: 'edit', key: rowKey(item) })
    else void controller.openFile(item)
  }

  const toggle = async (item: PreinstalledRowItem): Promise<void> => {
    const enable = item.enabled === false
    if (await controller.setEnabled(item, enable)) setAnnounced(`${enable ? 'Enabled' : 'Disabled'} ${spokenName(item)}`)
  }

  const askToConfirm = (action: 'reset' | 'delete', item: PreinstalledRowItem): void => {
    confirmKey.current = rowKey(item)
    setConfirm({ action, item })
    setConfirmOpen(true)
  }

  const runConfirmed = async (): Promise<void> => {
    if (confirm === null) return
    setBusy(true)
    const done = confirm.action === 'reset' ? await controller.reset(confirm.item) : await controller.remove(confirm.item)
    setBusy(false)
    if (!done) return
    setAnnounced(`${confirm.action === 'reset' ? 'Reset' : 'Deleted'} ${spokenName(confirm.item)}`)
    setConfirmOpen(false)
  }

  const editedCommand = load.status === 'ready' && editing?.mode === 'edit' ? load.commands.find((item) => rowKey(item) === editing.key) : undefined
  const editForm =
    editedCommand === undefined ? null : (
      <PreinstalledCommandForm
        mode="edit"
        initial={{ name: editedCommand.name, description: editedCommand.description, prompt: editedCommand.prompt ?? '' }}
        onSave={(input) => saveAndClose(rowKey(editedCommand), 'Saved', input)}
        onCancel={() => closeForm(rowKey(editedCommand))}
      />
    )
  const addControl =
    editing?.mode === 'add' ? (
      <PreinstalledCommandForm
        mode="add"
        initial={{ name: '', description: '', prompt: '' }}
        onSave={(input) => saveAndClose(ADD_KEY, 'Added', input)}
        onCancel={() => closeForm(ADD_KEY)}
      />
    ) : (
      <div className="py-4">
        <Button ref={addButton} type="button" variant="outline" size="sm" onClick={() => setEditing({ mode: 'add' })}>
          Add command
        </Button>
      </div>
    )

  const shared = {
    liveSession,
    editButtons,
    onEdit: edit,
    onToggle: (item: PreinstalledRowItem) => void toggle(item),
    onReset: (item: PreinstalledRowItem) => askToConfirm('reset', item),
    onDelete: (item: PreinstalledRowItem) => askToConfirm('delete', item)
  }

  return (
    <SettingsPage
      title="Commands, skills and hooks"
      headingRef={headingRef}
      intro="The commands, skills and hooks Refract ships with, which you can edit or switch off, and your own. A command change applies to the next message you send."
    >
      <div role="status" aria-live="polite" className="sr-only">
        {announced}
      </div>
      {load.status === 'loading' && <SkeletonLines announce label="Loading commands, skills and hooks…" widths={['w-48', 'w-40']} className="py-4" />}
      {load.status === 'error' && (
        <div className="flex items-center gap-2 py-4">
          <InlineStatus tone="error" density="compact">
            Could not load commands, skills and hooks: {load.message}
          </InlineStatus>
          <Button type="button" variant="ghost" size="sm" loading={retrying} onClick={controller.retry}>
            Retry
          </Button>
        </div>
      )}
      {load.status === 'ready' && (
        <>
          <PreinstalledList
            title="Commands"
            description="Typed after a slash in the message box; each sends its prompt as your message."
            emptyText="No commands."
            items={load.commands}
            editingKey={editing?.mode === 'edit' ? editing.key : null}
            form={editForm}
            footer={addControl}
            {...shared}
          />
          <PreinstalledList title="Skills" description={SKILL_NOTE} emptyText="No skills." items={load.items.filter((item) => item.kind === 'skill')} editingKey={null} form={null} {...shared} />
          <PreinstalledList title="Hooks" description={HOOK_NOTE} emptyText="No hooks." items={load.items.filter((item) => item.kind === 'hook')} editingKey={null} form={null} {...shared} />
        </>
      )}
      <ConfirmAlertDialog
        open={confirmOpen}
        busy={busy}
        tone={confirm?.action === 'delete' ? 'destructive' : 'default'}
        title={confirm === null ? '' : confirm.action === 'reset' ? `Reset ${spokenName(confirm.item)} to default?` : `Delete ${itemTitle(confirm.item)} command?`}
        description={
          confirm === null
            ? ''
            : confirm.action === 'delete'
              ? 'The command is removed from the slash menu. This cannot be undone.'
              : `Your changes are replaced by the version that ships with Refract.${confirm.item.kind !== 'command' && liveSession ? ' The change applies the next time a Session starts.' : ''}`
        }
        confirmLabel={confirm?.action === 'delete' ? 'Delete' : 'Reset to default'}
        busyLabel={confirm?.action === 'delete' ? 'Deleting…' : 'Resetting…'}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void runConfirmed()}
        onCloseAutoFocus={() => restoreFocus(confirmKey.current)}
      />
    </SettingsPage>
  )
}

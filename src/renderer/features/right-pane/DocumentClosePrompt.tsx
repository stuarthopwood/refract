import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { fileName } from '@/components/document-path'
import { cancelClose, closeWithoutSaving, saveAndClose, useClosePromptStore } from './document-close-flow'

const NAMES_SHOWN = 5

export function describeUnsaved(paths: readonly string[]): string {
  const names = paths.slice(0, NAMES_SHOWN).map(fileName).join(', ')
  const more = paths.length > NAMES_SHOWN ? ` and ${paths.length - NAMES_SHOWN} more` : ''
  const noun = paths.length === 1 ? 'a file' : `${paths.length} files`
  return `You have unsaved changes in ${noun}: ${names}${more}. Closing without saving discards them.`
}

/** The Save / Don't save / Cancel question for closing tabs with unsaved Markdown edits (FR-041). Mounted once, with the tab strip. */
export function DocumentClosePrompt() {
  const { pending, busy, error } = useClosePromptStore()
  const many = (pending?.documents.length ?? 0) > 1
  return (
    <ConfirmAlertDialog
      open={pending !== null}
      busy={busy}
      title={many ? 'Close files with unsaved changes?' : 'Close file with unsaved changes?'}
      description={describeUnsaved((pending?.documents ?? []).map((document) => document.path))}
      confirmLabel={many ? 'Save all' : 'Save'}
      busyLabel="Saving…"
      secondaryLabel="Don't save"
      error={error}
      onCancel={cancelClose}
      onSecondary={closeWithoutSaving}
      onConfirm={() => void saveAndClose()}
      onCloseAutoFocus={() => false}
    />
  )
}

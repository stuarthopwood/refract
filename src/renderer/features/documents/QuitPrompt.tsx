import { useEffect } from 'react'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { fileName } from '@/components/document-path'
import { cancelQuit, handleCloseRequested, quitWithoutSaving, saveAllAndQuit, useQuitPromptStore } from './quit-flow'

const NAMES_SHOWN = 5

function describe(paths: string[]): string {
  const names = paths.slice(0, NAMES_SHOWN).map(fileName).join(', ')
  const more = paths.length > NAMES_SHOWN ? ` and ${paths.length - NAMES_SHOWN} more` : ''
  const noun = paths.length === 1 ? 'a file' : `${paths.length} files`
  return `You have unsaved changes in ${noun}: ${names}${more}. Quitting without saving discards them.`
}

/** Mounted once at the app root: the question the backend asks when the window is closed. */
export function QuitPrompt() {
  const { closeId, documents, busy, error } = useQuitPromptStore()

  useEffect(() => window.refract.onCloseRequested(({ id }) => handleCloseRequested(id)), [])

  return (
    <ConfirmAlertDialog
      open={closeId !== null}
      busy={busy}
      title="Quit with unsaved changes?"
      description={describe(documents.map((document) => document.path))}
      confirmLabel="Save all"
      busyLabel="Saving…"
      secondaryLabel="Don't save"
      error={error}
      onCancel={cancelQuit}
      onSecondary={quitWithoutSaving}
      onConfirm={() => void saveAllAndQuit()}
      onCloseAutoFocus={() => false}
    />
  )
}

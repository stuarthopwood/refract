import { createElement, useRef, useState, type ReactElement } from 'react'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { useGitChangesStore } from '@/state'
import { DiscardConfirmDialog } from './DiscardConfirmDialog'
import { discardCount, discardFailureMessage, discardParts, requestFromParts, type DiscardRequest } from './discard-request'

/**
 * Gates every discard behind one confirmation (#1839 FR-323). `returnFocus` runs when the dialog closes so focus
 * lands on the control that opened it, or the nearest sensible element once that control's row is gone.
 */
export function useDiscardConfirm(sessionId: string): {
  requestDiscard(request: DiscardRequest, returnFocus: () => void): void
  dialog: ReactElement
} {
  const [pending, setPending] = useState<DiscardRequest | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const returnFocusRef = useRef<() => void>(() => {})

  async function confirm(): Promise<void> {
    if (!pending || busy) return
    const parts = discardParts(pending).filter((part) => part.paths.length > 0)
    const total = discardCount(pending)
    const announce = useChatAreaAnnouncer.getState().announce
    setBusy(true)
    setError(null)
    announce(`Discarding ${total} ${total === 1 ? 'file' : 'files'}…`)
    try {
      for (const [index, part] of parts.entries()) {
        const result = await useGitChangesStore.getState().discard(sessionId, part.group, [...part.paths])
        if (result.ok) continue
        const message = discardFailureMessage(parts, index, result.error.message)
        // The dialog stays open on the parts that did not run, so a retry never repeats work that already landed.
        setPending(requestFromParts(parts.slice(index)))
        setError(message)
        announce(message)
        return
      }
      announce(`Discarded ${total} ${total === 1 ? 'file' : 'files'}`)
      setPending(null)
    } finally {
      setBusy(false)
    }
  }

  const dialog = createElement(DiscardConfirmDialog, {
    pending,
    busy,
    error,
    onCancel: () => {
      setError(null)
      setPending(null)
    },
    onConfirm: () => void confirm(),
    onCloseAutoFocus: () => {
      returnFocusRef.current()
    }
  })

  return {
    requestDiscard(request, returnFocus) {
      if (discardCount(request) === 0) return
      returnFocusRef.current = returnFocus
      setError(null)
      setPending(request)
    },
    dialog
  }
}

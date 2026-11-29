import { createElement, useRef, useState, type ReactElement } from 'react'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { useGitChangesStore } from '@/state'
import { DiscardConfirmDialog } from './DiscardConfirmDialog'

export type DiscardGroup = 'changes' | 'staged' | 'untracked'

export interface DiscardRequest {
  group: DiscardGroup
  paths: readonly string[]
  /** Further groups discarded under the same confirmation: an Explorer folder can hold files from several groups. */
  rest?: readonly { group: DiscardGroup; paths: readonly string[] }[]
}

export const discardParts = (request: DiscardRequest): { group: DiscardGroup; paths: readonly string[] }[] => [
  { group: request.group, paths: request.paths },
  ...(request.rest ?? [])
]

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
  const returnFocusRef = useRef<() => void>(() => {})

  async function confirm(): Promise<void> {
    if (!pending || busy) return
    const parts = discardParts(pending)
    const total = parts.reduce((sum, part) => sum + part.paths.length, 0)
    const announce = useChatAreaAnnouncer.getState().announce
    setBusy(true)
    announce(`Discarding ${total} ${total === 1 ? 'file' : 'files'}…`)
    try {
      for (const part of parts) {
        const result = await useGitChangesStore.getState().discard(sessionId, part.group, [...part.paths])
        if (!result.ok) {
          announce(`Couldn't discard: ${result.error.message}`)
          return
        }
      }
      announce(`Discarded ${total} ${total === 1 ? 'file' : 'files'}`)
    } finally {
      setBusy(false)
      setPending(null)
    }
  }

  const dialog = createElement(DiscardConfirmDialog, {
    pending,
    busy,
    onCancel: () => setPending(null),
    onConfirm: () => void confirm(),
    onCloseAutoFocus: () => {
      returnFocusRef.current()
    }
  })

  return {
    requestDiscard(request, returnFocus) {
      if (discardParts(request).every((part) => part.paths.length === 0)) return
      returnFocusRef.current = returnFocus
      setPending(request)
    },
    dialog
  }
}

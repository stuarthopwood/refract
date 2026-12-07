// Copy state shared by CopyButton and the profile menu's version row: the "copied" flash, the polite success and assertive failure announcements, and the error notice.
import { useEffect, useRef, useState } from 'react'
import { notify } from '@/state'
import { copyText } from './copy-text'
import { useClearedAnnouncement } from './use-cleared-announcement'

const COPIED_RESET_MS = 1500

export interface CopySource {
  getText?: () => string
  /** Does the copy itself (for a caller that owns the clipboard write) and reports whether it worked. */
  onCopy?: () => Promise<boolean>
}

export function useCopyToClipboard(announcement: string) {
  const [copied, setCopied] = useState(false)
  const [polite, announcePolite] = useClearedAnnouncement()
  const [assertive, announceAssertive] = useClearedAnnouncement()
  const resetRef = useRef<number | undefined>(undefined)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      window.clearTimeout(resetRef.current)
    }
  }, [])

  function showCopied(): void {
    announceAssertive('')
    setCopied(true)
    announcePolite(announcement)
    window.clearTimeout(resetRef.current)
    resetRef.current = window.setTimeout(() => setCopied(false), COPIED_RESET_MS)
  }

  function showNotCopied(): void {
    window.clearTimeout(resetRef.current)
    setCopied(false)
    announcePolite('')
  }

  async function copy({ getText, onCopy }: CopySource): Promise<void> {
    if (onCopy) {
      const ok = await onCopy()
      if (!mountedRef.current) return
      if (ok) {
        showCopied()
        return
      }
      showNotCopied()
      announceAssertive('Could not copy')
      return
    }
    const outcome = await copyText(getText?.() ?? '')
    if (outcome.kind === 'nothing') {
      showNotCopied()
      notify({ code: 'clipboard-failed', message: 'Nothing to copy: this block only contains hidden characters' })
      return
    }
    if (!mountedRef.current) return
    if (outcome.kind === 'failed') {
      showNotCopied()
      notify(outcome.error)
      announceAssertive('Could not copy')
      return
    }
    showCopied()
  }

  return { copied, polite, assertive, copy }
}

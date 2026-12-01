import { useState } from 'react'
import { CHECKBOX_BOX_ONLY_CLASS, CheckboxIndicator, CheckboxItem } from '@/components/ui/checkbox'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { useGitChangesStore } from '@/state'

/** Ticking reads HEAD and fills the draft with its message; unticking puts the typed draft back. */
export function AmendLastCommit({ sessionId, disabled }: { sessionId: string; disabled: boolean }) {
  const amending = useGitChangesStore((s) => sessionId in s.amendBySession)
  const [loading, setLoading] = useState(false)
  const inert = disabled || loading

  async function toggle(next: boolean): Promise<void> {
    const store = useGitChangesStore.getState()
    if (!next) {
      store.endAmend(sessionId)
      return
    }
    setLoading(true)
    const head = await store.loadHeadCommit(sessionId)
    setLoading(false)
    if (!head.ok) return
    store.beginAmend(sessionId, head.value)
    useChatAreaAnnouncer.getState().announce('Loaded last commit message')
  }

  return (
    <label className="flex w-fit items-center gap-2 text-sm">
      <CheckboxItem checked={amending} aria-disabled={inert} className={CHECKBOX_BOX_ONLY_CLASS} onCheckedChange={(next) => !inert && void toggle(next === true)}>
        <CheckboxIndicator />
      </CheckboxItem>
      Amend last commit
    </label>
  )
}

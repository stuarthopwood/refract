import { useState } from 'react'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import type { ChecklistItem } from '../../../../shared/checklist'
import { TimeBoxFieldsView } from './TimeBoxFields'
import { draftFromItem, resolveTimeBox } from './time-box-input'

interface ScheduleDrawerProps {
  sessionId: string
  checklistId: string
  item: ChecklistItem
}

/** The Schedule and reminder drawer content: validates locally, so an invalid entry changes nothing, then saves the time box and bell through the store. */
export function ScheduleDrawer({ sessionId, item }: ScheduleDrawerProps) {
  const [draft, setDraft] = useState(() => draftFromItem(item))
  const [error, setError] = useState<string | null>(null)
  const saving = useChecklistStore((state) => selectSessionChecklist(state, sessionId).pending[item.id] === true)
  const save = (): void => {
    if (saving) return
    const resolved = resolveTimeBox(draft, Date.now())
    if (!resolved.ok) {
      setError(resolved.message)
      return
    }
    setError(null)
    void useChecklistStore.getState().setTimeBox(sessionId, item.id, resolved.change)
  }
  return (
    <TimeBoxFieldsView
      itemText={item.text}
      draft={draft}
      error={error}
      saving={saving}
      onDraftChange={(change) => {
        setDraft((current) => ({ ...current, ...change }))
        setError(null)
      }}
      onSave={save}
    />
  )
}

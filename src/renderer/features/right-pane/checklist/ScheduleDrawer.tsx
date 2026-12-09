import { useState } from 'react'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import type { ChecklistItem } from '../../../../shared/checklist'
import { autoRunChoices, autoRunToggleAnnouncement, draftFromAutoRun, resolveAutoRun, showsAutoRun } from './auto-run-input'
import { AutoRunFieldsView, TimeBoxFieldsView } from './TimeBoxFields'
import { draftFromItem, resolveTimeBox } from './time-box-input'

/** Wires one step's run form: a past set time is refused here and never sent; off sends `null` at once. */
function AutoRunFields({ sessionId, item }: { sessionId: string; item: ChecklistItem }) {
  const [draft, setDraft] = useState(() => draftFromAutoRun(item))
  const [error, setError] = useState<string | null>(null)
  const saving = useChecklistStore((state) => selectSessionChecklist(state, sessionId).pending[item.id] === true)
  const save = (): void => {
    if (saving) return
    const resolved = resolveAutoRun(draft, Date.now())
    if (!resolved.ok) {
      setError(resolved.message)
      return
    }
    setError(null)
    void useChecklistStore.getState().setAutoRun(sessionId, item.id, resolved.autoRun)
  }
  return (
    <AutoRunFieldsView
      itemText={item.text}
      choices={autoRunChoices(item)}
      draft={draft}
      error={error}
      saving={saving}
      onToggle={(on) => {
        const announce = useChecklistStore.getState().announce
        // A save in flight cannot take another change; say so rather than leave the switch silent.
        if (saving) {
          announce(sessionId, autoRunToggleAnnouncement(item.text, 'saving'))
          return
        }
        setDraft((current) => ({ ...current, on }))
        setError(null)
        if (!on && item.autoRun !== undefined) void useChecklistStore.getState().setAutoRun(sessionId, item.id, null)
        announce(sessionId, autoRunToggleAnnouncement(item.text, on ? 'on' : 'off'))
      }}
      onDraftChange={(change) => {
        setDraft((current) => ({ ...current, ...change }))
        setError(null)
      }}
      onSave={save}
    />
  )
}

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
    <div className="flex flex-col gap-3">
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
      {/* Keyed by the saved run and box kind, so a run Rust cleared or a box that changed resets the form to what the step holds. */}
      {showsAutoRun(item) && <AutoRunFields key={`${item.timeBox?.kind}|${item.autoRun?.when}|${item.autoRun?.at}`} sessionId={sessionId} item={item} />}
    </div>
  )
}

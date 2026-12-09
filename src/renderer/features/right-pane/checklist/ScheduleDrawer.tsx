import { useState } from 'react'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import type { AutoRun, ChecklistItem } from '../../../../shared/checklist'
import { autoRunChoices, autoRunToggleAnnouncement, draftFromAutoRun, resolveAutoRun, showsAutoRun, type AutoRunDraft } from './auto-run-input'
import { AutoRunFieldsView, TimeBoxFieldsView } from './TimeBoxFields'
import { draftFromItem, resolveTimeBox } from './time-box-input'

// Two runs are the same when they fire on the same trigger at the same instant; `at` is absent for the box-relative ones.
const runSource = (run: AutoRun | undefined): string => `${run?.when}|${run?.at}`

/** A change the developer made, tied to the saved run it was made against; once the step's run changes, the form shows the step again. */
interface RunEdit {
  source: string
  draft: AutoRunDraft
}

/**
 * Wires one step's run form: a past set time is refused here and never sent; off sends `null` at once. The form stays
 * mounted across saves, so focus stays where the developer put it; a changed saved run replaces the draft, never the element.
 */
function AutoRunFields({ sessionId, item }: { sessionId: string; item: ChecklistItem }) {
  const [edit, setEdit] = useState<RunEdit | null>(null)
  const [error, setError] = useState<string | null>(null)
  const saving = useChecklistStore((state) => selectSessionChecklist(state, sessionId).pending[item.id] === true)
  const source = runSource(item.autoRun)
  const draft = edit !== null && edit.source === source ? edit.draft : draftFromAutoRun(item)
  const change = (delta: Partial<AutoRunDraft>): void => {
    setEdit((current) => ({ source, draft: { ...(current !== null && current.source === source ? current.draft : draftFromAutoRun(item)), ...delta } }))
    setError(null)
  }
  /** Sends the run and resolves true when the step holds it afterwards; a refusal or a failed call leaves the step as it was. */
  const applyRun = async (autoRun: AutoRun | null): Promise<boolean> => {
    try {
      await useChecklistStore.getState().setAutoRun(sessionId, item.id, autoRun)
    } catch {
      return false
    }
    const held = selectSessionChecklist(useChecklistStore.getState(), sessionId).checklist?.items.find((candidate) => candidate.id === item.id)?.autoRun
    return runSource(held) === runSource(autoRun ?? undefined)
  }
  const save = (): void => {
    if (saving) return
    const resolved = resolveAutoRun(draft, Date.now())
    if (!resolved.ok) {
      setError(resolved.message)
      return
    }
    setError(null)
    // A refused save keeps what was typed so it can be corrected; an accepted one hands the form back to the step.
    void applyRun(resolved.autoRun).then((accepted) => accepted && setEdit(null))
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
        change({ on })
        if (on || item.autoRun === undefined) {
          announce(sessionId, autoRunToggleAnnouncement(item.text, on ? 'on' : 'off'))
          return
        }
        // Rust decides: afterwards the switch shows what the step holds, and the announcement says the same.
        void applyRun(null).then((accepted) => {
          setEdit(null)
          announce(sessionId, autoRunToggleAnnouncement(item.text, accepted ? 'off' : 'kept'))
        })
      }}
      onDraftChange={change}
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
    <div className="flex flex-col gap-2">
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
      {/* Keyed by the box kind only, so a box that changed resets the choices; a saved or cleared run must not remount the form, or focus is lost. */}
      {showsAutoRun(item) && <AutoRunFields key={item.timeBox?.kind} sessionId={sessionId} item={item} />}
    </div>
  )
}

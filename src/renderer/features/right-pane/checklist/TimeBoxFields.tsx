import { useId, useState, type KeyboardEvent } from 'react'
import { FieldLabel } from '@/components/FieldLabel'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NumberField } from '@/components/ui/NumberField'
import { RADIO_RING_CLASS, RadioGroup, RadioGroupIndicator, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { TimeField } from '@/components/ui/TimeField'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { CHECKLIST_CAPS, type ChecklistItem } from '../../../../shared/checklist'
import { draftFromItem, resolveTimeBox, type TimeBoxDraft, type TimeBoxKind } from './time-box-input'

const KINDS: readonly { value: TimeBoxKind; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'duration', label: 'Duration' },
  { value: 'due', label: 'Due time' },
  { value: 'window', label: 'Window' }
]

const DATE_HINT = 'YYYY-MM-DD, or empty for the next time it is'

/** Enter inside a text field saves the time box; the surrounding form would otherwise send its note instead. */
export function savesOnEnter(event: { key: string; target: EventTarget }): boolean {
  return event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT'
}

interface TimeBoxFieldsViewProps {
  itemText: string
  draft: TimeBoxDraft
  error: string | null
  saving: boolean
  onDraftChange: (change: Partial<TimeBoxDraft>) => void
  onSave: () => void
}

interface DateTimeRowProps {
  label: string
  itemText: string
  date: string
  time: string
  onDate: (date: string) => void
  onTime: (time: string) => void
}

/** A date (optional) beside a time of day. */
function DateTimeRow({ label, itemText, date, time, onDate, onTime }: DateTimeRowProps) {
  const id = useId()
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${id}-date`}>{label} date</FieldLabel>
        <Input
          id={`${id}-date`}
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          maxLength={10}
          placeholder="YYYY-MM-DD"
          title={DATE_HINT}
          aria-label={`${label} date for ${itemText}`}
          className="w-36 tabular-nums"
          value={date}
          onChange={(event) => onDate(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${id}-time`}>{label} time</FieldLabel>
        <TimeField id={`${id}-time`} aria-label={`${label} time for ${itemText}`} className="w-32" value={time} onChange={onTime} />
      </div>
    </div>
  )
}

/** The time box choices and inputs for one step, as a pure view so it renders without a DOM. */
export function TimeBoxFieldsView({ itemText, draft, error, saving, onDraftChange, onSave }: TimeBoxFieldsViewProps) {
  const id = useId()
  const errorId = `${id}-error`
  const timed = draft.kind !== 'none'
  return (
    <fieldset
      data-slot="checklist-time-box"
      className="flex flex-col gap-2 border-0 p-0"
      onKeyDown={(event: KeyboardEvent) => {
        if (!savesOnEnter(event)) return
        event.preventDefault()
        onSave()
      }}
    >
      <legend className="text-sm font-medium">Time box</legend>
      <RadioGroup aria-label={`Time box for ${itemText}`} value={draft.kind} onValueChange={(value) => onDraftChange({ kind: value as TimeBoxKind })} className="gap-1">
        {KINDS.map(({ value, label }) => (
          <RadioGroupItem key={value} value={value} variant="bare">
            <span aria-hidden className={RADIO_RING_CLASS}>
              <RadioGroupIndicator />
            </span>
            {label}
          </RadioGroupItem>
        ))}
      </RadioGroup>
      {draft.kind === 'duration' && (
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={`${id}-minutes`}>Minutes</FieldLabel>
          <NumberField
            id={`${id}-minutes`}
            aria-label={`Minutes for ${itemText}`}
            min={1}
            max={CHECKLIST_CAPS.maxDurationMinutes}
            className="w-28"
            value={draft.minutes}
            onChange={(event) => onDraftChange({ minutes: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">The clock starts when the step is in progress.</p>
        </div>
      )}
      {draft.kind === 'due' && (
        <DateTimeRow label="Due" itemText={itemText} date={draft.dueDate} time={draft.dueTime} onDate={(dueDate) => onDraftChange({ dueDate })} onTime={(dueTime) => onDraftChange({ dueTime })} />
      )}
      {draft.kind === 'window' && (
        <>
          <DateTimeRow label="Start" itemText={itemText} date={draft.startDate} time={draft.startTime} onDate={(startDate) => onDraftChange({ startDate })} onTime={(startTime) => onDraftChange({ startTime })} />
          <DateTimeRow label="End" itemText={itemText} date={draft.endDate} time={draft.endTime} onDate={(endDate) => onDraftChange({ endDate })} onTime={(endTime) => onDraftChange({ endTime })} />
        </>
      )}
      {timed && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex items-center gap-2">
            <Switch id={`${id}-bell`} size="sm" checked={draft.bell} aria-label={`Bell for ${itemText}`} onCheckedChange={(bell) => onDraftChange({ bell })} />
            <FieldLabel htmlFor={`${id}-bell`}>Bell</FieldLabel>
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`${id}-warn`}>Warn me (minutes before, 0 for off)</FieldLabel>
            <NumberField
              id={`${id}-warn`}
              aria-label={`Warn me (minutes before, 0 for off) for ${itemText}`}
              min={0}
              max={CHECKLIST_CAPS.maxWarnMinutes}
              className="w-28"
              value={draft.warn}
              onChange={(event) => onDraftChange({ warn: event.target.value })}
            />
          </div>
        </div>
      )}
      {error !== null && (
        <InlineStatus id={errorId} tone="error" density="compact" className="px-0">
          {error}
        </InlineStatus>
      )}
      <div>
        <Button type="button" size="sm" variant="outline" loading={saving} aria-describedby={error === null ? undefined : errorId} onClick={onSave}>
          Save time box
        </Button>
      </div>
    </fieldset>
  )
}

interface TimeBoxFieldsProps {
  sessionId: string
  item: ChecklistItem
}

/** The time box form for one step: validates locally, so an invalid entry changes nothing (FR-647), then saves through the store. */
export function TimeBoxFields({ sessionId, item }: TimeBoxFieldsProps) {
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

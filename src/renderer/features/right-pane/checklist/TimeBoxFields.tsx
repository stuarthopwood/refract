import { useId, type KeyboardEvent } from 'react'
import { FieldLabel } from '@/components/FieldLabel'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NumberField } from '@/components/ui/NumberField'
import { RADIO_RING_CLASS, RadioGroup, RadioGroupIndicator, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { TimeField } from '@/components/ui/TimeField'
import { CHECKLIST_CAPS, type AutoRunWhen } from '../../../../shared/checklist'
import type { AutoRunDraft } from './auto-run-input'
import type { TimeBoxDraft, TimeBoxKind } from './time-box-input'

const KINDS: readonly { value: TimeBoxKind; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'duration', label: 'Duration' },
  { value: 'due', label: 'Due' },
  { value: 'window', label: 'Window' }
]

const DATE_HINT = 'YYYY-MM-DD, or empty for the next time it is'

// The switch's name starts with this visible label (WCAG 2.5.3), then names the step.
const AUTO_RUN_SWITCH_LABEL = 'Send this step to the agent by itself'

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

/** The time box choice and only the chosen kind's inputs, as a pure view so it renders without a DOM. */
export function TimeBoxFieldsView({ itemText, draft, error, saving, onDraftChange, onSave }: TimeBoxFieldsViewProps) {
  const id = useId()
  const errorId = `${id}-error`
  const timed = draft.kind !== 'none'
  return (
    <div
      data-slot="checklist-time-box"
      className="flex flex-col gap-2"
      onKeyDown={(event: KeyboardEvent) => {
        if (!savesOnEnter(event)) return
        event.preventDefault()
        onSave()
      }}
    >
      <ToggleGroup
        type="single"
        variant="segmented"
        aria-label={`Time box for ${itemText}`}
        value={draft.kind}
        onValueChange={(value) => {
          if (value !== '') onDraftChange({ kind: value as TimeBoxKind })
        }}
        className="w-full flex-wrap"
      >
        {KINDS.map(({ value, label }) => (
          <ToggleGroupItem key={value} value={value}>
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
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
      {error !== null && (
        <InlineStatus id={errorId} tone="error" density="compact" className="px-0">
          {error}
        </InlineStatus>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {timed && (
          <>
            <div className="flex min-h-6 items-center gap-2">
              <Switch
                id={`${id}-bell`}
                size="sm"
                className='relative after:absolute after:inset-x-0 after:-inset-y-2 after:content-[""]'
                checked={draft.bell}
                aria-label={`Bell for ${itemText}`}
                onCheckedChange={(bell) => onDraftChange({ bell })}
              />
              <FieldLabel htmlFor={`${id}-bell`} className="text-xs">
                Bell
              </FieldLabel>
            </div>
            <div data-slot="checklist-time-box-warn" className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
              <FieldLabel htmlFor={`${id}-warn`} className="text-xs">
                Warn
              </FieldLabel>
              <NumberField
                id={`${id}-warn`}
                aria-label={`Warn me (minutes before, 0 for off) for ${itemText}`}
                title="Minutes before; 0 for off"
                min={0}
                max={CHECKLIST_CAPS.maxWarnMinutes}
                className="w-16"
                value={draft.warn}
                onChange={(event) => onDraftChange({ warn: event.target.value })}
              />
              <span className="text-xs">min before</span>
            </div>
          </>
        )}
        <Button type="button" size="sm" className="ml-auto" loading={saving} aria-describedby={error === null ? undefined : errorId} onClick={onSave}>
          Save
        </Button>
      </div>
    </div>
  )
}

interface AutoRunFieldsViewProps {
  itemText: string
  choices: readonly { value: AutoRunWhen; label: string }[]
  draft: AutoRunDraft
  error: string | null
  saving: boolean
  onToggle: (on: boolean) => void
  onDraftChange: (change: Partial<AutoRunDraft>) => void
  onSave: () => void
}

/** The step's scheduled run: a switch, when it fires, and a set time when that is the choice; a pure view so it renders without a DOM. */
export function AutoRunFieldsView({ itemText, choices, draft, error, saving, onToggle, onDraftChange, onSave }: AutoRunFieldsViewProps) {
  const id = useId()
  const errorId = `${id}-error`
  return (
    <fieldset
      data-slot="checklist-auto-run"
      className="flex flex-col gap-2 border-0 p-0"
      onKeyDown={(event: KeyboardEvent) => {
        if (!savesOnEnter(event) || !draft.on) return
        event.preventDefault()
        onSave()
      }}
    >
      <legend className="text-sm font-medium">Run automatically</legend>
      <div className="flex items-center gap-2">
        <Switch id={`${id}-on`} size="sm" checked={draft.on} aria-busy={saving || undefined} aria-label={`${AUTO_RUN_SWITCH_LABEL}: ${itemText}`} onCheckedChange={onToggle} />
        <FieldLabel htmlFor={`${id}-on`}>{AUTO_RUN_SWITCH_LABEL}</FieldLabel>
      </div>
      {draft.on && (
        <>
          <RadioGroup aria-label={`When to run ${itemText}`} value={draft.when} onValueChange={(value) => onDraftChange({ when: value as AutoRunWhen })} className="gap-1">
            {choices.map(({ value, label }) => (
              <RadioGroupItem key={value} value={value} variant="bare">
                <span aria-hidden className={RADIO_RING_CLASS}>
                  <RadioGroupIndicator />
                </span>
                {label}
              </RadioGroupItem>
            ))}
          </RadioGroup>
          {draft.when === 'at' && <DateTimeRow label="Run" itemText={itemText} date={draft.date} time={draft.time} onDate={(date) => onDraftChange({ date })} onTime={(time) => onDraftChange({ time })} />}
          {error !== null && (
            <InlineStatus id={errorId} tone="error" density="compact" className="px-0">
              {error}
            </InlineStatus>
          )}
          <div>
            <Button type="button" size="sm" variant="outline" loading={saving} aria-describedby={error === null ? undefined : errorId} onClick={onSave}>
              Save run
            </Button>
          </div>
        </>
      )}
    </fieldset>
  )
}

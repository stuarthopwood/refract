// One Settings > Agent row (#691): picks the control for the catalogue entry's kind, then says honestly
// when a change reaches a running Session, whether this Project overrides it, and whether the Advanced
// page edits the same value. A key the installed agent does not list has no `row`, so nothing renders.
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { SaveStatus } from '@/components/SaveStatus'
import { SettingRow } from '@/components/settings/SettingRow'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { appliesNow } from '../../../../shared/ompSettings'
import type { OmpSettingInfo, OmpSettingRow, OmpSettingValue } from '../../../../shared/ompSettings'
import type { KeySave } from '@/state/token-guard-store'
import { NumberUnitField } from '../advanced/NumberUnitField'
import { RadioSettingRow } from '../advanced/RadioSettingRow'

interface CuratedSettingRowProps {
  info: OmpSettingInfo
  /** The snapshot's row; `undefined` hides the row. */
  row: OmpSettingRow | undefined
  /** The open Project's text for this key; `undefined` when it does not set it, `null` when it is not a scalar. */
  projectOverride?: string | null
  /** The key's write state: while it saves the row shows the pending value and every control is disabled. */
  save?: KeySave
  /** An extra control beside the value, such as a link to a related Settings page. */
  adornment?: ReactNode
  onChange: (value: OmpSettingValue) => Promise<boolean>
  onReset: () => Promise<void>
}

// The first control to focus after Reset (the Reset button itself is skipped).
const FIRST_CONTROL = 'input:not(:disabled), [role="switch"], [role="radio"][aria-checked="true"], button:not([data-reset]):not(:disabled)'

/** A value as the row speaks it: On/Off, the option's label, the count with its unit, or the text. */
export function describeSettingValue(info: Pick<OmpSettingInfo, 'kind' | 'options' | 'unit'>, value: OmpSettingValue | string): string {
  if (info.kind === 'toggle') return value === true || value === 'true' ? 'On' : 'Off'
  if (info.kind === 'enum') return info.options?.find((option) => option.value === String(value))?.label ?? String(value)
  if (info.kind === 'count') return info.unit ? `${String(value)} ${info.unit}` : String(value)
  return value === '' ? 'empty' : String(value)
}

/** The read-only line naming what the open Project's config sets; Refract never edits that file. */
export function projectOverrideNote(info: Pick<OmpSettingInfo, 'kind' | 'options' | 'unit'>, override: string | null): string {
  const shown = override === null ? 'a value Refract cannot show here' : describeSettingValue(info, override)
  return `This Project sets it to ${shown}, so that wins here. Refract does not edit the Project's config.`
}

function TextField({ id, value, describedBy, labelId, disabled, onCommit }: { id: string; value: string; describedBy: string; labelId: string; disabled: boolean; onCommit: (value: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState(value)
  const [saveFailed, setSaveFailed] = useState(false)
  const saving = useRef(false)
  useEffect(() => {
    setDraft(value)
    setSaveFailed(false)
  }, [value])
  const commit = (): void => {
    if (draft === value || saving.current) return
    saving.current = true
    void onCommit(draft)
      .then((ok) => setSaveFailed(!ok))
      .catch(() => setSaveFailed(true))
      .finally(() => {
        saving.current = false
      })
  }
  return (
    <Input
      id={id}
      className="w-56"
      spellCheck={false}
      disabled={disabled}
      aria-labelledby={labelId}
      aria-describedby={describedBy}
      aria-invalid={saveFailed}
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value)
        setSaveFailed(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
      }}
      onBlur={commit}
    />
  )
}

export function CuratedSettingRow({ info, row, projectOverride, save, adornment, onChange, onReset }: CuratedSettingRowProps) {
  const rowRef = useRef<HTMLDivElement>(null)
  const saving = save?.state === 'saving'
  // A disabled control drops focus, so a row that held it gets it back when the write ends.
  const refocusRef = useRef(false)
  useEffect(() => {
    if (saving || !refocusRef.current) return
    refocusRef.current = false
    rowRef.current?.querySelector<HTMLElement>(FIRST_CONTROL)?.focus()
  }, [saving])
  if (row === undefined) return null

  const id = `agent-${info.key}`
  const value = saving && save.pendingValue !== undefined ? (save.pendingValue as OmpSettingValue) : row.value
  const isDefault = value === row.default
  const live = appliesNow(info)
  const overridden = projectOverride !== undefined
  const noteId = `${id}-status`
  const describedBy = [`${id}-description`, live ? undefined : noteId, row.guarded ? `${noteId}-guarded` : undefined, overridden ? `${noteId}-project` : undefined].filter(Boolean).join(' ')
  const commit = (next: OmpSettingValue): Promise<boolean> => {
    refocusRef.current = rowRef.current?.contains(document.activeElement) ?? false
    return onChange(next)
  }

  const description: ReactNode = (
    <>
      {info.description}
      {!isDefault && <> Default: {describeSettingValue(info, row.default)}.</>}
    </>
  )
  const reset = (
    <Button
      variant="ghost"
      size="sm"
      data-reset
      disabled={isDefault || saving}
      aria-label={`Reset ${info.label} to default`}
      onClick={() => {
        void onReset().then(() => requestAnimationFrame(() => rowRef.current?.querySelector<HTMLElement>(FIRST_CONTROL)?.focus()))
      }}
    >
      Reset
    </Button>
  )
  const actions = (
    <>
      {adornment}
      {reset}
    </>
  )
  const note = (
    <>
      <SaveStatus id={`${id}-save`} state={save?.state ?? 'idle'} failureText="Could not save this setting. Try again." />
      {!live && (
        <span id={noteId} className="text-xs text-muted-foreground">
          Applies to new Sessions
        </span>
      )}
      {row.guarded && (
        <span id={`${noteId}-guarded`} className="flex items-center gap-1 text-xs text-muted-foreground">
          <Badge variant="secondary">
            Guarded<span className="sr-only">: set through a safety check</span>
          </Badge>
          Also set under Advanced.
        </span>
      )}
      {overridden && (
        <span id={`${noteId}-project`} className="text-xs text-muted-foreground">
          {projectOverrideNote(info, projectOverride)}
        </span>
      )}
    </>
  )

  if (info.kind === 'enum') {
    return (
      <div ref={rowRef}>
        <RadioSettingRow
          id={id}
          label={info.label}
          description={description}
          note={note}
          options={info.options ?? []}
          value={String(value)}
          actions={actions}
          disabled={saving}
          describedBy={describedBy}
          onChange={(next) => void commit(next)}
        />
      </div>
    )
  }

  let control: ReactNode
  if (info.kind === 'toggle') {
    control = <Switch id={id} aria-describedby={describedBy} disabled={saving} checked={value === true} onCheckedChange={(next) => void commit(next)} />
  } else if (info.kind === 'count') {
    // A count the agent reported as text is shown as is; an input would commit a value Refract made up.
    control =
      typeof value === 'number' ? (
        <NumberUnitField id={id} value={value} unit={info.unit ?? ''} labelId={`${id}-label`} describedBy={describedBy} disabled={saving} onCommit={commit} />
      ) : (
        <span id={id} className="text-sm">
          {String(value)}
        </span>
      )
  } else {
    control = <TextField id={id} value={String(value)} labelId={`${id}-label`} describedBy={describedBy} disabled={saving} onCommit={commit} />
  }
  return (
    <div ref={rowRef}>
      <SettingRow id={id} label={info.label} description={description} note={note} disabled={saving}>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {control}
          {actions}
        </div>
      </SettingRow>
    </div>
  )
}
